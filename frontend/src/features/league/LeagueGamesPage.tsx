import { scoreboardQuery, snapshotQuery } from './scoreboard-query';
import { useFinalRefresh } from './use-final-refresh';
import { gameRefresh } from './game-refresh';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Link } from 'react-router';
import { useSearchParams } from '../../routing/useSearchParams';
import { PlayerAvatar } from '../../ui/PlayerAvatar';
import { TeamLogo } from '../../ui/TeamLogo';
import { seasonOfDate } from '../teams/teamLogos';
import { z } from 'zod';
import {
  CanonicalTeamIdSchema,
  LeagueCalendarResponseSchema,
  LeagueGamesResponseSchema,
  LeagueSeasonLabelSchema,
  type LeagueGameSummary,
  type LeagueGamesResponse,
  type LeagueSnapshotResponse,
} from '@nba-performance-explorer/contracts';
import { ResearchShell } from '../research/ResearchShell';
import { getSceneImage } from '../../ui/sceneImages';
import { SaveResearchButton } from '../my-nba/SaveResearchButton';
import styles from '../research/research.module.css';
import { fetchLeague, seasonDisplay } from './league-api';
import { LeagueFeedback, LeagueSourceNote } from './LeagueSourceNote';
import { GameCard } from './GameCard';
import { usePredictionSeason } from '../predictions/usePredictionSeason';
import { useCurrentOverview } from '../current/current-queries';
import { surname } from '../current/current-format';
import { longDate } from './game-format';

const QuerySchema = z
  .object({
    date: z.iso.date().optional(),
    team: CanonicalTeamIdSchema.optional(),
    // Older links to the recorded 2024 playoff scoreboard carried a season; accepted and preserved.
    season: LeagueSeasonLabelSchema.optional(),
  })
  .strict();
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** The scoreboard: any date in the archive or NBA.com's current schedule. */
const BUZZER = getSceneImage('kawhi-buzzer');

/**
 * The scoreboard's header photograph: editorial imagery, never a picture of the date or
 * game on screen.
 */
function ScoreboardBackdrop() {
  if (!BUZZER) return null;
  return (
    <figure className="gameshot">
      <img
        src={BUZZER.src}
        srcSet={BUZZER.srcSet}
        sizes="(max-width: 767px) 100vw, min(66vw, 880px)"
        width={BUZZER.width}
        height={BUZZER.height}
        alt={BUZZER.alt}
        fetchPriority="high"
        decoding="async"
      />
    </figure>
  );
}

const range:
  | { first: string; last: string; scheduleLast?: string; v?: string }
  | undefined = import.meta.env.VITE_DAY_RANGE
  ? JSON.parse(import.meta.env.VITE_DAY_RANGE)
  : undefined;
const rangeEnd = range ? (range.scheduleLast ?? range.last) : undefined;
type ArchiveMonth = Record<string, unknown>;
function monthQuery(month: string) {
  const suffix = range?.v ? `?v=${range.v}` : '';
  return {
    queryKey: ['score-days', month],
    queryFn: async (): Promise<ArchiveMonth> => {
      const response = await fetch(`/score-days/${month}.json${suffix}`, {
        signal: AbortSignal.timeout(2500),
      });
      if (
        !response.ok ||
        !response.headers.get('content-type')?.includes('application/json')
      )
        throw Error('Month unavailable');
      return response.json();
    },
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: false,
  };
}
function savedDay(rows: ArchiveMonth | undefined, date: string, archivedLast: string) {
  if (!rows?.[date]) return;
  const result = LeagueGamesResponseSchema.safeParse(rows[date]);
  if (!result.success || result.data.date !== date || !result.data.games.length) return;
  if (date <= archivedLast) {
    if (
      result.data.provenance.mode !== 'live' &&
      result.data.games.every((g) => g.date === date && g.status === 'final')
    ) {
      return result.data;
    }
    return;
  }
  // Once a tip-off has passed, a saved "scheduled" row is wrong. Wait for the live answer.
  if (
    result.data.games.every(
      (g) =>
        g.date === date &&
        (g.status !== 'scheduled' ||
          Date.parse(g.startTimeUtc ?? `${date}T23:59:00-05:00`) > Date.now()),
    )
  ) {
    return result.data;
  }
}
function calendarFromMonth(month: string, rows: ArchiveMonth | undefined) {
  if (!rows) return undefined;
  const dates = Object.keys(rows).sort();
  if (!dates.length) return undefined;
  let retrievedAt: string | null = null;
  const days = dates.map((d) => {
    const entry = rows[d] as Partial<LeagueGamesResponse> | undefined;
    const list = Array.isArray(entry?.games) ? entry.games : [];
    if (!retrievedAt && typeof entry?.provenance?.retrievedAt === 'string') {
      retrievedAt = entry.provenance.retrievedAt;
    }
    let finals = 0,
      scheduled = 0,
      other = 0;
    for (const g of list) {
      if (g.status === 'final') finals++;
      else if (g.status === 'scheduled') scheduled++;
      else other++;
    }
    return { date: d, games: list.length, finals, scheduled, other };
  });
  return LeagueCalendarResponseSchema.parse({
    month,
    days,
    provenance: {
      source: 'nba-stats',
      mode: 'committed-snapshot',
      servedAt: new Date().toISOString(),
      retrievedAt,
      sourceUpdatedAt: null,
      coverage: 'Archived NBA.com seasons.',
      warnings: [],
    },
  });
}

export function LeagueGamesPage() {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const parsed = QuerySchema.safeParse(Object.fromEntries(params));
  const valid =
    parsed.success && [...params.keys()].every((k) => params.getAll(k).length === 1);
  const q = parsed.success ? parsed.data : {};
  const api = new URLSearchParams();
  if (q.date) api.set('date', q.date);
  if (q.team) api.set('team', q.team);
  const inScoreDays =
    valid &&
    !q.team &&
    q.date &&
    range &&
    rangeEnd &&
    q.date >= range.first &&
    q.date <= rangeEnd
      ? q.date
      : undefined;
  const archived =
    inScoreDays && range && inScoreDays <= range.last ? inScoreDays : undefined;
  const scheduledSaved = Boolean(inScoreDays && range && inScoreDays > range.last);
  const board = scoreboardQuery(api.toString());
  const gameKey = board.queryKey;
  const games = useQuery({
    queryKey: gameKey,
    initialData: () =>
      inScoreDays && range
        ? savedDay(
            client.getQueryData(monthQuery(inScoreDays.slice(0, 7)).queryKey),
            inScoreDays,
            range.last,
          )
        : undefined,
    ...(scheduledSaved ? { initialDataUpdatedAt: 1 } : {}),
    queryFn: async ({ signal }) => {
      // A saved schedule can seed the page but never supersedes a live score.
      if (archived && range && !client.getQueryData(gameKey)) {
        const rows = await client
          .fetchQuery(monthQuery(archived.slice(0, 7)))
          .catch(() => undefined);
        const saved = savedDay(rows, archived, range.last);
        if (saved) return saved;
      }
      return board.queryFn({ signal });
    },
    enabled: valid,
    retry: false,
    staleTime: archived ? 300_000 : 20_000,
    refetchInterval: (query) => gameRefresh(query.state.data?.games ?? [], !q.date),
    refetchOnWindowFocus: true,
  });
  useFinalRefresh(games.data?.games ?? []);
  const date = games.data?.date ?? (valid ? q.date : undefined);
  const month = date?.slice(0, 7);
  const prefetchMonth = month ?? range?.last.slice(0, 7);
  useEffect(() => {
    if (
      prefetchMonth &&
      range &&
      rangeEnd &&
      prefetchMonth >= range.first.slice(0, 7) &&
      prefetchMonth <= rangeEnd.slice(0, 7)
    )
      void client.prefetchQuery(monthQuery(prefetchMonth));
  }, [client, prefetchMonth]);
  // Only check for post-game stat corrections once the visitor settles on a very recent day.
  // Reconciled older days (e.g. >4 days ago) are already settled in the archive.
  const refetch = games.refetch;
  useEffect(() => {
    if (!archived || !games.data || Date.now() - Date.parse(archived) > 4 * 86400000)
      return;
    const cached = client.getQueryData<ArchiveMonth>(
      monthQuery(archived.slice(0, 7)).queryKey,
    );
    const saved = cached?.[archived] as LeagueGamesResponse | undefined;
    if (!saved || saved.provenance.servedAt !== games.data.provenance.servedAt) return;
    const timer = setTimeout(() => void refetch(), 2000);
    return () => clearTimeout(timer);
  }, [client, archived, games.data, refetch]);
  const archivedMonth = Boolean(
    month &&
    range &&
    rangeEnd &&
    month >= range.first.slice(0, 7) &&
    month <= rangeEnd.slice(0, 7),
  );
  const completedArchivedMonth = Boolean(
    archivedMonth && range && month! < range.last.slice(0, 7),
  );
  const calendar = useQuery({
    queryKey: ['league', 'calendar', month],
    initialData: () =>
      month && archivedMonth
        ? calendarFromMonth(
            month,
            client.getQueryData<ArchiveMonth>(monthQuery(month).queryKey),
          )
        : undefined,
    ...(completedArchivedMonth ? {} : { initialDataUpdatedAt: 1 }),
    queryFn: async ({ signal }) => {
      if (completedArchivedMonth && month) {
        const rows = await client.fetchQuery(monthQuery(month)).catch(() => undefined);
        const derived = calendarFromMonth(month, rows);
        if (derived) return derived;
      }
      return fetchLeague(
        `/api/league/calendar?month=${month}`,
        signal,
        LeagueCalendarResponseSchema.parse,
      );
    },
    enabled: valid && Boolean(month),
    retry: false,
    staleTime: completedArchivedMonth ? Infinity : 10 * 60_000,
    refetchOnWindowFocus: !completedArchivedMonth,
  });
  const snapshot = useQuery({
    ...snapshotQuery,
    refetchOnWindowFocus: true,
  });
  const go = (patch: Record<string, string | null>) => {
    const copy = new URLSearchParams(params);
    copy.delete('season');
    for (const [k, v] of Object.entries(patch)) {
      if (v) copy.set(k, v);
      else copy.delete(k);
    }
    setParams(copy);
  };
  const data = valid ? games.data : undefined;
  const overview = useCurrentOverview();
  const forecast = usePredictionSeason();
  const news = new Map(
    (overview.data?.games ?? []).map((g) => [
      g.gameId,
      g.sides
        .flatMap((s) => s.notable)
        .map((p) => `${surname(p.player.name)} ${p.status}`)
        .join(' · '),
    ]),
  );
  const days = new Map((calendar.data?.days ?? []).map((d) => [d.date, d]));
  const path = `/games${params.size ? `?${params}` : ''}`;
  return (
    <ResearchShell
      title="Scoreboard"
      backdrop={<ScoreboardBackdrop />}
      lede={
        <p>
          Games on any date: every result since 1983–84 from the archive, and NBA.com’s
          current schedule with scheduled, live, final and postponed states as NBA.com
          reports them. Tip-off times show in your time zone.
        </p>
      }
    >
      <p>
        Also:{' '}
        <Link to={`/games/bracket${data ? `?season=${seasonOfDate(data.date)}` : ''}`}>
          Playoff bracket
        </Link>{' '}
        · <Link to="/games/recorded">Recorded 2024 playoff games (Wikipedia)</Link> ·{' '}
        <Link to="/standings">Standings</Link>
        {data && forecast?.available && seasonOfDate(data.date) === forecast.season && (
          <>
            {' '}
            · <Link to={'/predictions/games?date=' + data.date}>Game forecasts</Link>
          </>
        )}
      </p>
      {!valid ? (
        <p role="alert">
          This scoreboard link is not supported.{' '}
          <button type="button" onClick={() => setParams({})}>
            Show today
          </button>
        </p>
      ) : null}
      {date && valid ? (
        <>
          <div className={styles.controls}>
            <button
              type="button"
              disabled={!data?.previousDate}
              onClick={() => data && go({ date: data.previousDate })}
            >
              Previous game day
            </button>
            <label>
              Date
              <input
                type="date"
                value={date}
                onChange={(e) => go({ date: e.target.value || null })}
              />
            </label>
            <button
              type="button"
              disabled={!data?.nextDate}
              onClick={() => data && go({ date: data.nextDate })}
            >
              Next game day
            </button>
            {q.team ? (
              <button type="button" onClick={() => go({ team: null })}>
                All teams
              </button>
            ) : null}
          </div>
          {month && calendar.isError && !calendar.data ? (
            <p role="status">
              Calendar unavailable. You can still choose a date.{' '}
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => void calendar.refetch()}
              >
                Retry calendar
              </button>
            </p>
          ) : month ? (
            <nav className="game-calendar" aria-label={`Game days in ${month}`}>
              <div className="game-calendar__head" aria-hidden="true">
                {WEEKDAYS.map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </div>
              <ol className="game-calendar__grid">
                {monthCells(month).map((cell, i) =>
                  cell ? (
                    <li key={cell}>
                      <button
                        type="button"
                        className="reset game-calendar__day"
                        aria-pressed={cell === date}
                        aria-label={
                          calendar.data
                            ? `${longDate(cell)}: ${days.get(cell)?.games ?? 0} games`
                            : `${longDate(cell)}: ${calendar.isPending ? 'loading' : 'schedule unavailable'}`
                        }
                        disabled={!days.get(cell)?.games}
                        onClick={() => go({ date: cell })}
                      >
                        <b>{Number(cell.slice(8))}</b>
                        {days.get(cell)?.games ? (
                          <small>{days.get(cell)!.games}</small>
                        ) : null}
                      </button>
                    </li>
                  ) : (
                    <li key={`blank-${i}`} aria-hidden="true" />
                  ),
                )}
              </ol>
            </nav>
          ) : null}
        </>
      ) : null}
      {valid && (
        <LeagueFeedback
          pending={games.isPending}
          error={data ? null : games.error}
          onRetry={() => void games.refetch()}
        />
      )}
      {data ? (
        <>
          <h2 className="games-day">{longDate(data.date)} (ET)</h2>
          {data.games.length ? (
            <ul className="scorecards">
              {data.games.map((g) => (
                <li key={g.id}>
                  <GameCard game={g} news={news.get(g.id) ?? null} />
                </li>
              ))}
            </ul>
          ) : (
            <p role="status">
              {data.scheduleAvailable === false
                ? 'The current schedule is unavailable. No archived results match this selection.'
                : `No games ${q.team ? 'for this team ' : ''}listed for this date in the available data.`}{' '}
              {!data.nextDate && data.previousDate ? (
                <button
                  type="button"
                  className="reset link-button"
                  onClick={() => go({ date: data.previousDate })}
                >
                  See games on {longDate(data.previousDate)}
                </button>
              ) : null}
              {data.nextDate ? (
                <button
                  type="button"
                  className="reset link-button"
                  onClick={() => go({ date: data.nextDate })}
                >
                  See {longDate(data.nextDate)}
                </button>
              ) : null}
            </p>
          )}
          {data.performers.some((p) => p.rows.length) ? (
            <section className="pmod" aria-labelledby="top-performances">
              <h2 id="top-performances">Top performances</h2>
              <p className="team-note">
                The day’s leading box-score marks across all games, ties included. A
                record of what happened, not an award.
              </p>
              <div className="snapshot-grid">
                {data.performers.map((p) => (
                  <div key={p.key}>
                    <h3>{p.label}</h3>
                    <ol>
                      {p.rows.map((r) => (
                        <li key={`${r.playerId}-${r.gameId}`}>
                          <Link
                            to={`/players/${r.playerId}?season=${seasonOfDate(data.date)}`}
                            className="withface"
                          >
                            <PlayerAvatar
                              playerId={r.playerId}
                              name={r.name}
                              size={24}
                            />
                            {r.name}
                          </Link>{' '}
                          ({r.team}) <b>{r.value}</b>{' '}
                          <Link to={`/games/${r.gameId}`}>vs {r.opponent}</Link>
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
          {data.coverage !== data.provenance.coverage && (
            <p className="team-note">{data.coverage}</p>
          )}
          <SaveResearchButton
            kind="analysis"
            label={`Games on ${data.date}`}
            path={path}
          />
          <LeagueSourceNote provenance={data.provenance} />
        </>
      ) : null}
      {snapshot.data || snapshot.isError ? (
        <Snapshot
          data={snapshot.data}
          failed={snapshot.isError}
          fetching={snapshot.isFetching}
          retry={() => void snapshot.refetch()}
        />
      ) : null}
    </ResearchShell>
  );
}

function Snapshot({
  data,
  failed,
  fetching,
  retry,
}: {
  data: LeagueSnapshotResponse | undefined;
  failed: boolean;
  fetching: boolean;
  retry: () => void;
}) {
  const retryButton = (
    <button type="button" className="btn btn--sm" disabled={fetching} onClick={retry}>
      {fetching ? 'Checking schedule…' : 'Retry schedule'}
    </button>
  );
  if (!data)
    return (
      <section className="pmod" aria-labelledby="league-snapshot">
        <h2 id="league-snapshot">League snapshot</h2>
        <p role="status">The league snapshot is unavailable.</p>
        {retryButton}
      </section>
    );
  const checked = data.provenance.retrievedAt ?? data.provenance.servedAt;
  const available = data.current && !failed;
  const list = (games: LeagueGameSummary[], empty: string) =>
    games.length ? (
      <ul className="scorecards">
        {games.map((g) => (
          <li key={g.id}>
            <GameCard game={g} showDate />
          </li>
        ))}
      </ul>
    ) : (
      <p role="status">{empty}</p>
    );
  return (
    <section className="pmod" aria-labelledby="league-snapshot">
      <h2 id="league-snapshot">League snapshot</h2>
      <p>
        <strong>
          {seasonDisplay(data.season)} regular season, through {longDate(data.asOf)}.
        </strong>{' '}
        {data.current
          ? `NBA.com’s ${data.current.season.replace('-', '–')} schedule: ${data.current.phase === 'preseason' ? `preseason under way${data.current.regularSeasonStart ? `; the regular season starts ${longDate(data.current.regularSeasonStart)}` : ''}` : data.current.phase === 'regular-season' ? 'regular season under way' : data.current.phase === 'postseason' ? 'regular season complete' : 'not started'}.`
          : 'NBA.com’s current schedule could not be reached.'}
      </p>
      <div className="snapshot-grid">
        {data.conferenceLeaders.map((c) => (
          <div key={c.conference}>
            <h3>{c.conference} leaders</h3>
            <ol>
              {c.teams.map((t) => (
                <li key={t.team.id}>
                  <Link
                    to={`/teams/${t.team.id}?season=${data.season}`}
                    className="withlogo"
                  >
                    <TeamLogo team={t.team} season={data.season} size={20} />
                    {t.team.name}
                  </Link>{' '}
                  {t.wins}–{t.losses}
                </li>
              ))}
            </ol>
          </div>
        ))}
        <div>
          <h3>Per-game leaders</h3>
          <ul>
            {data.statLeaders.map((l) => (
              <li key={l.metric}>
                {l.label}:{' '}
                <Link
                  to={`/players/${l.playerId}?season=${data.season}`}
                  className="withface"
                >
                  <PlayerAvatar playerId={l.playerId} name={l.name} size={24} />
                  {l.name}
                </Link>{' '}
                ({l.team}) {l.value.toFixed(1)}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <p role="status">
        {failed && 'Refresh failed. Showing the last snapshot. '}
        Snapshot as of{' '}
        <time dateTime={checked}>{new Date(checked).toLocaleString()}</time>.
      </p>
      {!available && retryButton}
      {available || data.recent.length ? (
        <>
          <h3>Recent games</h3>
          {list(data.recent, 'No recent games listed in this schedule.')}
        </>
      ) : null}
      {available || data.upcoming.length ? (
        <>
          <h3>Coming up</h3>
          {list(data.upcoming, 'No upcoming games listed in this schedule.')}
        </>
      ) : null}
      <LeagueSourceNote provenance={data.provenance} />
    </section>
  );
}

/** Calendar cells for a month, Monday first; null pads the first week. */
function monthCells(month: string): (string | null)[] {
  const first = new Date(`${month}-01T12:00:00Z`);
  const pad = (first.getUTCDay() + 6) % 7;
  const daysIn = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  return [
    ...Array.from({ length: pad }, () => null),
    ...Array.from(
      { length: daysIn },
      (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`,
    ),
  ];
}
