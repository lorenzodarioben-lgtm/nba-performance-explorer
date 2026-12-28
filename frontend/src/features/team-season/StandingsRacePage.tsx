import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useSearchParams } from '../../routing/useSearchParams';
import { z } from 'zod';
import {
  CanonicalTeamIdSchema,
  GameDateSchema,
  LeagueSeasonLabelSchema,
  LeagueStandingsRaceResponseSchema,
  RecordedStandingsRaceResponseSchema,
  type LeagueStandingsRaceResponse,
  type RecordedStandingsRaceResponse,
} from '@nba-performance-explorer/contracts';

import { fetchResearch } from '../research/api';
import { QueryFeedback, ResearchShell, SourceNote } from '../research/ResearchShell';
import { SaveResearchButton } from '../my-nba/SaveResearchButton';
import { calendarLabel } from '../league/Scoreboard';
import {
  fetchLeague,
  newestFirst,
  seasonDisplay,
  useLeagueSeasons,
} from '../league/league-api';
import { LeagueFeedback, LeagueSourceNote } from '../league/LeagueSourceNote';
import { postseasonFormat } from '../league/postseason-format';
import { useSeen } from '../../motion/choreography';
import { useMotionAllowed } from '../../motion/MotionPreference';
import { easings, springs } from '../../motion/tokens';
import { linear, niceTicks } from '../../charts/scale';
import { useChartWidth } from '../../charts/useChartWidth';
import { Segmented } from '../../ui/Segmented';
import {
  dateIndex,
  raceSeries,
  standingsAt,
  type RaceRow,
  type RaceTeam,
  type RaceView,
} from './race-standings';
import { signed } from './team-season-format';

const StateSchema = z
  .object({
    season: LeagueSeasonLabelSchema.optional(),
    source: z.enum(['recorded']).optional(),
    conference: z.enum(['East', 'West']).optional(),
    team: CanonicalTeamIdSchema.optional(),
    date: GameDateSchema.optional(),
    view: z.enum(['gb', 'rank']).optional(),
  })
  .strict();

const STEP_MS = 110;

interface NormalizedRaceData {
  season: string;
  conference: 'East' | 'West';
  dates: readonly string[];
  teams: readonly RaceTeam[];
  reconciledGames: number;
  quarantinedGameIds: readonly string[];
  playoffCut: number;
  playInCut: number | null;
  formatLabel: string;
  publishedAgreement: { teams: number; agreeing: number } | null;
  leagueData?: LeagueStandingsRaceResponse;
  recordedData?: RecordedStandingsRaceResponse;
}

export function StandingsRacePage() {
  const [params, setParams] = useSearchParams();
  const state = StateSchema.safeParse(Object.fromEntries(params));
  const valid =
    state.success && [...params.keys()].every((k) => params.getAll(k).length === 1);
  const isRecorded = valid && state.data.source === 'recorded';
  const requestedSeason = valid ? state.data.season : undefined;

  const seasons = useLeagueSeasons();
  const leagueQuery = useQuery({
    // Both conferences come together, so a link naming only a team can open on its own side.
    queryKey: ['league', 'standings-race', requestedSeason ?? 'latest'],
    queryFn: ({ signal }) =>
      fetchLeague(
        `/api/league/standings-race${requestedSeason ? `?season=${requestedSeason}` : ''}`,
        signal,
        LeagueStandingsRaceResponseSchema.parse,
      ),
    enabled: valid && !isRecorded,
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });

  const team = valid ? state.data.team : undefined;
  const conference: 'East' | 'West' =
    (valid && state.data.conference) ||
    (!isRecorded &&
      leagueQuery.data?.teams.find((t) => t.team.id === team)?.conference) ||
    'East';

  const recordedQuery = useQuery({
    queryKey: ['research', 'recorded-standings-race', conference],
    queryFn: ({ signal }) =>
      fetchResearch(
        `/api/recorded/standings-race?conference=${conference}`,
        signal,
        RecordedStandingsRaceResponseSchema.parse,
      ),
    enabled: valid && isRecorded,
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });

  const update = (patch: Record<string, string | null>, replace = false) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace });
  };

  const normalized: NormalizedRaceData | null = useMemo(() => {
    if (!valid) return null;
    if (
      isRecorded &&
      recordedQuery.data &&
      recordedQuery.data.conference === conference
    ) {
      const d = recordedQuery.data;
      const fmt = postseasonFormat(d.season);
      return {
        season: d.season,
        conference,
        dates: d.dates,
        teams: d.teams,
        reconciledGames: d.reconciledGames,
        quarantinedGameIds: d.quarantinedGameIds,
        playoffCut: fmt.playoffCut,
        playInCut: fmt.playInCut,
        formatLabel: fmt.label,
        publishedAgreement: null,
        recordedData: d,
      };
    }
    if (!isRecorded && leagueQuery.data) {
      const d = leagueQuery.data;
      return {
        season: d.season,
        conference,
        dates: d.dates,
        teams: d.teams.filter((t) => t.conference === conference),
        reconciledGames: d.reconciledGames,
        quarantinedGameIds: d.quarantinedGameIds,
        playoffCut: d.postseasonFormat.playoffCut,
        playInCut: d.postseasonFormat.playInCut,
        formatLabel: d.postseasonFormat.label,
        publishedAgreement: d.publishedAgreement,
        leagueData: d,
      };
    }
    return null;
  }, [valid, isRecorded, recordedQuery.data, leagueQuery.data, conference]);

  const activeSeason = normalized?.season ?? requestedSeason ?? '2023-24';

  return (
    <ResearchShell
      title="The standings race"
      lede={
        <p>
          Replay any archived NBA regular season one date at a time: each team&apos;s
          observed record, reconstructed strictly from eligible completed games on or
          before the selected date, with the conference ladder reordering as the season
          unfolds.
        </p>
      }
    >
      <nav className="intel-links" aria-label="Related standings">
        <Link to={`/standings?season=${activeSeason}`}>
          {seasonDisplay(activeSeason)} standings
        </Link>
        <Link to={`/games/bracket?season=${activeSeason}`}>
          {seasonDisplay(activeSeason)} playoff bracket
        </Link>
        {isRecorded ? (
          <Link to="/standings/race?season=2023-24">Switch to the NBA.com archive</Link>
        ) : (
          <Link to="/standings/race?source=recorded">
            Recorded 2023–24 Wikipedia study
          </Link>
        )}
      </nav>
      {!valid ? (
        <p role="alert">
          Invalid race view. <Link to="/standings/race">Reset the race</Link>.
        </p>
      ) : isRecorded ? (
        <QueryFeedback
          pending={recordedQuery.isPending}
          failed={recordedQuery.isError}
        />
      ) : (
        <LeagueFeedback pending={leagueQuery.isPending} error={leagueQuery.error} />
      )}
      {valid && normalized ? (
        <Race
          key={`${isRecorded ? 'rec' : 'nba'}-${normalized.season}-${conference}`}
          data={normalized}
          seasons={seasons.data?.seasons.map((s) => s.season) ?? []}
          isRecorded={isRecorded}
          conference={conference}
          team={state.data.team ?? null}
          date={state.data.date ?? null}
          view={state.data.view ?? 'above'}
          onSeason={(nextSeason) =>
            update({
              season: nextSeason,
              source: null,
              date: null,
            })
          }
          onView={(value) => update({ view: value === 'above' ? null : value }, false)}
          onConference={(value) => update({ conference: value, team: null })}
          onTeam={(value) => update({ team: value }, true)}
          onDate={(value) => update({ date: value }, true)}
          sharePath={`/standings/race${params.size ? `?${params}` : ''}`}
        />
      ) : null}
    </ResearchShell>
  );
}

function Race({
  data,
  seasons,
  isRecorded,
  conference,
  team,
  date,
  view,
  onSeason,
  onView,
  onConference,
  onTeam,
  onDate,
  sharePath,
}: {
  data: NormalizedRaceData;
  seasons: readonly string[];
  isRecorded: boolean;
  conference: 'East' | 'West';
  team: string | null;
  date: string | null;
  view: RaceView;
  onSeason: (season: string) => void;
  onView: (value: RaceView) => void;
  onConference: (value: 'East' | 'West') => void;
  onTeam: (value: string | null) => void;
  onDate: (value: string | null) => void;
  sharePath: string;
}) {
  const last = Math.max(0, data.dates.length - 1);
  const fromUrl = date ? dateIndex(data.dates, date) : last;
  const resolvedUrlIndex = fromUrl < 0 ? 0 : Math.min(fromUrl, last);
  const [index, setIndex] = useState(resolvedUrlIndex);
  const [prevUrlIndex, setPrevUrlIndex] = useState(resolvedUrlIndex);
  const [playing, setPlaying] = useState(false);
  const allowed = useMotionAllowed();
  const sliderId = useId();
  const seasonSelectId = useId();

  // Keep scrubber in sync when Back/Forward changes the URL `date` parameter.
  if (prevUrlIndex !== resolvedUrlIndex) {
    setPrevUrlIndex(resolvedUrlIndex);
    setPlaying(false);
    setIndex(resolvedUrlIndex);
  }

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setIndex((current) => {
        if (current >= last) {
          setPlaying(false);
          return last;
        }
        return current + 1;
      });
    }, STEP_MS);
    return () => window.clearInterval(timer);
  }, [playing, last]);

  const commitDate = (nextIndex: number) => {
    const clamped = Math.max(0, Math.min(nextIndex, last));
    const targetDate = clamped === last ? null : (data.dates[clamped] ?? null);
    if (targetDate !== date) onDate(targetDate);
  };

  useEffect(() => {
    if (!playing) commitDate(index);
    // Sync URL once playback pauses or finishes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const rows = useMemo(() => standingsAt(data.teams, index), [data.teams, index]);
  const highlighted = team && data.teams.some((t) => t.team.id === team) ? team : null;
  const currentDate = data.dates[index] ?? data.dates[last] ?? '';
  const orderedSeasons = useMemo(
    () => newestFirst(seasons.map((s) => ({ season: s }))).map((s) => s.season),
    [seasons],
  );

  return (
    <>
      <div className="pmod__controls race-controls">
        {!isRecorded && orderedSeasons.length > 0 ? (
          <label htmlFor={seasonSelectId} className="field-label">
            Season
            <select
              id={seasonSelectId}
              value={data.season}
              onChange={(e) => onSeason(e.target.value)}
            >
              {orderedSeasons.map((s) => (
                <option key={s} value={s}>
                  {seasonDisplay(s)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Segmented
          label="Conference"
          options={[
            { value: 'East', label: 'East' },
            { value: 'West', label: 'West' },
          ]}
          value={conference}
          onChange={onConference}
        />
        <Segmented
          label="Race view"
          options={[
            { value: 'above', label: 'Above .500' },
            { value: 'gb', label: 'Games behind' },
            { value: 'rank', label: 'Ladder rank' },
          ]}
          value={view}
          onChange={onView}
        />
        <button
          type="button"
          className="btn btn--sm btn--primary"
          onClick={() => {
            if (!playing && index >= last) setIndex(0);
            setPlaying((p) => !p);
          }}
          aria-pressed={playing}
        >
          {playing ? 'Pause' : index >= last ? 'Replay the season' : 'Play'}
        </button>
        <div className="race-scrub">
          <label htmlFor={sliderId} className="field-label">
            Race date
          </label>
          <input
            id={sliderId}
            type="range"
            min={0}
            max={last}
            value={index}
            aria-valuetext={currentDate ? calendarLabel(currentDate) : ''}
            onChange={(e) => {
              const next = Number(e.target.value);
              setPlaying(false);
              setIndex(next);
              commitDate(next);
            }}
          />
          <output className="race-scrub__date" htmlFor={sliderId}>
            {currentDate ? calendarLabel(currentDate) : '—'}
          </output>
        </div>
      </div>

      <div className="race">
        <RaceChart
          data={data}
          index={index}
          view={view}
          highlighted={highlighted}
          onTeam={onTeam}
          animate={allowed}
        />
        <RaceLadder
          rows={rows}
          season={data.season}
          isRecorded={isRecorded}
          conference={conference}
          date={currentDate}
          playoffCut={data.playoffCut}
          playInCut={data.playInCut}
          highlighted={highlighted}
          onTeam={onTeam}
          allowed={allowed}
        />
      </div>

      <p className="lchart__note">
        {view === 'above'
          ? 'Lines plot wins minus losses after each date with a completed game.'
          : view === 'gb'
            ? 'Lines plot games behind the observed leader on each date; the leader sits on the top line.'
            : data.playInCut
              ? `Lines plot ladder position on each date; the solid rules mark ${data.playoffCut}th and ${data.playInCut}th (${data.formatLabel}).`
              : `Lines plot ladder position on each date; the solid rule marks ${data.playoffCut}th (${data.formatLabel}).`}{' '}
        Derived order uses observed win percentage, then wins, then name — distinct from
        official NBA tie-break procedures.
        {data.publishedAgreement
          ? ` End-of-season W–L verified against NBA.com published standings for ${data.publishedAgreement.agreeing} of ${data.publishedAgreement.teams} teams.`
          : ''}{' '}
        A dagger marks a team with quarantined (canceled or unverified) games on its
        schedule, which are not counted.
      </p>
      <SaveResearchButton
        kind="analysis"
        label={`${seasonDisplay(data.season)} ${conference} standings race${highlighted ? ` · ${rows.find((r) => r.team.id === highlighted)?.team.abbreviation ?? ''}` : ''}`}
        path={sharePath}
      />
      {data.leagueData ? (
        <LeagueSourceNote provenance={data.leagueData.provenance} />
      ) : data.recordedData ? (
        <>
          <SourceNote provenance={data.recordedData.provenance} />
          <p>
            Adapted from the recorded 2023–24 team pages on Wikipedia (
            {data.recordedData.attributions.length} revisions, CC BY-SA 4.0),{' '}
            {data.recordedData.reconciledGames} source-agreed finals;{' '}
            {data.recordedData.quarantinedGameIds.length} game IDs quarantined
            league-wide. Conference alignment from{' '}
            <a
              href={data.recordedData.conferenceSource.url}
              target="_blank"
              rel="noreferrer"
            >
              {data.recordedData.conferenceSource.title}, revision{' '}
              {data.recordedData.conferenceSource.revision}
            </a>
            .
          </p>
        </>
      ) : null}
    </>
  );
}

const PAD = { top: 16, right: 68, bottom: 28, left: 40 };

function RaceChart({
  data,
  index,
  view,
  highlighted,
  onTeam,
  animate,
}: {
  data: NormalizedRaceData;
  index: number;
  view: RaceView;
  highlighted: string | null;
  onTeam: (team: string | null) => void;
  animate: boolean;
}) {
  const [measure, width] = useChartWidth(760);
  const [seenRef, seen] = useSeen<HTMLDivElement>();
  const [hover, setHover] = useState<string | null>(null);
  const height = width < 560 ? 320 : 520;
  const series = useMemo(() => {
    const values = raceSeries(data.teams, view, data.dates.length);
    return data.teams.map((t) => ({ team: t.team, values: values.get(t.team.id)! }));
  }, [data.teams, data.dates.length, view]);
  const all = series.flatMap((s) => s.values);
  const inverted = view !== 'above';
  const lo = view === 'above' ? Math.min(-5, ...all) : view === 'rank' ? 1 : 0;
  const hi =
    view === 'above' ? Math.max(5, ...all) : Math.max(view === 'rank' ? 2 : 1, ...all);
  const plotW = Math.max(60, width - PAD.left - PAD.right);
  const plotH = height - PAD.top - PAD.bottom;
  const count = data.dates.length;
  const x = (i: number) => PAD.left + (count <= 1 ? 0 : (i / (count - 1)) * plotW);
  const y = linear(
    [lo, hi],
    inverted ? [PAD.top, PAD.top + plotH] : [PAD.top + plotH, PAD.top],
  );
  const rankTicks = [
    1,
    data.playoffCut,
    ...(data.playInCut ? [data.playInCut] : []),
    data.teams.length,
  ];
  const ticks =
    view === 'rank'
      ? rankTicks.filter((t, i, a) => t <= hi && a.indexOf(t) === i)
      : niceTicks(lo, hi, 5);
  const fmt = (v: number) =>
    view === 'above'
      ? signed(v, 0)
      : view === 'gb'
        ? v === 0
          ? '0'
          : v.toFixed(1)
        : `#${v}`;
  const focus = hover ?? highlighted;
  const months: { i: number; d: string }[] = [];
  data.dates.forEach((d, i) => {
    const previous = months.at(-1);
    if (previous && d.slice(5, 7) === previous.d.slice(5, 7)) return;
    if (previous && x(i) - x(previous.i) < 36) return;
    months.push({ i, d });
  });
  const path = (values: readonly number[]) =>
    values
      .slice(0, index + 1)
      .map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
      .join('');
  const ordered = [...series].sort(
    (a, b) => Number(a.team.id === focus) - Number(b.team.id === focus),
  );
  return (
    <div className="racechart" ref={measure}>
      <div ref={seenRef}>
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`${seasonDisplay(data.season)} ${data.conference} conference race across ${count} dates; the ladder beside it lists the standings on the chosen date.`}
          className="lchart__svg"
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                className={
                  (view === 'above' && tick === 0) ||
                  (view === 'rank' &&
                    (tick === data.playoffCut || tick === data.playInCut))
                    ? 'racechart__zero'
                    : 'ch-grid'
                }
                x1={PAD.left}
                x2={PAD.left + plotW}
                y1={y(tick)}
                y2={y(tick)}
              />
              <text
                className="ch-axis"
                x={PAD.left - 8}
                y={y(tick) + 3.5}
                textAnchor="end"
              >
                {fmt(tick)}
              </text>
            </g>
          ))}
          {months.map(({ i, d }) => (
            <text key={d} className="ch-axis" x={x(i)} y={height - 8}>
              {calendarLabel(d).slice(0, 3)}
            </text>
          ))}
          <line
            className="racechart__cursor"
            x1={x(index)}
            x2={x(index)}
            y1={PAD.top}
            y2={PAD.top + plotH}
          />
          {ordered.map(({ team, values }) => {
            const on = team.id === focus;
            const d = path(values);
            return (
              <g
                key={team.id}
                className={`racechart__team ${on ? 'is-on' : focus ? 'is-dim' : ''}`}
                onPointerEnter={() => setHover(team.id)}
                onPointerLeave={() => setHover(null)}
                onClick={() => onTeam(team.id === highlighted ? null : team.id)}
              >
                <motion.path
                  d={d}
                  className="racechart__line"
                  initial={animate ? { pathLength: 0 } : false}
                  animate={{ pathLength: seen || !animate ? 1 : 0 }}
                  transition={{ duration: 1.4, ease: easings.arena }}
                />
                <path d={d} className="racechart__hit" />
                <circle
                  className="racechart__head"
                  cx={x(index)}
                  cy={y(values[index] ?? 0)}
                  r={on ? 4.5 : 2.5}
                />
                {on ? (
                  <text
                    className="racechart__label"
                    x={x(index) + 8}
                    y={y(values[index] ?? 0) + 4}
                  >
                    {team.abbreviation} {fmt(values[index] ?? 0)}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function RaceLadder({
  rows,
  season,
  isRecorded,
  conference,
  date,
  playoffCut,
  playInCut,
  highlighted,
  onTeam,
  allowed,
}: {
  rows: readonly RaceRow[];
  season: string;
  isRecorded: boolean;
  conference: string;
  date: string;
  playoffCut: number;
  playInCut: number | null;
  highlighted: string | null;
  onTeam: (team: string | null) => void;
  allowed: boolean;
}) {
  return (
    <section
      className="ladder raceladder"
      aria-label={`${conference}ern Conference on ${date ? calendarLabel(date) : seasonDisplay(season)}`}
    >
      <h2 className="ladder__title">
        {conference}
        <span>Through {date ? calendarLabel(date) : '—'}</span>
      </h2>
      <ol className="ladder__rows">
        {rows.map((row, place) => (
          <motion.li
            key={row.team.id}
            layout={allowed ? 'position' : false}
            transition={springs.data}
            className={`ladder__row raceladder__row ${place + 1 === playoffCut ? 'is-cut-playoff' : place + 1 === playInCut ? 'is-cut-playin' : ''} ${row.team.id === highlighted ? 'is-picked' : ''}`}
          >
            <span className="ladder__rank">{row.rank}</span>
            <button
              type="button"
              className="reset raceladder__team"
              aria-pressed={row.team.id === highlighted}
              onClick={() => onTeam(row.team.id === highlighted ? null : row.team.id)}
            >
              <b>{row.team.abbreviation}</b>
              <span>{row.team.name}</span>
            </button>
            <span className="ladder__wl num">
              {row.wins}–{row.losses}
              {row.uncounted ? (
                <sup title={`${row.uncounted} quarantined game(s) not counted`}>†</sup>
              ) : null}
            </span>
            <span className="ladder__gbnum num">
              {row.gamesBehind === 0 ? '—' : row.gamesBehind.toFixed(1)}
            </span>
            <Link
              to={
                isRecorded
                  ? `/teams/${row.team.id}/season?source=recorded`
                  : `/teams/${row.team.id}/season?season=${season}`
              }
              className="raceladder__go"
              aria-label={`${row.team.name} ${seasonDisplay(season)} season`}
            >
              →
            </Link>
          </motion.li>
        ))}
      </ol>
      <p className="ladder__key">
        <span className="ladder__key-playoff">Top {playoffCut}</span>
        {playInCut ? (
          <span className="ladder__key-playin">
            {playoffCut + 1}–{playInCut}
          </span>
        ) : null}
        <span>Derived order · GB from observed records</span>
      </p>
    </section>
  );
}
