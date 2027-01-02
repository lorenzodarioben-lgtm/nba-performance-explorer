import { bundledAwards, bundledDraft } from './features/history/bundled-history.js';
import { Router } from 'express';
import { fork } from 'node:child_process';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createLeagueRouter } from './features/league/league-router.js';
import {
  loadCandidate,
  readSlots,
  type RefreshRuntimeStatus,
} from './features/league/league-refresh.js';
import { createApp } from './app.js';
import {
  parsePlayerProviderConfig,
  PlayerProviderConfigError,
  type PlayerProviderConfig,
} from './config/player-provider-config.js';
import { createPlayerProvider } from './features/players/player-provider-factory.js';
import { createNbaStatsHttpClient } from './features/players/nba-stats/nba-stats-http-client.js';
import { NbaSeasonTotalsProvider } from './features/research/season-totals-provider.js';
import { NbaGameResearchProvider } from './features/research/game-research-provider.js';
import {
  WikidataHistoryProvider,
  withHistorySnapshot,
} from './features/history/history-provider.js';
import { NbaPlayerBioProvider } from './features/research/player-bio-provider.js';
import { WikipediaArchiveProvider } from './features/wiki-archive/archive-provider.js';
import {
  WikipediaTeamArchiveProvider,
  recordedTeamArchive,
} from './features/wiki-archive/team-archive-provider.js';
import { WikiArchiveClient } from './features/wiki-archive/wiki-client.js';
import { RecordedArchiveProvider } from './features/recorded-archive/recorded-provider.js';
import { LeagueService } from './features/league/league-service.js';
import { LeagueHonours } from './features/league/league-honours.js';
import { LeagueRecords } from './features/league/league-records.js';
import { NbaLiveClient } from './features/league/league-live.js';
import { EventArchive } from './features/event-archive/event-archive.js';
import { checkUpdate } from './features/event-archive/season-update.js';
import { createLiveShots } from './features/shot-archive/shot-live.js';
import { ShotArchiveProvider } from './features/shot-archive/shot-provider.js';
import { WikipediaAwardsProvider } from './features/history/history-awards-provider.js';
import { createLineupStudyProvider } from './features/lineup-study/lineup-study-provider.js';
import { WikipediaDraftProvider } from './features/history/history-draft-provider.js';
import { loadDerivedLeagueCache } from './features/league/league-derived-cache.js';
import { createCurrentRuntime } from './features/current/current-runtime.js';
import { withCurrentRosters } from './features/current/current-players.js';

const defaultPort = 3001;
const configuredPort = Number.parseInt(process.env.PORT ?? `${defaultPort}`, 10);
const port = Number.isNaN(configuredPort) ? defaultPort : configuredPort;

// Parse provider configuration before listening so invalid configuration fails fast and a live
// deployment never silently starts on fixtures. The configuration messages are safe (our own
// text, no secrets).
function loadConfig(): PlayerProviderConfig {
  try {
    return parsePlayerProviderConfig(process.env);
  } catch (error) {
    const message =
      error instanceof PlayerProviderConfigError
        ? error.message
        : 'Invalid player provider configuration.';
    console.error(`Cannot start: ${message}`);
    process.exit(1);
  }
}

const config = loadConfig();
// WIKI_ARCHIVE_MODE=bundled serves the 2023-24 league and 2024 playoff tables from the committed
// snapshot and never contacts Wikipedia (local demonstrations, offline checks). The default,
// live, fetches and falls back to the same snapshot when Wikipedia cannot be reached.
const archiveMode = process.env.WIKI_ARCHIVE_MODE ?? 'live';
if (archiveMode !== 'live' && archiveMode !== 'bundled') {
  console.error('Cannot start: WIKI_ARCHIVE_MODE must be live or bundled.');
  process.exit(1);
}
const wikiClient =
  archiveMode === 'bundled'
    ? new WikiArchiveClient(() =>
        Promise.reject(new TypeError('Wikipedia disabled: bundled mode')),
      )
    : new WikiArchiveClient();
const recordedProvider = new RecordedArchiveProvider();
const leagueService = new LeagueService();
const leagueDerivedCache = loadDerivedLeagueCache();
if (process.env.NODE_ENV === 'production' && !leagueDerivedCache)
  throw new Error(
    'Production requires built and validated league research results. Run npm run build.',
  );
const live = new NbaLiveClient({ timeoutMs: 8000 });
let refreshWorker: ReturnType<typeof fork> | null = null;
// Kept only for live play: fixtures are never mixed with today's rosters.
const current =
  config.mode === 'nba-stats'
    ? createCurrentRuntime(live, {
        // Two updates at once would be tight in half a gigabyte.
        busy: () => refreshWorker !== null,
        log: (line) => console.log(line),
      })
    : null;
const committedEvents = new EventArchive();
let events = committedEvents;
const shotsFor = (archive: EventArchive, service: LeagueService) =>
  new ShotArchiveProvider(archive, service.archive, createLiveShots(live, archive));
let shotProvider = shotsFor(events, leagueService);
/** A refreshed season's shots, plays and lineups; the committed ones if it has none or fails. */
const refreshedEvents = (root: string, slot: string, season: string) => {
  const dir = pathToFileURL(join(root, slot, 'events') + sep);
  if (!EventArchive.exists(dir)) return committedEvents;
  try {
    const update = new EventArchive(dir);
    checkUpdate(committedEvents, update, season);
    return new EventArchive(undefined, update);
  } catch (err) {
    console.warn('Rejected shot update', slot, err instanceof Error ? err.message : '');
    return committedEvents;
  }
};
const leagueHandler = Router();
const refreshRoot = process.env.NBA_REFRESH_DIR;
const autoRefreshEnabled =
  Boolean(refreshRoot) &&
  config.mode === 'nba-stats' &&
  process.env.NBA_AUTO_REFRESH === 'true';
const refreshStatus: RefreshRuntimeStatus = {
  enabled: autoRefreshEnabled,
  activeSlot: null,
  loadedSeason: null,
  loadedAt: null,
  lastAttemptAt: null,
  lastSuccessAt: null,
  lastFailureAt: null,
  lastFailure: null,
  consecutiveFailures: 0,
};
let activeService = leagueService;
let activeDerived = leagueDerivedCache;
let active = createLeagueRouter(
  leagueService,
  live,
  leagueDerivedCache ?? undefined,
  undefined,
  refreshRoot ? () => ({ ...refreshStatus }) : undefined,
  () => events,
);
leagueHandler.use((req, res, next) => active(req, res, next));
if (refreshRoot && config.mode === 'nba-stats' && leagueDerivedCache) {
  let loaded = '';
  const rejectedSlots = new Set<string>();
  let loading = false;
  const pause = () => new Promise((resolve) => setImmediate(resolve));
  // Each step may take a while on a small host, so requests are answered between them.
  const reload = async () => {
    if (loading) return;
    loading = true;
    try {
      for (const slot of readSlots(refreshRoot)) {
        if (slot === loaded) return;
        if (rejectedSlots.has(slot)) continue;
        try {
          const next = loadCandidate(refreshRoot, slot, activeService.archive);
          await pause();
          const refreshedDerived = await leagueDerivedCache.withRefreshedSeason(
            next.service,
            next.season,
          );
          await pause();
          const refreshed = refreshedEvents(refreshRoot, slot, next.season);
          await pause();
          active = createLeagueRouter(
            next.service,
            live,
            refreshedDerived,
            next.extras,
            () => ({ ...refreshStatus }),
            () => events,
          );
          activeService = next.service;
          activeDerived = refreshedDerived;
          events = refreshed;
          shotProvider = shotsFor(events, activeService);
          loaded = slot;
          refreshStatus.activeSlot = slot;
          refreshStatus.loadedSeason = next.season;
          refreshStatus.loadedAt = new Date().toISOString();
          console.log('Loaded season update', next.season, slot);
          return;
        } catch (err) {
          rejectedSlots.add(slot);
          console.warn(
            'Rejected season update',
            slot,
            err instanceof Error ? err.message : '',
          );
        }
      }
    } catch {
      console.warn('Unreadable season update pointer');
    } finally {
      loading = false;
    }
  };
  await reload();
  setInterval(() => void reload(), 15000).unref();
  if (autoRefreshEnabled) {
    // A malformed value would make setTimeout fire at once and loop, so fall back instead.
    const duration = (name: string, fallback: number, least: number) => {
      const ms = Number(process.env[name] || fallback);
      return Number.isFinite(ms)
        ? Math.min(Math.max(ms, least), 2 ** 31 - 1)
        : fallback;
    };
    const normalIntervalMs = duration('NBA_REFRESH_INTERVAL_MS', 6 * 3600_000, 60_000);
    const initialDelayMs = duration('NBA_REFRESH_INITIAL_DELAY_MS', 60_000, 0);
    process.once('exit', () => refreshWorker?.kill());
    const backoffDelay = (failures: number) =>
      Math.min(normalIntervalMs, 5 * 60_000 * 2 ** Math.min(failures - 1, 4));
    let next: ReturnType<typeof setTimeout> | undefined;
    const schedule = (delay: number) => {
      clearTimeout(next);
      next = setTimeout(refresh, delay);
      next.unref();
    };
    const refresh = () => {
      if (refreshWorker) return;
      let settled = false;
      refreshStatus.lastAttemptAt = new Date().toISOString();
      const child = fork(new URL('./scripts/refresh-league.js', import.meta.url), [], {
        execArgv: ['--max-old-space-size=96'],
      });
      refreshWorker = child;
      const finish = (ok: boolean, reason: string | null) => {
        if (settled) return;
        settled = true;
        refreshWorker = null;
        const nowIso = new Date().toISOString();
        if (ok) {
          refreshStatus.lastSuccessAt = nowIso;
          refreshStatus.lastFailure = null;
          refreshStatus.consecutiveFailures = 0;
          void reload();
          schedule(normalIntervalMs);
        } else {
          refreshStatus.lastFailureAt = nowIso;
          refreshStatus.lastFailure =
            reason && !/[\\/]|token|password/i.test(reason)
              ? reason
              : 'Refresh worker exited with an error.';
          refreshStatus.consecutiveFailures++;
          schedule(backoffDelay(refreshStatus.consecutiveFailures));
        }
      };
      let said: string | null = null;
      child.on('message', (m: { reason?: unknown }) => {
        if (typeof m?.reason === 'string') said = m.reason.slice(0, 200);
      });
      child.on('error', (err) => {
        console.warn('Could not start season update', err.message);
        finish(false, `Could not start worker: ${err.message}`);
      });
      child.once('close', (code, signal) => {
        if (code === 0) finish(true, null);
        else finish(false, said ?? `Worker exited (${code ?? signal ?? 'unknown'})`);
      });
    };
    schedule(initialDelayMs);
    // Once the last game of a day is final, its box scores are worth fetching soon rather than at
    // the next regular time. NBA.com settles its figures for a while after the buzzer.
    const soonAfterFinals = async () => {
      if (refreshWorker || refreshStatus.consecutiveFailures) return;
      const since =
        Date.now() - Date.parse(refreshStatus.lastAttemptAt ?? '1970-01-01');
      if (since < 75 * 60_000) return;
      const board = (
        (await live.scoreboard()).value as {
          scoreboard: { gameDate: string; games: { gameStatus: number }[] };
        }
      ).scoreboard;
      const { scopes } = activeService.archive.summary(
        activeService.archive.seasons.at(-1)!,
      );
      const held = Object.values(scopes).map((x) => x?.lastDate ?? '');
      if (
        board.games.length &&
        board.games.every((g) => g.gameStatus === 3) &&
        held.every((date) => date < board.gameDate)
      )
        schedule(20 * 60_000);
    };
    setInterval(
      () => void soonAfterFinals().catch(() => undefined),
      30 * 60_000,
    ).unref();
  }
}
const players = createPlayerProvider(config);
const app = createApp(current ? withCurrentRosters(players, current.store) : players, {
  ...(current ? { current } : {}),
  playerSource: config.mode,
  historyProvider: withHistorySnapshot(
    archiveMode === 'bundled'
      ? new WikidataHistoryProvider(() =>
          Promise.reject(new TypeError('Wikidata disabled: bundled mode')),
        )
      : new WikidataHistoryProvider(),
  ),
  archiveChampions: () =>
    (activeDerived ?? new LeagueHonours(leagueService)).honours().champions,
  archiveProvider: new WikipediaArchiveProvider(wikiClient, archiveMode),
  teamArchiveProvider: new WikipediaTeamArchiveProvider(
    wikiClient,
    undefined,
    (team) => {
      const found = recordedProvider.dataset.snapshots.find(
        (s) => s.team.id === team.id,
      );
      return found
        ? recordedTeamArchive(found, recordedProvider.dataset.createdAt)
        : null;
    },
  ),
  recordedArchiveProvider: recordedProvider,
  leagueService,
  ...(leagueDerivedCache ? { leagueDerivedCache } : {}),
  leagueLive: live,
  leagueHandler,
  shotArchiveProvider: () => shotProvider,
  awardsProvider:
    archiveMode === 'bundled' ? bundledAwards : new WikipediaAwardsProvider(wikiClient),
  lineupStudyProvider: await createLineupStudyProvider(),
  draftProvider:
    archiveMode === 'bundled' ? bundledDraft : new WikipediaDraftProvider(wikiClient),
  archiveMode,
  ...(config.mode === 'nba-stats'
    ? {
        totalsProvider: new NbaSeasonTotalsProvider(
          createNbaStatsHttpClient({ timeoutMs: config.timeoutMs }),
        ),
        bioProvider: new NbaPlayerBioProvider(
          createNbaStatsHttpClient({ timeoutMs: config.timeoutMs }),
        ),
        gamesProvider: new NbaGameResearchProvider(
          createNbaStatsHttpClient({ timeoutMs: config.timeoutMs }),
        ),
      }
    : {}),
});

if (process.env.NBA_WORK_DIR) {
  app.locals.releaseReady = () =>
    Boolean(
      refreshRoot &&
      autoRefreshEnabled &&
      current?.collecting &&
      refreshStatus.activeSlot &&
      readSlots(refreshRoot)[0] === refreshStatus.activeSlot,
    );
}
app.listen(
  { port, ...(process.env.NBA_LOOPBACK_ONLY === 'true' ? { host: '127.0.0.1' } : {}) },
  () => {
    console.log(
      `NBA Performance Explorer API listening on http://localhost:${port} (provider: ${config.mode})`,
    );
    if (current?.collecting) current.scheduler.start();
    // The production build already performed the archive scans. Never repeat them on the
    // serving thread: Render Free has only 0.15 CPU and a five-second health-check deadline.
    if (leagueDerivedCache) return;
    // Derive the champions and the single-game records once in the background, yielding between
    // seasons, so the first visitor does not wait and requests are served meanwhile.
    setTimeout(() => {
      void (async () => {
        try {
          await new LeagueHonours(leagueService).warm();
          await new LeagueRecords(leagueService).warm();
        } catch {
          // Each route reports its own failure.
        }
      })();
    }, 1000).unref();
  },
);
