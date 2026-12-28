import { useQuery } from '@tanstack/react-query';
import { useId, useMemo } from 'react';
import { Link } from 'react-router';
import { useSearchParams } from '../../routing/useSearchParams';
import { z } from 'zod';
import {
  LeagueBracketResponseSchema,
  LeagueGameIdSchema,
  LeagueSeasonLabelSchema,
  LeagueSeriesIdSchema,
  PlayoffBracketResponseSchema,
  type LeagueBracketResponse,
  type LeaguePlayoffSeries,
  type PlayoffBracketResponse,
  type PlayoffSeries,
} from '@nba-performance-explorer/contracts';

import { fetchResearch } from '../research/api';
import { QueryFeedback, ResearchShell, SourceNote } from '../research/ResearchShell';
import { SaveResearchButton } from '../my-nba/SaveResearchButton';
import { WikiAttribution } from '../wiki-archive/WikiAttribution';
import { calendarLabel } from '../league/Scoreboard';
import {
  fetchLeague,
  newestFirst,
  seasonDisplay,
  useLeagueSeasons,
} from '../league/league-api';
import { LeagueFeedback, LeagueSourceNote } from '../league/LeagueSourceNote';
import { BarChart } from '../../charts/BarChart';
import { Stagger, StaggerItem } from '../../motion/choreography';
import { TeamLogo } from '../../ui/TeamLogo';
import { Slate } from '../../ui/Slate';
import { Notice } from '../../ui/DataState';
import {
  bracketColumns,
  ROUND_NAMES,
  seriesForGame,
  playoffRecord,
} from './bracket-layout';

const StateSchema = z
  .object({
    season: LeagueSeasonLabelSchema.optional(),
    source: z.enum(['recorded']).optional(),
    series: LeagueSeriesIdSchema.optional(),
    game: LeagueGameIdSchema.optional(),
  })
  .strict();

const RECORDED_TAPES = [
  { code: 'ARCHIVE', source: 'WIKIPEDIA · CC BY-SA', variant: 'archive' as const },
  { code: 'SERIES FROM FINALS', variant: 'derived' as const },
];
const LEAGUE_TAPES = [
  { code: 'NBA.com', source: 'Archived', variant: 'archive' as const },
  { code: 'SERIES FROM FINALS', variant: 'derived' as const },
];

/** Extracts season label (e.g. `2023-24`) from a canonical series ID or NBA game ID. */
function inferSeasonFromParams(
  season: string | undefined,
  series: string | undefined,
  game: string | undefined,
): string | undefined {
  if (season) return season;
  if (series) {
    const prefixed = /^((?:19[4-9]\d|20[0-4]\d)-\d{2})-r[1-4]-/.exec(series);
    if (prefixed) return prefixed[1];
    // Legacy unprefixed series ID (`r2-DEN-MIN`) always belongs to 2023-24.
    return '2023-24';
  }
  if (game) {
    const yy = Number(game.slice(7, 9));
    if (Number.isFinite(yy)) {
      const start = yy >= 46 ? 1900 + yy : 2000 + yy;
      return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
    }
  }
  return undefined;
}

type AnySeries = LeaguePlayoffSeries | PlayoffSeries;

function endYearOf(season: string): string {
  return String(Number(season.slice(0, 4)) + 1);
}

export function PlayoffBracketPage() {
  const [params, setParams] = useSearchParams();
  const seasonSelectId = useId();
  const state = StateSchema.safeParse(Object.fromEntries(params));
  const valid =
    state.success && [...params.keys()].every((k) => params.getAll(k).length === 1);
  const isRecorded = valid && state.data.source === 'recorded';
  const inferredSeason = valid
    ? inferSeasonFromParams(state.data.season, state.data.series, state.data.game)
    : undefined;

  const seasons = useLeagueSeasons();
  const leagueQuery = useQuery({
    queryKey: ['league', 'bracket', inferredSeason ?? 'latest'],
    queryFn: ({ signal }) =>
      fetchLeague(
        `/api/league/bracket${inferredSeason ? `?season=${inferredSeason}` : ''}`,
        signal,
        LeagueBracketResponseSchema.parse,
      ),
    enabled: valid && !isRecorded,
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });

  const recordedQuery = useQuery({
    queryKey: ['research', 'playoff-bracket'],
    queryFn: ({ signal }) =>
      fetchResearch('/api/games/bracket', signal, PlayoffBracketResponseSchema.parse),
    enabled: valid && isRecorded,
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });

  const leagueData = valid && !isRecorded ? leagueQuery.data : undefined;
  const recordedData = valid && isRecorded ? recordedQuery.data : undefined;
  const data = leagueData ?? recordedData;

  const selected: AnySeries | null = useMemo(() => {
    if (!data || !valid) return null;
    const list: readonly AnySeries[] = data.series;
    if (state.data.series) {
      return (
        list.find(
          (s) =>
            s.id === state.data.series ||
            ('legacyId' in s && s.legacyId === state.data.series),
        ) ?? null
      );
    }
    if (state.data.game) {
      return seriesForGame(list, state.data.game);
    }
    return null;
  }, [data, valid, state.data]);

  const activeSeason = data?.season ?? inferredSeason ?? '2023-24';

  const chooseSeries = (series: AnySeries | null) => {
    const next = new URLSearchParams();
    if (isRecorded) {
      next.set('source', 'recorded');
    } else if (data?.season) {
      next.set('season', data.season);
    }
    if (series) next.set('series', series.id);
    setParams(next);
  };

  const chooseSeason = (nextSeason: string) => {
    setParams({ season: nextSeason });
  };

  const orderedSeasons = useMemo(
    () => newestFirst(seasons.data?.seasons ?? []).map((s) => s.season),
    [seasons.data],
  );

  const sharePath = `/games/bracket${
    isRecorded
      ? `?source=recorded${selected ? `&series=${selected.id}` : ''}`
      : `?season=${activeSeason}${selected ? `&series=${selected.id}` : ''}`
  }`;

  return (
    <ResearchShell
      title={data ? `${endYearOf(data.season)} playoff bracket` : 'Playoff bracket'}
      lede={
        <p>
          Every archived playoff game across {seasons.data?.seasons.length ?? 44} NBA
          seasons, grouped into series and assembled into the bracket with historical
          round formats. Winners are named only when the archived games clinch the
          series; seeds and future opponents are never manufactured.
        </p>
      }
    >
      <nav className="intel-links" aria-label="Related playoff research">
        <Link to={`/standings/race?season=${activeSeason}`}>
          {seasonDisplay(activeSeason)} regular-season race
        </Link>
        <Link to={`/standings?season=${activeSeason}`}>
          {seasonDisplay(activeSeason)} standings
        </Link>
        {isRecorded ? (
          <Link to="/games/bracket?season=2023-24">Switch to the NBA.com archive</Link>
        ) : (
          <Link to="/games/bracket?source=recorded">Recorded 2024 Wikipedia study</Link>
        )}
      </nav>
      {!isRecorded && orderedSeasons.length > 0 ? (
        <div className="pmod__controls">
          <label htmlFor={seasonSelectId} className="field-label">
            Playoff season
            <select
              id={seasonSelectId}
              value={activeSeason}
              onChange={(e) => chooseSeason(e.target.value)}
            >
              {orderedSeasons.map((s) => (
                <option key={s} value={s}>
                  {endYearOf(s)} playoffs ({seasonDisplay(s)})
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}
      {!valid ? (
        <p role="alert">
          Invalid bracket view. <Link to="/games/bracket">Reset the bracket</Link>.
        </p>
      ) : isRecorded ? (
        <QueryFeedback
          pending={recordedQuery.isPending}
          failed={recordedQuery.isError}
        />
      ) : (
        <LeagueFeedback pending={leagueQuery.isPending} error={leagueQuery.error} />
      )}
      {data ? (
        <>
          {data.champion ? <Champion data={data} /> : null}
          {data.series.length === 0 ? (
            <Notice
              tone="info"
              title={`${endYearOf(data.season)} playoffs not started`}
            >
              No playoff games are archived for {seasonDisplay(data.season)} yet.{' '}
              <Link to={`/standings/race?season=${data.season}`}>
                Follow the {seasonDisplay(data.season)} standings race
              </Link>{' '}
              or pick a completed postseason above.
            </Notice>
          ) : data.complete ? (
            <Bracket
              data={data}
              tapes={isRecorded ? RECORDED_TAPES : LEAGUE_TAPES}
              selected={selected}
              onSelect={chooseSeries}
            />
          ) : (
            <PartialRounds
              data={data}
              tapes={isRecorded ? RECORDED_TAPES : LEAGUE_TAPES}
              selected={selected}
              onSelect={chooseSeries}
            />
          )}
          {leagueData ? <PlayIn data={leagueData} /> : null}
          {selected ? (
            <SeriesPanel
              series={selected}
              season={data.season}
              isRecorded={isRecorded}
              tapes={isRecorded ? RECORDED_TAPES : LEAGUE_TAPES}
              onClose={() => chooseSeries(null)}
            />
          ) : data.series.length > 0 ? (
            <p className="lchart__note bracket__hint">
              Choose any series to open its game-by-game story and Film Room.
            </p>
          ) : null}
          <SaveResearchButton
            kind="analysis"
            label={
              selected
                ? `${endYearOf(data.season)} playoffs: ${selected.teams[0].abbreviation}–${selected.teams[1].abbreviation}`
                : `${endYearOf(data.season)} playoff bracket`
            }
            path={sharePath}
          />
          {leagueData ? (
            <LeagueSourceNote provenance={leagueData.provenance} />
          ) : recordedData ? (
            <>
              <SourceNote provenance={recordedData.provenance} />
              <WikiAttribution data={recordedData.attribution} />
            </>
          ) : null}
        </>
      ) : null}
    </ResearchShell>
  );
}

function Champion({ data }: { data: LeagueBracketResponse | PlayoffBracketResponse }) {
  const champion = data.champion!;
  const record = playoffRecord(data.series, champion.id);
  const finals = data.series.find((s) => s.round === 4)!;
  const opponent = finals.teams.find((t) => t.id !== champion.id)!;
  const finalsWins = finals.wins[finals.teams[0].id === champion.id ? 0 : 1];
  const year = endYearOf(data.season);
  const check = 'championCheck' in data ? data.championCheck : null;
  return (
    <Stagger as="section" className="champion" gap={0.08}>
      <StaggerItem as="div" className="champion__kicker">
        {year} NBA champion · from archived games
      </StaggerItem>
      <StaggerItem as="div" className="champion__name">
        <TeamLogo
          team={champion}
          season={data.season}
          size={96}
          fallback="none"
          className="champion__logo"
          priority
        />
        <span className="champion__abbr">{champion.abbreviation}</span>
        <span>{champion.name}</span>
      </StaggerItem>
      <StaggerItem as="div">
        <dl className="statgrid champion__facts">
          <div className="statgrid__cell">
            <dt>Playoff record</dt>
            <dd>
              {record.wins}–{record.losses}
            </dd>
          </div>
          <div className="statgrid__cell">
            <dt>Finals</dt>
            <dd>
              {finalsWins}–{finals.games.length - finalsWins} vs {opponent.abbreviation}
            </dd>
          </div>
          <div className="statgrid__cell">
            <dt>Series won</dt>
            <dd>4</dd>
          </div>
          <div className="statgrid__cell">
            <dt>Archived games</dt>
            <dd>{data.recordedGames}</dd>
          </div>
        </dl>
        {check?.detail ? <p className="lchart__note">{check.detail}</p> : null}
      </StaggerItem>
    </Stagger>
  );
}

function Bracket({
  data,
  tapes,
  selected,
  onSelect,
}: {
  data: LeagueBracketResponse | PlayoffBracketResponse;
  tapes: typeof LEAGUE_TAPES | typeof RECORDED_TAPES;
  selected: AnySeries | null;
  onSelect: (series: AnySeries) => void;
}) {
  const columns = bracketColumns<AnySeries>(data.series);
  const formatText = 'format' in data ? data.format.label : 'Best-of-7 all rounds';
  const seedsNote =
    'seedsNote' in data
      ? data.seedsNote
      : data.seedsPublished
        ? 'Seeds as published by the source.'
        : 'Seeds not published.';
  return (
    <section className="pmod" aria-labelledby="bracket-title">
      <Slate
        id="bracket-title"
        title="The bracket"
        tapes={tapes}
        meta={[
          `${data.series.length} series`,
          'West · Finals · East',
          formatText,
          data.seedsPublished ? 'Seeds 1–8' : 'Seeds not settled',
        ]}
      />
      <div className="bracket">
        {columns.map((column) => (
          <div
            key={column.key}
            className={`bracket__col bracket__col--r${column.round} bracket__col--${column.side}`}
            role="group"
            aria-label={column.label}
          >
            <h3 className="bracket__head">{column.label}</h3>
            <div className="bracket__slots">
              {column.pairs.map((pair, index) => (
                <div key={index} className="bracket__pair">
                  {pair.map((series) => (
                    <SeriesCard
                      key={series.id}
                      series={series}
                      season={data.season}
                      on={selected?.id === series.id}
                      onSelect={onSelect}
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="lchart__note">
        {seedsNote} Pips run in game order and are filled when the upper team won.
      </p>
    </section>
  );
}

/** Play-in results, by conference: they decide seeds 7 and 8 and sit outside the bracket. */
function PlayIn({ data }: { data: LeagueBracketResponse }) {
  if (!data.playIn.length)
    return data.playInNote && data.series.length ? (
      <p className="lchart__note">{data.playInNote}</p>
    ) : null;
  const sides = (['West', 'East'] as const)
    .map((c) => ({ c, games: data.playIn.filter((g) => g.conference === c) }))
    .filter((s) => s.games.length);
  return (
    <section className="pmod" aria-labelledby="playin-title">
      <Slate
        id="playin-title"
        title="Play-in games"
        tapes={[LEAGUE_TAPES[0]!]}
        meta={[
          `${data.playIn.length} ${data.playIn.length === 1 ? 'game' : 'games'}`,
          'Decide the last seeds',
        ]}
      />
      <div className="playin">
        {sides.map(({ c, games }) => (
          <div key={c}>
            <h3 className="bracket__head">{c}</h3>
            <ol className="seriesgames">
              {games.map((g) => {
                const homeWon = (g.homeScore ?? 0) > (g.awayScore ?? 0);
                return (
                  <li key={g.id}>
                    <Link to={`/games/${g.id}`} className="seriesgame">
                      <span className="seriesgame__no">{g.label}</span>
                      <span className="seriesgame__date">{calendarLabel(g.date)}</span>
                      <span className="seriesgame__score">
                        <span className={homeWon ? '' : 'is-won'}>
                          {g.away.abbreviation} {g.awayScore}
                        </span>
                        <span aria-hidden="true">@</span>
                        <span className={homeWon ? 'is-won' : ''}>
                          {g.home.abbreviation} {g.homeScore}
                        </span>
                      </span>
                      <span className="seriesgame__state">Final</span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
      {data.playInNote ? <p className="lchart__note">{data.playInNote}</p> : null}
    </section>
  );
}

function PartialRounds({
  data,
  tapes,
  selected,
  onSelect,
}: {
  data: LeagueBracketResponse | PlayoffBracketResponse;
  tapes: typeof LEAGUE_TAPES | typeof RECORDED_TAPES;
  selected: AnySeries | null;
  onSelect: (series: AnySeries) => void;
}) {
  return (
    <section className="pmod" aria-labelledby="bracket-title">
      <Slate
        id="bracket-title"
        title="Recorded series"
        tapes={[...tapes, { code: 'INCOMPLETE', variant: 'partial' }]}
        meta={[`${data.series.length} series`]}
      />
      <Notice tone="warn" title="Partial bracket">
        The recorded games do not form a complete bracket, so series are listed by round
        without a tree. {data.issues.join(' ')}
      </Notice>
      {[1, 2, 3, 4, null].map((round) => {
        const list = data.series.filter((s) => s.round === round);
        if (!list.length) return null;
        return (
          <div key={String(round)} className="bracket__partial">
            <h3 className="bracket__head">{round ? ROUND_NAMES[round] : 'Unplaced'}</h3>
            <div className="bracket__plist">
              {list.map((s) => (
                <SeriesCard
                  key={s.id}
                  series={s}
                  season={data.season}
                  on={selected?.id === s.id}
                  onSelect={onSelect}
                />
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

function SeriesCard({
  series,
  season,
  on,
  onSelect,
}: {
  series: AnySeries;
  season: string;
  on: boolean;
  onSelect: (series: AnySeries) => void;
}) {
  const order: [0 | 1, 0 | 1] =
    series.seeds && series.seeds[1] < series.seeds[0] ? [1, 0] : [0, 1];
  const top = series.teams[order[0]];
  const seed = (i: 0 | 1) => (series.seeds ? `seed ${series.seeds[i]} ` : '');
  const label = `${order
    .map((i) => `${seed(i)}${series.teams[i].name} ${series.wins[i]}`)
    .join(
      ', ',
    )}${series.winner ? `, ${series.winner.name} won in ${series.games.length}` : ', undecided'}`;
  return (
    <button
      type="button"
      className={`reset seriescard ${on ? 'is-on' : ''}`}
      aria-pressed={on}
      aria-label={label}
      onClick={() => onSelect(series)}
    >
      {order.map((i) => {
        const team = series.teams[i];
        const won = series.winner?.id === team.id;
        return (
          <span
            key={team.id}
            className={`seriescard__team ${won ? 'is-won' : series.winner ? 'is-out' : ''}`}
          >
            <b className="withlogo">
              {series.seeds ? (
                <span className="seriescard__seed">{series.seeds[i]}</span>
              ) : null}
              <TeamLogo team={team} season={season} size={20} />
              {team.abbreviation}
            </b>
            <em className="num">{series.wins[i]}</em>
          </span>
        );
      })}
      <span className="seriescard__pips" aria-hidden="true">
        {series.games.map((g) => (
          <i
            key={g.game.id}
            className={g.winner.id === top.id ? 'pip pip--w' : 'pip'}
            title={`Game ${g.number}: ${g.winner.abbreviation}`}
          />
        ))}
      </span>
    </button>
  );
}

function SeriesPanel({
  series,
  season,
  isRecorded,
  tapes,
  onClose,
}: {
  series: AnySeries;
  season: string;
  isRecorded: boolean;
  tapes: typeof LEAGUE_TAPES | typeof RECORDED_TAPES;
  onClose: () => void;
}) {
  const [a, b] = series.teams;
  const margins = series.games.map((g) => {
    const aScore = g.game.home.id === a.id ? g.game.homeScore : g.game.awayScore;
    const bScore = g.game.home.id === a.id ? g.game.awayScore : g.game.homeScore;
    return aScore - bScore;
  });
  const title = series.seeds
    ? `(${series.seeds[0]}) ${a.abbreviation} vs (${series.seeds[1]}) ${b.abbreviation}`
    : `${a.abbreviation} vs ${b.abbreviation}`;
  const winsNeeded = 'winsToAdvance' in series ? series.winsToAdvance : 4;
  return (
    <section className="pmod seriespanel" aria-labelledby="series-title">
      <Slate
        id="series-title"
        title={`${title} · ${series.round ? ROUND_NAMES[series.round] : 'Unplaced'}`}
        tapes={tapes}
        meta={[
          series.winner
            ? `${series.winner.abbreviation} won ${Math.max(...series.wins)}–${Math.min(...series.wins)}`
            : `Undecided in the record (${series.wins.join('–')})`,
          `Best of ${winsNeeded * 2 - 1}`,
          series.conference ? `${series.conference}ern Conference` : 'NBA Finals',
          series.sourceIdRoundAgrees === true
            ? 'Game IDs agree on the round'
            : series.sourceIdRoundAgrees === false
              ? 'Game IDs disagree on the round'
              : 'Sequential historical game IDs',
        ]}
        actions={
          <>
            <Link className="btn btn--sm" to={`/games/series/${series.id}`}>
              Open the film room
            </Link>
            <button type="button" className="btn btn--sm btn--quiet" onClick={onClose}>
              Close series
            </button>
          </>
        }
      />
      <dl className="statgrid">
        <div className="statgrid__cell">
          <dt>Points</dt>
          <dd>
            {series.totalPoints[0]}–{series.totalPoints[1]}
          </dd>
        </div>
        <div className="statgrid__cell">
          <dt>{a.abbreviation} margin / game</dt>
          <dd>{signedText(margins.reduce((s, m) => s + m, 0) / margins.length, 1)}</dd>
        </div>
        <div className="statgrid__cell">
          <dt>Home team won</dt>
          <dd>
            {series.homeWins} of {series.games.length}
          </dd>
        </div>
        <div className="statgrid__cell">
          <dt>Overtime games</dt>
          <dd>{series.overtimeGames}</dd>
        </div>
      </dl>
      <figure className="pmod__figure">
        <figcaption className="pmod__caption">
          Final margin each game, from {a.name}&apos;s side
        </figcaption>
        <BarChart
          data={series.games.map((g, i) => ({
            key: g.game.id,
            label: `Game ${g.number} · ${calendarLabel(g.game.date)}`,
            value: margins[i]!,
            tone: margins[i]! > 0 ? 'accent' : 'default',
            detail: [
              {
                label: 'Final',
                value: `${g.game.away.abbreviation} ${g.game.awayScore} @ ${g.game.home.abbreviation} ${g.game.homeScore}`,
              },
              {
                label: 'Series after',
                value: `${a.abbreviation} ${g.after[0]}–${g.after[1]} ${b.abbreviation}`,
              },
            ],
          }))}
          label={`${title} final margins by game`}
          format={(v) => signedText(v, 0)}
          height={200}
          tickLabel={(_, i) => `G${i + 1}`}
        />
      </figure>
      <Stagger as="ol" className="seriesgames" gap={0.05}>
        {series.games.map((g) => {
          const ot =
            'overtimePeriods' in g.game
              ? (g.game.overtimePeriods ?? 0)
              : Math.max(0, g.game.quarters.length - 4);
          return (
            <StaggerItem as="li" key={g.game.id}>
              <Link to={`/games/${g.game.id}`} className="seriesgame">
                <span className="seriesgame__no">Game {g.number}</span>
                <span className="seriesgame__date">{calendarLabel(g.game.date)}</span>
                <span className="seriesgame__score">
                  <span className={g.winner.id === g.game.away.id ? 'is-won' : ''}>
                    {g.game.away.abbreviation} {g.game.awayScore}
                  </span>
                  <span aria-hidden="true">@</span>
                  <span className={g.winner.id === g.game.home.id ? 'is-won' : ''}>
                    {g.game.home.abbreviation} {g.game.homeScore}
                  </span>
                </span>
                <span className="seriesgame__state">
                  {ot > 0 ? `Final · ${ot} OT` : 'Final'} · series {g.after[0]}–
                  {g.after[1]}
                </span>
              </Link>
            </StaggerItem>
          );
        })}
      </Stagger>
      <p className="intel-game__links">
        <Link
          to={
            isRecorded
              ? `/teams/${a.id}/season?source=recorded`
              : `/teams/${a.id}/season?season=${season}`
          }
        >
          {a.abbreviation} {seasonDisplay(season)} season
        </Link>
        <Link
          to={
            isRecorded
              ? `/teams/${b.id}/season?source=recorded`
              : `/teams/${b.id}/season?season=${season}`
          }
        >
          {b.abbreviation} {seasonDisplay(season)} season
        </Link>
        {season === '2023-24' ? (
          <Link to={`/lab/teams?teams=${a.id},${b.id}`}>
            Compare 2023–24 recorded regular seasons
          </Link>
        ) : null}
      </p>
    </section>
  );
}

function signedText(value: number, digits: number) {
  const text = Math.abs(value).toFixed(digits);
  if (Number(text) === 0) return text;
  return `${value > 0 ? '+' : '−'}${text}`;
}
