// Puts the pieces together for the running server.
import type { LeagueStatusResponse } from '@nba-performance-explorer/contracts';
import { mkdirSync } from 'node:fs';
import type { NbaLiveClient } from '../league/league-live.js';
import { currentDirectory } from './current-dir.js';
import { createSourceFetch, type SourceFetch } from './current-http.js';
import { CurrentScheduler, pauseFor, tipsNear } from './current-scheduler.js';
import { CurrentStore, FEEDS, type FeedId } from './current-store.js';
import { CurrentSync } from './current-sync.js';
import { CurrentView } from './current-view.js';
import { teamProfile } from './team-names.js';
import { PhotoStore } from './photos.js';

const NAMES: Record<FeedId, [name: string, note: string]> = {
  injuries: [
    'NBA official injury report',
    'Read every 15 minutes when games are within a day and a half, as each report is published.',
  ],
  lineups: [
    'NBA daily starting groups',
    'Read every few minutes in the hour and a half before a tip-off, less often earlier that day.',
  ],
  transactions: [
    'NBA transactions log',
    'Read every 20 minutes by day and hourly overnight. The league posts a move once it is official.',
  ],
  rosters: [
    'NBA player list and team rosters',
    'The full list is read every half hour by day; each team’s own roster is compared about once a day.',
  ],
  schedule: [
    'Schedule changes',
    'Compared with the kept schedule every half hour, more often near a tip-off.',
  ],
  photos: [
    'NBA player portraits',
    'Checked every two weeks, daily for a month after a move, and more slowly while none exists.',
  ],
};

export interface CurrentRuntime {
  store: CurrentStore;
  view: CurrentView;
  photos: PhotoStore;
  scheduler: CurrentScheduler;
  collecting: boolean;
}

/**
 * Null when no folder is set. `NBA_CURRENT_UPDATES=false` keeps what the folder already holds on
 * the pages but asks the league for nothing.
 */
export function createCurrentRuntime(
  live: NbaLiveClient,
  options: {
    env?: NodeJS.ProcessEnv;
    busy?: () => boolean;
    fetch?: SourceFetch;
    log?: (line: string) => void;
  } = {},
): CurrentRuntime | null {
  const env = options.env ?? process.env;
  const dir = currentDirectory(env);
  if (!dir) return null;
  mkdirSync(dir, { recursive: true });
  const store = new CurrentStore(dir);
  // A replay folder is never mixed with real updates.
  const collecting = env.NBA_CURRENT_UPDATES !== 'false' && !store.state.replay;
  const fetch = options.fetch ?? createSourceFetch();
  const photos = new PhotoStore(dir, fetch);
  const view = new CurrentView(store, { collecting });
  const scheduler = new CurrentScheduler({
    dir,
    store,
    photos,
    sync: new CurrentSync({
      store,
      fetch,
      schedule: () => live.freshSchedule(env.NBA_5D === '1'),
    }),
    ...(options.busy ? { busy: options.busy } : {}),
    ...(options.log ? { log: options.log } : {}),
  });
  live.replacement = (id) => view.resolve(id);
  live.keptSchedule = () => keptSchedule(store);
  live.feeds = () => feedStatus(store, collecting);
  return { store, view, photos, scheduler, collecting };
}

/** The kept schedule in the league file's own shape: dates, times and teams, never a score. */
function keptSchedule(store: CurrentStore) {
  store.sync();
  const { season } = store.state;
  const { checkedAt, publishedAt } = store.feed('schedule');
  if (!season || !checkedAt || !store.schedule.size) return null;
  const now = Date.now();
  const team = (id: number) => {
    const { city, name, abbreviation } = teamProfile(id);
    return { teamId: id, teamTricode: abbreviation, teamCity: city, teamName: name };
  };
  const games = [...store.schedule.values()]
    .filter((g) => g.st !== 'withdrawn')
    .map((g) => {
      const ahead = Date.parse(g.tip ?? `${g.date}T23:59:00-05:00`) > now;
      return {
        gameId: g.id,
        // A game that should have begun has a result this copy cannot know.
        gameStatus: ahead ? 1 : 0,
        gameStatusText:
          g.st === 'postponed'
            ? 'PPD'
            : g.st === 'canceled'
              ? 'Canceled'
              : !g.tip
                ? 'TBD'
                : ahead
                  ? 'Scheduled'
                  : 'Result not received',
        gameDateEst: `${g.date}T00:00:00Z`,
        gameDateTimeUTC: g.tip ?? '',
        homeTeam: team(g.home),
        awayTeam: team(g.away),
      };
    });
  return {
    value: { leagueSchedule: { seasonYear: season, gameDates: [{ games }] } },
    retrievedAt: checkedAt,
    sourceUpdatedAt: publishedAt,
    cached: true,
  };
}

function feedStatus(
  store: CurrentStore,
  collecting: boolean,
): LeagueStatusResponse['sources'] {
  store.sync();
  const now = Date.now();
  const tips = tipsNear(store, now);
  return FEEDS.map((id) => {
    const f = store.feed(id);
    // Late by more than two turns is stale, whatever the turn is at this time of day.
    const turn = {
      injuries: 15 * 60_000 + pauseFor('injuries', tips, now),
      lineups: pauseFor('lineups', tips, now),
      transactions: pauseFor('moves', tips, now),
      rosters: pauseFor('rosters', tips, now),
      schedule: pauseFor('schedule', tips, now),
      photos: 2 * 3600_000,
    }[id];
    const ok = f.checkedAt ? Date.parse(f.checkedAt) : null;
    const bad = f.failedAt ? Date.parse(f.failedAt) : null;
    return {
      id: `current-${id}`,
      name: NAMES[id][0],
      state:
        ok === null && bad === null
          ? 'not-contacted'
          : ok === null || (bad !== null && bad > ok && f.failures > 2)
            ? 'unavailable'
            : now - ok > 2 * turn + 5 * 60_000
              ? 'stale'
              : 'current',
      lastSuccessAt: f.checkedAt,
      lastFailureAt: f.failedAt,
      lastFailure: f.failure,
      sourceUpdatedAt: f.publishedAt,
      freshnessSeconds: Math.max(60, Math.round((2 * turn) / 1000)),
      note: collecting
        ? NAMES[id][1]
        : `Automatic updates are off here. ${NAMES[id][1]}`,
    };
  });
}
