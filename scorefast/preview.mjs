import {
  CurrentVersionResponseSchema,
  CurrentPhotosResponseSchema,
  CurrentOverviewResponseSchema,
  LeagueSnapshotResponseSchema,
  LeagueGamesResponseSchema,
  LeagueCalendarResponseSchema,
  LeagueGameDetailResponseSchema,
  LeaguePlayByPlayResponseSchema,
  LeagueStandingsResponseSchema,
} from '@nba-performance-explorer/contracts';
import bounds from './archive-bounds.json' with { type: 'json' };
import upstream from './edge.mjs';
import { gameEvents, playerShots } from './player-shots.mjs';
import {
  ANALYTICS_METRICS,
  LEADER_METRICS,
  TEAM_RANKING_METRICS,
  computeCohortResponse,
  computeEraPlayers,
  computeGameShots,
  computeLeagueLeaders,
  computeLeagueTeamRankings,
} from './league-edge.mjs';
import {
  ARCHIVE_METRICS,
  PROFILE_METRIC_SET,
  SIMILARITY_METRICS,
  TEAM_WB_METRICS,
  computeRecordedAnalytics,
  computeRecordedCalendar,
  computeRecordedDiscovery,
  computeRecordedHypothetical,
  computeRecordedLeaders,
  computeRecordedPlayerComparison,
  computeRecordedProfiles,
  computeRecordedProgression,
  computeRecordedRecords,
  computeRecordedSimilarity,
  computeRecordedTeamComparison,
  computeRecordedTeamRankings,
  computeRecordedWorkbench,
} from './recorded-edge.mjs';

const reply = (status) =>
  new Response(null, { status, headers: { 'cache-control': 'no-store' } });
const privateHeaders = {
  'cache-control': 'private, no-store',
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
};
const immutableApiHeaders = {
  'cache-control': 'public, max-age=86400, stale-while-revalidate=604800',
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
};
const LATEST_SEASON = bounds.latestSeason ?? '2026-27';
const CURRENT_MONTH = bounds.last.slice(0, 7);
const ARCHIVE_FIRST = bounds.first;
const ARCHIVE_LAST = bounds.last;
const SCHEDULE_LAST = bounds.scheduleLast;
const SNAPSHOT_AT = Date.parse(bounds.builtAt ?? '2026-12-27T18:00:00.000Z');
const CLINCHER_ID = bounds.clincherId ?? 'nba:0042500405';

const allowed =
  /^(?:league\/(?:seasons|games)|predictions\/(?:status|(?:context|season|postseason|snapshots|slate)\/[a-f0-9]{20}))$/;

// Do not replace a known-good saved result with an HTML fallback or unrelated JSON.
const currentSchemas = new Map([
  ['current/version', CurrentVersionResponseSchema],
  ['current/photos', CurrentPhotosResponseSchema],
  ['current/overview', CurrentOverviewResponseSchema],
  ['league/snapshot', LeagueSnapshotResponseSchema],
]);

// What the second score server may answer. It has no injury, roster or forecast data.
const scoreSchema = (path) =>
  path === 'league/games'
    ? LeagueGamesResponseSchema
    : path === 'league/calendar'
      ? LeagueCalendarResponseSchema
      : path === 'league/standings/current'
        ? LeagueStandingsResponseSchema
        : /^league\/games\/(?:nba%3A|nba:)?\d{10}$/.test(path)
          ? LeagueGameDetailResponseSchema
          : /^league\/games\/(?:nba%3A|nba:)?\d{10}\/play-by-play$/.test(path)
            ? LeaguePlayByPlayResponseSchema
            : null;

// The home page and league summary have no second server, so their last good answer is shared
// between regions. Written at most every half hour: storage writes are limited per day.
const shared = new Set(['current/overview', 'league/snapshot']);
const SHARE_EVERY = 1800000;
async function lastShared(env, path) {
  if (!env.PUBLIC || !shared.has(path)) return null;
  const r = await env.PUBLIC.getWithMetadata('last/' + path, {
    type: 'arrayBuffer',
    cacheTtl: 300,
  }).catch(() => null);
  return r?.value && r.metadata?.at ? { bytes: r.value, at: r.metadata.at } : null;
}
async function share(env, path, bytes, at) {
  if (!env.PUBLIC || !shared.has(path)) return;
  const held = await lastShared(env, path);
  if (held && at - held.at < SHARE_EVERY) return;
  await env.PUBLIC.put('last/' + path, bytes, { metadata: { at } });
}

/**
 * Ask the main data server, and for scores a second one as soon as the first fails or is slow.
 * The second answer counts only when it has the right shape and was read from NBA.com recently.
 */
async function askOrigin(req, env, path) {
  const main = upstream.fetch(req, env);
  const schema = env.SCORES_BACKUP && scoreSchema(path);
  if (!schema) return main;
  let settled = false;
  const first = main.then((r) => {
    // A 404 for one game can mean that only this server could not reach NBA.com.
    const gone = r.status === 404 && path.startsWith('league/games/');
    if (r.status >= 500 || gone || [401, 403, 429].includes(r.status)) throw r;
    settled = true;
    return r;
  });
  const second = (async () => {
    let timer;
    await Promise.race([
      first.catch(() => {}),
      new Promise((resolve) => (timer = setTimeout(resolve, 700))),
    ]);
    clearTimeout(timer);
    if (settled) throw Error('not needed');
    const url = new URL(req.url);
    const r = await fetch(new URL(url.pathname + url.search, env.SCORES_BACKUP), {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(20000),
    });
    if (r.status !== 200) throw Error('second score server: ' + r.status);
    const body = await r.text();
    const data = JSON.parse(body);
    const read = Date.parse(data.provenance?.retrievedAt);
    const recent =
      Date.now() - read < 900000 || (aboutOneGame(path, url) && finished(path, data));
    if (!schema.safeParse(data).success || !recent)
      throw Error('second score server: not usable');
    return new Response(body, { headers: privateHeaders });
  })();
  try {
    return await Promise.any([first, second]);
  } catch {
    return main;
  }
}

const aboutOneGame = (path, url) =>
  path.startsWith('league/games/') ||
  (path === 'shots' && url.searchParams.has('game'));
/** Whether an answer about one game describes it completed: such answers are kept for a week. */
const finished = (path, data) =>
  path === 'shots'
    ? data.inProgress === false && data.filteredAttempts > 0
    : path.endsWith('/play-by-play')
      ? data.complete === true
      : data.game?.status === 'final';

const stamp = (at, saved = false, immutable = false) => ({
  ...(immutable ? immutableApiHeaders : privateHeaders),
  'x-nba-asof': new Date(at).toISOString(),
  ...(saved ? { 'x-nba-saved': '1' } : {}),
});

async function publish(req, env, key) {
  if (
    req.method !== 'PUT' ||
    !env.ORIGIN_KEY ||
    req.headers.get('x-origin-key') !== env.ORIGIN_KEY ||
    !allowed.test(key)
  )
    return reply(404);
  const bytes = await req.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > 3000000) return reply(413);
  const data = JSON.parse(new TextDecoder().decode(bytes));
  const rev = key.split('/')[2];
  if (rev && data.snapshot !== rev) return reply(400);
  if (
    key === 'predictions/status' &&
    (!data.available || !/^[a-f0-9]{20}$/.test(data.snapshot))
  )
    return reply(400);
  if (
    (key === 'league/games' && !Array.isArray(data.games)) ||
    (key === 'league/seasons' && !data.seasons?.length)
  )
    return reply(400);
  await env.PUBLIC.put(key, bytes, {
    metadata: { at: Date.now(), rev: data.snapshot ?? null },
    ...(rev ? { expirationTtl: 1209600 } : {}),
  });
  return reply(204);
}

async function get(env, key, ctx, url) {
  try {
    const local = new Request(url.origin + '/_public-copy/' + key);
    const cache = caches.default;
    const hit = await cache.match(local).catch(() => null);
    if (hit)
      return {
        bytes: await hit.arrayBuffer(),
        at: Number(hit.headers.get('at')),
        rev: hit.headers.get('rev'),
      };
    const r = await env.PUBLIC.getWithMetadata(key, {
      type: 'arrayBuffer',
      cacheTtl: 60,
    });
    if (r.value && r.metadata?.at) {
      const { at, rev } = r.metadata;
      const age =
        key === 'predictions/status'
          ? 60
          : key === 'league/games'
            ? 30
            : key === 'league/seasons'
              ? 180
              : 86400;
      const copy = new Response(r.value, {
        headers: {
          at: String(at),
          rev: rev || '',
          'cache-control': 'public,max-age=' + age,
        },
      });
      ctx.waitUntil(cache.put(local, copy).catch(() => {}));
      return { bytes: r.value, ...r.metadata };
    }
  } catch {
    /* Continue to the fallback when this source is unavailable. */
  }
}

/**
 * The status of an earlier forecast, rebuilt from its stored parts. Every forecast page waits for
 * it while the season is on hold, and the main server often takes too long to reopen a revision.
 */
async function earlierStatus(env, rev, ctx, url) {
  const [stored, latest] = await Promise.all([
    get(env, 'predictions/context/' + rev, ctx, url),
    get(env, 'predictions/status', ctx, url),
  ]);
  if (!stored) return null;
  const now = latest ? JSON.parse(new TextDecoder().decode(latest.bytes)) : {};
  if (now.snapshot === rev) return null;
  const { records, schedule, locked, blocked, graded, players, ...meta } = JSON.parse(
    new TextDecoder().decode(stored.bytes),
  );
  if (meta.snapshot !== rev || !records || !Array.isArray(schedule)) return null;
  const games = Object.values(records).reduce((n, r) => n + r.w + r.l, 0) / 2;
  return {
    ...meta,
    warnings: [...new Set([...(meta.warnings ?? []), 'Historical revision'])],
    available: true,
    lastSuccess: meta.generated,
    scheduleChecked: now.scheduleChecked ?? meta.cutoff,
    ...(now.refresh ? { refresh: now.refresh } : {}),
    coherent: now.coherent ?? null,
    stale: true,
    scenarios: false,
    precise: false,
    reconciliation: {
      accepted: games,
      through: meta.through,
      future: schedule.length,
      issues: [],
    },
  };
}

// Verify Content-Type is JSON so SPA not_found_handling (index.html 200) is never parsed as JSON.
async function fetchEdgeAsset(env, url, relPath) {
  if (!env.ASSETS) return null;
  try {
    const res = await env.ASSETS.fetch(new Request(url.origin + relPath));
    if (
      res.status !== 200 ||
      !res.headers.get('content-type')?.includes('application/json')
    )
      return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

async function fetchEdgeJson(env, url, relPath) {
  const bytes = await fetchEdgeAsset(env, url, relPath);
  if (!bytes) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

const enc = (obj) => new TextEncoder().encode(JSON.stringify(obj)).buffer;
const fold = (s) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const SEASON_RE = /^\d{4}-\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const TEAM_ID_RE = /^nba(?::|%3A)(\d{10})$/;
const PLAYER_ID_RE = /^[1-9]\d{0,11}$/;
const CAREER_METRICS = new Set([
  'pointsPerGame',
  'reboundsPerGame',
  'assistsPerGame',
  'trueShooting',
  'effectiveFieldGoal',
  'pointsPer36',
]);

/** An answer that needs no server: this record cannot exist, so nobody should wait to hear it. */
const unknown = (code, message) => ({
  bytes: enc({ error: { code, message, status: 404 } }),
  immutable: true,
  status: 404,
  at: SNAPSHOT_AT,
});
const isTeam = (id) => id >= 'nba:1610612737' && id <= 'nba:1610612766';

function onlyParams(params, allowedKeys) {
  const seen = new Set();
  for (const k of params.keys()) {
    if (!allowedKeys.has(k) || seen.has(k)) return false;
    seen.add(k);
  }
  return true;
}

function neighborDates(sortedDates, target) {
  let lo = 0,
    hi = sortedDates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedDates[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  const previousDate = lo > 0 ? sortedDates[lo - 1] : null;
  let nextIdx = lo;
  if (nextIdx < sortedDates.length && sortedDates[nextIdx] === target) nextIdx++;
  const nextDate = nextIdx < sortedDates.length ? sortedDates[nextIdx] : null;
  return { previousDate, nextDate };
}

function seasonOfGameId(bareId) {
  const yy = Number(bareId.slice(3, 5));
  const start = yy >= 46 ? 1900 + yy : 2000 + yy;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

function efficiencyMetrics(s) {
  const ratio = (made, attempted) =>
    made !== null && attempted !== null && attempted > 0 ? made / attempted : null;
  return {
    fieldGoalPercentage: ratio(s.fieldGoalsMade, s.fieldGoalsAttempted),
    threePointPercentage: ratio(s.threesMade, s.threesAttempted),
    freeThrowPercentage: ratio(s.freeThrowsMade, s.freeThrowsAttempted),
    effectiveFieldGoal:
      s.fieldGoalsMade !== null &&
      s.threesMade !== null &&
      s.fieldGoalsAttempted !== null &&
      s.fieldGoalsAttempted > 0
        ? (s.fieldGoalsMade + 0.5 * s.threesMade) / s.fieldGoalsAttempted
        : null,
    trueShooting:
      s.points !== null &&
      s.fieldGoalsAttempted !== null &&
      s.freeThrowsAttempted !== null &&
      s.fieldGoalsAttempted + 0.44 * s.freeThrowsAttempted > 0
        ? s.points / (2 * (s.fieldGoalsAttempted + 0.44 * s.freeThrowsAttempted))
        : null,
    assistTurnover: ratio(s.assists, s.turnovers),
    pointsPer36:
      s.points !== null && s.minutes !== null && s.minutes > 0
        ? (36 * s.points) / s.minutes
        : null,
  };
}

function buildCareerResponse(player, records, rawStints, metric, minGames, scope) {
  const stints = (rawStints || [])
    .map((st) => {
      const abbr = st.abbreviation ?? st.teamAbbreviation;
      const tid = String(st.teamId).startsWith('nba:')
        ? String(st.teamId)
        : `nba:${st.teamId}`;
      return {
        season: st.season,
        teamId: tid,
        abbreviation: abbr,
        gamesPlayed: st.gamesPlayed,
      };
    })
    .filter(
      (st) => /^[A-Z]{3}$/.test(st.abbreviation) && /^nba:\d{10}$/.test(st.teamId),
    );
  const seasons = (records || [])
    .map((record) => {
      const perGame = (n) =>
        n !== null && record.gamesPlayed > 0 ? n / record.gamesPlayed : null;
      return {
        totals: record,
        metrics: efficiencyMetrics(record),
        pointsPerGame: perGame(record.points),
        reboundsPerGame: perGame(record.rebounds),
        assistsPerGame: perGame(record.assists),
        ageOnOctober1: null,
        teams: stints.filter((s) => s.season === record.season),
      };
    })
    .sort((a, b) => a.totals.season.localeCompare(b.totals.season));

  const numberKeys = [
    'minutes',
    'points',
    'rebounds',
    'assists',
    'turnovers',
    'fieldGoalsMade',
    'fieldGoalsAttempted',
    'threesMade',
    'threesAttempted',
    'freeThrowsMade',
    'freeThrowsAttempted',
  ];
  let aggregate = null;
  if (seasons.length) {
    const sums = {};
    for (const key of numberKeys) {
      sums[key] = records.some((r) => r[key] === null)
        ? null
        : records.reduce((sum, r) => sum + (r[key] ?? 0), 0);
    }
    const gamesPlayed = records.reduce((sum, r) => sum + r.gamesPlayed, 0);
    aggregate = {
      ...sums,
      seasonsReported: records.length,
      gamesPlayed,
      metrics: efficiencyMetrics({
        ...sums,
        playerId: player.id,
        season: records[0].season,
        gamesPlayed,
      }),
    };
  }
  const metricVal = (s) =>
    metric === 'pointsPerGame' ||
    metric === 'reboundsPerGame' ||
    metric === 'assistsPerGame'
      ? s[metric]
      : s.metrics[metric];
  const qualified = [];
  for (const s of seasons) {
    const v = metricVal(s);
    if (s.totals.gamesPlayed >= minGames && v !== null) {
      qualified.push({ season: s.totals.season, value: v });
    }
  }
  const best = qualified.length ? Math.max(...qualified.map((q) => q.value)) : null;
  const milestones = [];
  if (aggregate) {
    for (const [key, thresholds] of [
      ['points', [1000, 5000, 10000, 20000, 30000, 40000]],
      ['rebounds', [1000, 2500, 5000, 7500, 10000, 15000]],
      ['assists', [1000, 2500, 5000, 7500, 10000, 15000]],
    ]) {
      for (const threshold of thresholds) {
        let running = 0;
        let reachedByReportedSeason = null;
        for (const s of seasons) {
          const amount = s.totals[key];
          running = amount === null || running === null ? null : running + amount;
          if (!reachedByReportedSeason && running !== null && running >= threshold) {
            reachedByReportedSeason = s.totals.season;
          }
        }
        milestones.push({
          metric: key,
          threshold,
          reportedTotal: aggregate[key],
          reached: reachedByReportedSeason
            ? true
            : aggregate[key] === null
              ? null
              : aggregate[key] >= threshold,
          reachedByReportedSeason,
        });
      }
    }
  }
  const iso = new Date(SNAPSHOT_AT).toISOString();
  return {
    player,
    birthDate: null,
    birthDateRetrievedAt: null,
    ageReference: 'October 1 of season start year',
    status: seasons.length ? 'available' : 'records-unavailable',
    seasons,
    aggregate,
    milestones,
    peak: {
      metric,
      minGames,
      qualifiedSeasons: qualified.length,
      excludedSeasons: records.length - qualified.length,
      value: best,
      seasons: qualified.filter((q) => q.value === best).map((q) => q.season),
    },
    provenance: {
      source: 'nba-stats',
      servedAt: iso,
      retrievedAt: iso,
      asOf: null,
      isLive: false,
      scope,
      coverage: `Reported ${scope} rows only; career completeness and season completion are not verified.`,
      warnings: [
        'Trade aggregate rows count once. Missing counts remain unavailable; no per-game averages are summed.',
        'Peak means the highest selected metric among reported seasons meeting the minimum games; all exact ties are retained.',
        'Birth date source unavailable; age values are not inferred.',
        'Age is completed calendar years on October 1 of the season start year, calculated from sourced birth date; not draft age or official seasonal age.',
        'Team stint abbreviations and NBA IDs are source records, not transfer dates or reconstructed historical franchise names.',
      ],
    },
  };
}

/**
 * Resolves a request against precomputed Workers Static Assets (/edge-data/* and /score-days/*)
 * and live KV records. Returns `{ bytes, immutable, at }` or null.
 * `immutable: true` skips origin completely; `immutable: false` serves instant SWR backup.
 */
async function resolveEdgeSnapshot(env, url, path, ctx) {
  if (!env.ASSETS) return null;
  const params = url.searchParams;

  // Addresses that no team, player or game can have.
  const askedTeam = /^(?:teams|league\/teams|current\/teams)\/([^/]+)/.exec(path)?.[1];
  const teamId = askedTeam
    ? decodeURIComponent(askedTeam)
    : path === 'league/team-season'
      ? params.get('team')
      : null;
  if (teamId && TEAM_ID_RE.test(teamId) && !isTeam(teamId))
    return unknown('TEAM_NOT_FOUND', 'There is no NBA team at this address.');
  if (/^(?:league\/|current\/)?players\/\d{8,}(?:\/|$)/.test(path))
    return unknown('PLAYER_NOT_FOUND', 'There is no player at this address.');
  const askedGame = /^league\/games\/nba(?::|%3A)(\d{10})(?:\/|$)/.exec(path)?.[1];
  if (askedGame && Number(askedGame.slice(5)) > 9999)
    return unknown('LEAGUE_GAME_UNKNOWN', 'There is no game at this address.');

  // 0. Edge health check (verifies static edge bundle is mounted and readable).
  if (path === 'health' && !url.search) {
    const meta = await fetchEdgeAsset(env, url, '/edge-data/meta.json');
    if (meta) {
      return {
        bytes: enc({
          status: 'ok',
          timestamp: new Date().toISOString(),
          service: 'nba-performance-explorer-api',
        }),
        immutable: true,
        at: Date.now(),
      };
    }
  }

  // 1. Static 30-team directory, individual team identities & 2023-24 team archives.
  if (path === 'teams') {
    if (!onlyParams(params, new Set(['search']))) return null;
    const rawSearch = params.get('search');
    if (rawSearch && rawSearch.length > 80) return null;
    const bytes = await fetchEdgeAsset(env, url, '/edge-data/teams/index.json');
    if (!bytes) return null;
    const term = (rawSearch ?? '').trim().toLowerCase();
    if (!term) return { bytes, immutable: true, at: SNAPSHOT_AT };
    const data = JSON.parse(new TextDecoder().decode(bytes));
    const filtered = {
      ...data,
      teams: data.teams.filter((t) =>
        `${t.name} ${t.abbreviation}`.toLowerCase().includes(term),
      ),
    };
    return { bytes: enc(filtered), immutable: true, at: SNAPSHOT_AT };
  }
  const teamMatch = /^teams\/(nba(?::|%3A)\d{10})$/.exec(path);
  if (teamMatch && !url.search) {
    const safe = decodeURIComponent(teamMatch[1]).replace(':', '_');
    const bytes = await fetchEdgeAsset(env, url, `/edge-data/teams/${safe}.json`);
    return bytes ? { bytes, immutable: true, at: SNAPSHOT_AT } : null;
  }
  const teamArchiveMatch = /^teams\/(nba(?::|%3A)\d{10})\/archive$/.exec(path);
  if (teamArchiveMatch && onlyParams(params, new Set(['season']))) {
    const season = params.get('season') || '2023-24';
    if (season === '2023-24') {
      const safe = decodeURIComponent(teamArchiveMatch[1]).replace(':', '_');
      const bytes = await fetchEdgeAsset(
        env,
        url,
        `/edge-data/teams/archive/${safe}.json`,
      );
      return bytes ? { bytes, immutable: true, at: SNAPSHOT_AT } : null;
    }
  }

  // 2. Current runtime (/api/current/*) — eliminates global /api/current/version hangs.
  if (path === 'current/version' && !url.search) {
    const bytes = await fetchEdgeAsset(env, url, '/edge-data/current/version.json');
    return bytes ? { bytes, immutable: false, at: SNAPSHOT_AT } : null;
  }
  if (path === 'current/overview' && !url.search) {
    const bytes = await fetchEdgeAsset(env, url, '/edge-data/current/overview.json');
    return bytes ? { bytes, immutable: false, at: SNAPSHOT_AT } : null;
  }
  if (path === 'current/photos' && !url.search) {
    const bytes = await fetchEdgeAsset(env, url, '/edge-data/current/photos.json');
    return bytes ? { bytes, immutable: false, at: SNAPSHOT_AT } : null;
  }
  const curTeamMatch = /^current\/teams\/(nba(?::|%3A)\d{10})$/.exec(path);
  if (curTeamMatch && !url.search) {
    const safe = decodeURIComponent(curTeamMatch[1]).replace(':', '_');
    const bytes = await fetchEdgeAsset(
      env,
      url,
      `/edge-data/current/teams/${safe}.json`,
    );
    return bytes ? { bytes, immutable: false, at: SNAPSHOT_AT } : null;
  }
  const curPlayerMatch = /^current\/players\/([1-9]\d{0,9})$/.exec(path);
  if (curPlayerMatch && !url.search) {
    const pid = curPlayerMatch[1];
    const shard = await fetchEdgeJson(
      env,
      url,
      `/edge-data/current/players-shards/${Number(pid) % 20}.json`,
    );
    if (shard?.[pid])
      return { bytes: enc(shard[pid]), immutable: false, at: SNAPSHOT_AT };
    const iso = new Date(SNAPSHOT_AT).toISOString();
    return {
      bytes: enc({
        recorded: false,
        replay: null,
        playerId: pid,
        name: null,
        team: null,
        twoWay: false,
        disputed: false,
        status: null,
        next: null,
        moves: [],
        feeds: {
          roster: { state: 'off', publishedAt: null, checkedAt: iso },
          report: { state: 'off', publishedAt: null, checkedAt: iso },
        },
        servedAt: new Date().toISOString(),
      }),
      immutable: false,
      at: SNAPSHOT_AT,
    };
  }
  const curGameMatch = /^current\/games\/(nba(?::|%3A)\d{10})$/.exec(path);
  if (curGameMatch && !url.search) {
    const gid = decodeURIComponent(curGameMatch[1]);
    const gamesMap = await fetchEdgeJson(env, url, '/edge-data/current/games.json');
    if (gamesMap?.[gid]) {
      return { bytes: enc(gamesMap[gid]), immutable: false, at: SNAPSHOT_AT };
    }
    const iso = new Date(SNAPSHOT_AT).toISOString();
    return {
      bytes: enc({
        gameId: gid,
        recorded: false,
        replay: null,
        date: null,
        startTimeUtc: null,
        closed: false,
        teams: [],
        changes: [],
        headline: null,
        feeds: {
          report: { state: 'off', publishedAt: null, checkedAt: iso },
          starters: { state: 'off', publishedAt: null, checkedAt: iso },
        },
        servedAt: new Date().toISOString(),
      }),
      immutable: false,
      at: SNAPSHOT_AT,
    };
  }

  // 3. Game days (/api/league/games?date=YYYY-MM-DD[&team=nba:...]) across 1983-2027.
  if (
    path === 'league/games' &&
    onlyParams(params, new Set(['date', 'team'])) &&
    params.has('date')
  ) {
    const date = params.get('date');
    const team = params.get('team');
    if (!DATE_RE.test(date) || (team && !TEAM_ID_RE.test(team))) return null;

    if (date > ARCHIVE_LAST && env.PUBLIC) {
      const liveBoard = await get(env, 'league/games', ctx, url);
      if (liveBoard) {
        try {
          const parsed = JSON.parse(new TextDecoder().decode(liveBoard.bytes));
          if (parsed?.date === date) {
            return { bytes: liveBoard.bytes, immutable: false, at: liveBoard.at };
          }
        } catch {
          /* Continue to the fallback when this source is unavailable. */
        }
      }
    }

    if (date >= ARCHIVE_FIRST && date <= SCHEDULE_LAST) {
      const rows = await fetchEdgeJson(
        env,
        url,
        `/score-days/${date.slice(0, 7)}.json`,
      );
      const day = rows?.[date];
      if (day && day.date === date) {
        const immutable = date < `${CURRENT_MONTH}-01`;
        const at = Date.parse(day.provenance?.retrievedAt || '') || SNAPSHOT_AT;
        if (!team) return { bytes: enc(day), immutable, at };
        const filteredGames = day.games.filter(
          (g) => g.home.team.id === team || g.away.team.id === team,
        );
        return {
          bytes: enc({ ...day, games: filteredGames, performers: [] }),
          immutable,
          at,
        };
      }
      const allDates = await fetchEdgeJson(
        env,
        url,
        '/edge-data/league/all-dates.json',
      );
      if (Array.isArray(allDates) && allDates.length) {
        const { previousDate, nextDate } = neighborDates(allDates, date);
        const immutable = date < `${CURRENT_MONTH}-01`;
        const emptyDay = {
          date,
          games: [],
          previousDate,
          nextDate,
          performers: [],
          coverage: 'No NBA games scheduled or archived on this date.',
          provenance: {
            source: 'nba-stats',
            mode: 'committed-snapshot',
            servedAt: new Date(SNAPSHOT_AT).toISOString(),
            retrievedAt: new Date(SNAPSHOT_AT).toISOString(),
            sourceUpdatedAt: null,
            coverage: 'No NBA games scheduled or archived on this date.',
            warnings: [],
          },
        };
        return { bytes: enc(emptyDay), immutable, at: SNAPSHOT_AT };
      }
    }
    return null;
  }

  // 4. Calendar months (/api/league/calendar?month=YYYY-MM) across 1983-10 .. 2027-06.
  if (
    path === 'league/calendar' &&
    onlyParams(params, new Set(['month'])) &&
    params.has('month')
  ) {
    const month = params.get('month');
    if (!MONTH_RE.test(month)) return null;
    if (month >= ARCHIVE_FIRST.slice(0, 7) && month <= '2027-06') {
      const rows = await fetchEdgeJson(env, url, `/score-days/${month}.json`);
      const immutable = month < CURRENT_MONTH;
      if (rows) {
        const dates = Object.keys(rows).sort();
        const days = dates.map((d) => {
          const list = rows[d]?.games ?? [];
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
        const sample = dates.length ? rows[dates[0]] : null;
        return {
          bytes: enc({
            month,
            days,
            provenance: {
              source: 'nba-stats',
              mode: immutable ? 'committed-snapshot' : 'cached',
              servedAt: new Date(SNAPSHOT_AT).toISOString(),
              retrievedAt: sample?.provenance?.retrievedAt ?? null,
              sourceUpdatedAt: null,
              coverage: immutable
                ? 'Archived NBA.com seasons.'
                : 'Archived seasons plus NBA.com’s saved 2026-27 schedule.',
              warnings: [],
            },
          }),
          immutable,
          at: SNAPSHOT_AT,
        };
      }
      return {
        bytes: enc({
          month,
          days: [],
          provenance: {
            source: 'nba-stats',
            mode: 'committed-snapshot',
            servedAt: new Date(SNAPSHOT_AT).toISOString(),
            retrievedAt: new Date(SNAPSHOT_AT).toISOString(),
            sourceUpdatedAt: null,
            coverage: 'No NBA games in this month.',
            warnings: [],
          },
        }),
        immutable,
        at: SNAPSHOT_AT,
      };
    }
    return null;
  }

  // 5. League core endpoints.
  const simpleLeague = {
    'league/seasons': '/edge-data/league/seasons.json',
    'league/honours': '/edge-data/league/honours.json',
    'league/eras': '/edge-data/league/eras.json',
    'league/snapshot': '/edge-data/league/snapshot.json',
    'league/status': '/edge-data/league/status.json',
    'league/pending': '/edge-data/league/pending.json',
    'league/standings/current': '/edge-data/league/standings/current.json',
  };
  if (simpleLeague[path] && !url.search) {
    let bytes = await fetchEdgeAsset(env, url, simpleLeague[path]);
    if (bytes && path === 'league/snapshot') {
      // A game that has tipped off since the build is no longer upcoming; the next ones are.
      const saved = JSON.parse(new TextDecoder().decode(bytes));
      const now = Date.now();
      const months = [now, now + 20 * 86400_000].map((t) =>
        new Date(t).toISOString().slice(0, 7),
      );
      const rows = await Promise.all(
        [...new Set(months)].map((m) =>
          fetchEdgeJson(env, url, `/score-days/${m}.json`),
        ),
      );
      const next = rows
        .flatMap((month) => Object.values(month ?? {}))
        .flatMap((day) => day.games ?? [])
        .filter(
          (g) => g.status === 'scheduled' && Date.parse(g.startTimeUtc ?? '') > now,
        )
        .sort((a, b) => a.startTimeUtc.localeCompare(b.startTimeUtc))
        .slice(0, 8);
      if (next.length) saved.upcoming = next;
      bytes = enc(saved);
    }
    return bytes ? { bytes, immutable: false, at: SNAPSHOT_AT } : null;
  }

  // 6. Standings, bracket, series film room (all 645 series!), standings-race (with conference filter).
  if (path === 'league/standings' && onlyParams(params, new Set(['season']))) {
    const season = params.get('season') || LATEST_SEASON;
    if (!SEASON_RE.test(season)) return null;
    const bytes = await fetchEdgeAsset(
      env,
      url,
      `/edge-data/league/standings/${season}.json`,
    );
    return bytes ? { bytes, immutable: season < LATEST_SEASON, at: SNAPSHOT_AT } : null;
  }
  if (path === 'league/bracket' && onlyParams(params, new Set(['season']))) {
    const season = params.get('season');
    if (season && !SEASON_RE.test(season)) return null;
    const file = season ? `${season}.json` : 'latest.json';
    const bytes = await fetchEdgeAsset(env, url, `/edge-data/league/bracket/${file}`);
    return bytes
      ? { bytes, immutable: Boolean(season && season < LATEST_SEASON), at: SNAPSHOT_AT }
      : null;
  }
  const seriesMatch = /^league\/series\/([^/]+)$/.exec(path);
  if (seriesMatch && !url.search) {
    const rawId = decodeURIComponent(seriesMatch[1]);
    const fullM =
      /^((?:19[4-9]\d|20[0-4]\d)-\d{2})-r([1-4])-([A-Z]{2,4})-([A-Z]{2,4})$/.exec(
        rawId,
      );
    const legM = /^r([1-4])-([A-Z]{2,4})-([A-Z]{2,4})$/.exec(rawId);
    if (fullM || legM) {
      const season = fullM ? fullM[1] : '2023-24';
      const canonical = fullM ? rawId : `2023-24-${rawId}`;
      const rNum = Number(fullM ? fullM[2] : legM[1]);
      const aAbbr = fullM ? fullM[3] : legM[2];
      const bAbbr = fullM ? fullM[4] : legM[3];
      const map = await fetchEdgeJson(
        env,
        url,
        `/edge-data/league/series/${season}.json`,
      );
      if (map) {
        const hit =
          map[canonical] ??
          map[`${season}-r${rNum}-${bAbbr}-${aAbbr}`] ??
          Object.values(map).find(
            (x) =>
              x?.series?.round === rNum &&
              x.series.teams?.some((t) => t.abbreviation === aAbbr) &&
              x.series.teams?.some((t) => t.abbreviation === bAbbr),
          );
        if (hit) {
          return {
            bytes: enc(hit),
            immutable: season < LATEST_SEASON,
            at: SNAPSHOT_AT,
          };
        }
      }
    }
  }
  if (
    path === 'league/standings-race' &&
    onlyParams(params, new Set(['season', 'conference']))
  ) {
    const season = params.get('season');
    const conf = params.get('conference');
    if (
      (season && !SEASON_RE.test(season)) ||
      (conf && conf !== 'East' && conf !== 'West')
    )
      return null;
    const file = season ? `${season}.json` : 'latest.json';
    const immutable = Boolean(season && season < LATEST_SEASON);
    if (!conf) {
      const bytes = await fetchEdgeAsset(
        env,
        url,
        `/edge-data/league/standings-race/${file}`,
      );
      return bytes ? { bytes, immutable, at: SNAPSHOT_AT } : null;
    }
    const data = await fetchEdgeJson(
      env,
      url,
      `/edge-data/league/standings-race/${file}`,
    );
    if (data && Array.isArray(data.conferences)) {
      return {
        bytes: enc({
          ...data,
          conferences: data.conferences.filter((c) => c.conference === conf),
        }),
        immutable,
        at: SNAPSHOT_AT,
      };
    }
  }

  // 7. Records, leaders, team-rankings, movement, distribution (with &player=!), lineups (all 31 seasons!).
  if (
    path === 'league/records' &&
    onlyParams(params, new Set(['scope', 'kind', 'category', 'mode']))
  ) {
    const scope = params.get('scope') || 'regular-season';
    const kind = params.get('kind') || 'game';
    const category = params.get('category') || 'points';
    const mode = params.get('mode') || 'totals';
    if (!/^[a-zA-Z-]+$/.test(`${scope}${kind}${category}${mode}`)) return null;
    const bytes = await fetchEdgeAsset(
      env,
      url,
      `/edge-data/league/records/${scope}__${kind}__${category}__${mode}.json`,
    );
    return bytes ? { bytes, immutable: false, at: SNAPSHOT_AT } : null;
  }
  if (
    path === 'league/leaders' &&
    onlyParams(
      params,
      new Set([
        'season',
        'scope',
        'metric',
        'mode',
        'team',
        'minGames',
        'minAttempts',
        'page',
      ]),
    )
  ) {
    const season = params.get('season') || LATEST_SEASON;
    const scope = params.get('scope') || 'regular-season';
    const metric = params.get('metric') || 'points';
    const mode = params.get('mode') || 'per-game';
    const team = params.get('team') || undefined;
    const minGames = params.has('minGames')
      ? Number(params.get('minGames'))
      : undefined;
    const minAttempts = params.has('minAttempts')
      ? Number(params.get('minAttempts'))
      : undefined;
    const page = params.has('page') ? Number(params.get('page')) : 1;
    if (
      SEASON_RE.test(season) &&
      (scope === 'regular-season' || scope === 'playoffs') &&
      Object.hasOwn(LEADER_METRICS, metric) &&
      (mode === 'totals' ||
        mode === 'per-game' ||
        mode === 'per-36' ||
        mode === 'per-100') &&
      (!team || TEAM_ID_RE.test(team)) &&
      (minGames === undefined ||
        (Number.isInteger(minGames) && minGames >= 0 && minGames <= 100)) &&
      (minAttempts === undefined ||
        (Number.isInteger(minAttempts) && minAttempts >= 0 && minAttempts <= 5000)) &&
      Number.isInteger(page) &&
      page >= 1 &&
      page <= 100
    ) {
      const pool = await fetchEdgeJson(
        env,
        url,
        `/edge-data/league/leaders-pool/${season}__${scope}.json`,
      );
      if (pool) {
        const res = computeLeagueLeaders(
          pool,
          { season, scope, metric, mode, team, minGames, minAttempts, page },
          new Date(SNAPSHOT_AT).toISOString(),
        );
        return {
          bytes: enc(res.body),
          status: res.status,
          immutable: res.status === 200 && season < LATEST_SEASON,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  if (
    path === 'league/team-rankings' &&
    onlyParams(params, new Set(['season', 'scope', 'metric']))
  ) {
    const season = params.get('season') || LATEST_SEASON;
    const scope = params.get('scope') || 'regular-season';
    const metric = params.get('metric') || 'netRating';
    if (
      SEASON_RE.test(season) &&
      (scope === 'regular-season' || scope === 'playoffs') &&
      Object.hasOwn(TEAM_RANKING_METRICS, metric)
    ) {
      const pool = await fetchEdgeJson(
        env,
        url,
        `/edge-data/league/team-rankings-pool/${season}__${scope}.json`,
      );
      if (pool) {
        const body = computeLeagueTeamRankings(
          pool,
          metric,
          new Date(SNAPSHOT_AT).toISOString(),
        );
        return {
          bytes: enc(body),
          immutable: season < LATEST_SEASON,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  if (
    path === 'league/era-players' &&
    onlyParams(params, new Set(['players', 'minMinutes'])) &&
    params.has('players')
  ) {
    const ids = params.get('players').split(',').filter(Boolean);
    const minMinutes = params.has('minMinutes')
      ? Number(params.get('minMinutes'))
      : 500;
    if (
      ids.length >= 1 &&
      ids.length <= 4 &&
      new Set(ids).size === ids.length &&
      ids.every((id) => PLAYER_ID_RE.test(id)) &&
      Number.isInteger(minMinutes) &&
      minMinutes >= 0 &&
      minMinutes <= 3000
    ) {
      const [meta, ...shards] = await Promise.all([
        fetchEdgeJson(env, url, '/edge-data/league/era-players-meta.json'),
        ...ids.map((id) =>
          fetchEdgeJson(
            env,
            url,
            `/edge-data/league/era-players-shards/${Number(id) % 100}.json`,
          ),
        ),
      ]);
      if (meta) {
        const entries = [];
        const missing = [];
        ids.forEach((id, i) => {
          const hit = shards[i]?.[id];
          if (hit) entries.push(hit);
          else missing.push(id);
        });
        const body = computeEraPlayers(
          meta,
          entries,
          missing,
          minMinutes,
          new Date(SNAPSHOT_AT).toISOString(),
        );
        return { bytes: enc(body), immutable: false, at: SNAPSHOT_AT };
      }
    }
  }
  if (
    path === 'league/movement' &&
    onlyParams(params, new Set(['season', 'scope', 'metric', 'mode']))
  ) {
    const season = params.get('season') || LATEST_SEASON;
    const scope = params.get('scope') || 'regular-season';
    const metric = params.get('metric') || 'points';
    const mode = params.get('mode') || 'per-game';
    if (!SEASON_RE.test(season)) return null;
    const bytes = await fetchEdgeAsset(
      env,
      url,
      `/edge-data/league/movement/${season}__${scope}__${metric}__${mode}.json`,
    );
    return bytes ? { bytes, immutable: season < LATEST_SEASON, at: SNAPSHOT_AT } : null;
  }
  if (
    path === 'league/distribution' &&
    onlyParams(params, new Set(['season', 'scope', 'metric', 'player']))
  ) {
    const season = params.get('season') || LATEST_SEASON;
    const scope = params.get('scope') || 'regular-season';
    const metric = params.get('metric') || 'points';
    const player = params.get('player');
    if (!SEASON_RE.test(season) || (player && !PLAYER_ID_RE.test(player))) return null;
    const basePath = `/edge-data/league/distribution/${season}__${scope}__${metric}.json`;
    const immutable = season < LATEST_SEASON;
    if (!player) {
      const bytes = await fetchEdgeAsset(env, url, basePath);
      return bytes ? { bytes, immutable, at: SNAPSHOT_AT } : null;
    }
    const [base, dp] = await Promise.all([
      fetchEdgeJson(env, url, basePath),
      fetchEdgeJson(
        env,
        url,
        `/edge-data/league/dist-players/${season}__${scope}.json`,
      ),
    ]);
    if (base && dp) {
      const cats = dp.cats || [];
      const catIdx = cats.findIndex((c) => c[0] === metric);
      const entry = dp.players?.[player];
      const mine = catIdx >= 0 ? entry?.p?.[catIdx] : null;
      const heldReason = entry?.h?.[metric];
      const marker = {
        playerId: player,
        name: entry?.n ?? `Player ${player}`,
        value: mine ? mine[0] : null,
        percentile: mine ? mine[1] : null,
        rank: mine ? mine[2] : null,
        reason: mine
          ? null
          : heldReason
            ? heldReason
            : entry
              ? 'Outside the qualified cohort (games or attempts below the minimum, or inputs missing).'
              : `No ${scope} games in ${season}.`,
      };
      const profile = cats.map(([m, lbl, n], idx) => {
        const row = entry?.p?.[idx];
        return {
          metric: m,
          label: lbl,
          value: row ? row[0] : null,
          percentile: row ? row[1] : null,
          n,
        };
      });
      return {
        bytes: enc({ ...base, marker, profile }),
        immutable,
        at: SNAPSHOT_AT,
      };
    }
  }
  if (
    path === 'league/lineups' &&
    onlyParams(params, new Set(['season', 'team', 'scope', 'minMinutes', 'basis']))
  ) {
    const season = params.get('season') || LATEST_SEASON;
    const scope = params.get('scope') || 'regular-season';
    const basis = params.get('basis');
    const team = params.get('team');
    const rawMin = params.get('minMinutes') ?? '0';
    const minVal = /^\d{1,4}(?:\.\d{1,2})?$/.test(rawMin) ? Number(rawMin) : NaN;
    if (
      SEASON_RE.test(season) &&
      (scope === 'regular-season' || scope === 'playoffs') &&
      (!basis || basis === 'rebuilt') &&
      team &&
      TEAM_ID_RE.test(team) &&
      Number.isFinite(minVal) &&
      minVal >= 0 &&
      minVal <= 5000
    ) {
      const safe = team.replace(':', '_');
      const data = await fetchEdgeJson(
        env,
        url,
        `/edge-data/league/lineups/${season}__${safe}${scope === 'playoffs' ? '__playoffs' : ''}.json`,
      );
      if (data) {
        const filtered =
          minVal === 0
            ? data
            : {
                ...data,
                minMinutes: minVal,
                lineups: (data.lineups || []).filter(
                  (l) => (l.ratings?.minutes ?? 0) >= minVal,
                ),
              };
        return {
          bytes: enc(filtered),
          immutable: season < LATEST_SEASON,
          at: SNAPSHOT_AT,
        };
      }
    }
  }

  // 8. ALL Team Hubs & Team-Season Intelligence across all 44 seasons (1983-84 .. 2026-27)!
  const leagueTeamMatch = /^league\/teams\/(nba(?::|%3A)\d{10})$/.exec(path);
  if (leagueTeamMatch && onlyParams(params, new Set(['season']))) {
    const safe = decodeURIComponent(leagueTeamMatch[1]).replace(':', '_');
    const season = params.get('season');
    if (season && !SEASON_RE.test(season)) return null;
    const rel = season
      ? `/edge-data/league/teams/${safe}__${season}.json`
      : `/edge-data/league/teams/${safe}.json`;
    const bytes = await fetchEdgeAsset(env, url, rel);
    return bytes
      ? { bytes, immutable: Boolean(season && season < LATEST_SEASON), at: SNAPSHOT_AT }
      : null;
  }
  if (
    path === 'league/team-season' &&
    onlyParams(params, new Set(['team', 'season'])) &&
    params.has('team')
  ) {
    const team = params.get('team');
    const season = params.get('season');
    if (!TEAM_ID_RE.test(team) || (season && !SEASON_RE.test(season))) return null;
    const safe = team.replace(':', '_');
    const rel = season
      ? `/edge-data/league/team-season/${safe}__${season}.json`
      : `/edge-data/league/team-season/${safe}.json`;
    const bytes = await fetchEdgeAsset(env, url, rel);
    return bytes
      ? { bytes, immutable: Boolean(season && season < LATEST_SEASON), at: SNAPSHOT_AT }
      : null;
  }

  // 9. Game details, including links from the live scoreboard and future schedule.
  const gameDetailMatch = /^league\/games\/(nba(?::|%3A)\d{10})$/.exec(path);
  if (gameDetailMatch && !url.search) {
    const id = decodeURIComponent(gameDetailMatch[1]);
    const bare = id.slice(4);
    const safe = id.replace(':', '_');
    const season = seasonOfGameId(bare);
    if (season === LATEST_SEASON || id === CLINCHER_ID || bare[2] === '5') {
      const direct = await fetchEdgeAsset(
        env,
        url,
        `/edge-data/league/games/${safe}.json`,
      );
      if (direct)
        return { bytes: direct, immutable: season < LATEST_SEASON, at: SNAPSHOT_AT };
    }
    if (season === LATEST_SEASON) {
      const board = env.PUBLIC && (await get(env, 'league/games', ctx, url));
      let day = board && JSON.parse(new TextDecoder().decode(board.bytes));
      let game = day?.games?.find((g) => g.id === id);
      const live = Boolean(game);
      if (!game) {
        const dates = await fetchEdgeJson(
          env,
          url,
          '/edge-data/league/scheduled-dates.json',
        );
        const date = dates?.[id];
        if (date) {
          const month = await fetchEdgeJson(
            env,
            url,
            '/score-days/' + date.slice(0, 7) + '.json',
          );
          day = month?.[date];
          game = day?.games?.find((g) => g.id === id);
        }
      }
      if (game && day.provenance) {
        const notes = ['scheduled', 'postponed'].includes(game.status)
          ? []
          : ['Showing the saved scoreboard. The full box score is pending.'];
        return {
          bytes: enc({
            game,
            box: null,
            highs: [],
            lineScore: null,
            venue: null,
            notes,
            provenance: day.provenance,
          }),
          immutable: false,
          at: live ? board.at : SNAPSHOT_AT,
        };
      }
    }
    if (bare[2] === '4') {
      const half = Number(bare.slice(5)) < 250 ? 0 : 1;
      const poMap = await fetchEdgeJson(
        env,
        url,
        `/edge-data/league/playoff-games/${season}__${half}.json`,
      );
      if (poMap?.[id]) {
        return {
          bytes: enc(poMap[id]),
          immutable: season < LATEST_SEASON,
          at: SNAPSHOT_AT,
        };
      }
    }
    if (bare[2] === '2') {
      const bucket = Math.floor(Number(bare.slice(5)) / 50);
      const regMap = await fetchEdgeJson(
        env,
        url,
        `/edge-data/league/reg-games/${season}__${bucket}.json`,
      );
      if (regMap?.[id]) {
        return {
          bytes: enc(regMap[id]),
          immutable: season < LATEST_SEASON,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  const pbpMatch = /^league\/games\/(nba(?::|%3A)\d{10})\/play-by-play$/.exec(path);
  if (pbpMatch && !url.search) {
    const safe = decodeURIComponent(pbpMatch[1]).replace(':', '_');
    const id = safe.slice(4);
    if (seasonOfGameId(id) < LATEST_SEASON) {
      const entry = await gameEvents(id, (file) => fetchEdgeJson(env, url, file));
      if (entry?.plays) {
        const compressed = Uint8Array.from(atob(entry.plays), (c) => c.charCodeAt(0));
        const stream = new Response(compressed).body.pipeThrough(
          new DecompressionStream('gzip'),
        );
        const bytes = await new Response(stream).arrayBuffer().catch(() => null);
        if (bytes) return { bytes, immutable: true, at: SNAPSHOT_AT };
      }
    }
    const bytes = await fetchEdgeAsset(
      env,
      url,
      `/edge-data/league/play-by-play/${safe}.json`,
    );
    if (bytes) return { bytes, immutable: false, at: SNAPSHOT_AT };
  }

  // 10. Instant edge player search (/api/league/player-search & /api/players?search=).
  if (
    path === 'league/player-search' &&
    onlyParams(params, new Set(['q'])) &&
    params.has('q')
  ) {
    const q = (params.get('q') ?? '').trim();
    if (q.length >= 2 && q.length <= 80) {
      const idx = await fetchEdgeJson(env, url, '/edge-data/league/player-index.json');
      if (Array.isArray(idx)) {
        const words = fold(q).split(/\s+/).filter(Boolean);
        const results = idx
          .filter((p) => {
            const k = fold(p.n);
            return words.every((w) => k.includes(w));
          })
          .slice(0, 12)
          .map((p) => ({
            playerId: p.id,
            name: p.n,
            firstSeason: p.f,
            lastSeason: p.l,
          }));
        return { bytes: enc({ results }), immutable: false, at: SNAPSHOT_AT };
      }
    }
  }
  if (
    path === 'players' &&
    onlyParams(params, new Set(['search'])) &&
    params.has('search')
  ) {
    const q = (params.get('search') ?? '').trim();
    if (q.length >= 2 && q.length <= 80) {
      const idx = await fetchEdgeJson(env, url, '/edge-data/players/search-index.json');
      if (Array.isArray(idx)) {
        const fq = fold(q);
        const words = fq.split(/\s+/).filter(Boolean);
        const matches = [];
        for (const p of idx) {
          const fn = fold(p.fullName);
          if (!words.every((w) => fn.includes(w))) continue;
          const score =
            (fn === fq ? 4 : fn.startsWith(fq) ? 3 : fn.includes(' ' + fq) ? 2 : 1) *
              10 +
            (p.active ? 5 : 0);
          matches.push({ p, score });
        }
        matches.sort((a, b) => b.score - a.score || (b.p.pts || 0) - (a.p.pts || 0));
        const players = matches.slice(0, 8).map(({ p }) => ({
          id: p.id,
          fullName: p.fullName,
          ...(p.team ? { team: p.team } : {}),
          ...(p.position ? { position: p.position } : {}),
        }));
        return { bytes: enc({ players }), immutable: false, at: SNAPSHOT_AT };
      }
    }
  }

  // 11. ALL 3,662 Players: archive rooms, profiles, seasons, trends, stats, game logs, career, totals, insights, game-research!
  const leaguePlayerMatch = /^league\/players\/([1-9]\d{0,11})$/.exec(path);
  if (leaguePlayerMatch && !url.search) {
    const pid = leaguePlayerMatch[1];
    const shard = await fetchEdgeJson(
      env,
      url,
      `/edge-data/league/players-shards/${Number(pid) % 300}.json`,
    );
    if (shard?.[pid])
      return { bytes: enc(shard[pid]), immutable: false, at: SNAPSHOT_AT };
  }
  const playerProfileMatch = /^players\/([1-9]\d{0,11})$/.exec(path);
  if (playerProfileMatch && !url.search) {
    const pid = playerProfileMatch[1];
    const shard = await fetchEdgeJson(
      env,
      url,
      `/edge-data/players/profile-shards/${Number(pid) % 200}.json`,
    );
    if (shard?.[pid]) {
      return { bytes: enc({ player: shard[pid] }), immutable: false, at: SNAPSHOT_AT };
    }
  }
  const playerSeasonsMatch = /^players\/([1-9]\d{0,11})\/seasons$/.exec(path);
  if (playerSeasonsMatch && !url.search) {
    const pid = playerSeasonsMatch[1];
    const shard = await fetchEdgeJson(
      env,
      url,
      `/edge-data/players/trends-shards/${Number(pid) % 200}.json`,
    );
    if (shard?.[pid]) {
      return {
        bytes: enc({ seasons: shard[pid].seasons }),
        immutable: false,
        at: SNAPSHOT_AT,
      };
    }
  }
  const playerTrendsMatch = /^players\/([1-9]\d{0,11})\/season-trends$/.exec(path);
  if (playerTrendsMatch && !url.search) {
    const pid = playerTrendsMatch[1];
    const shard = await fetchEdgeJson(
      env,
      url,
      `/edge-data/players/trends-shards/${Number(pid) % 200}.json`,
    );
    if (shard?.[pid]) {
      return {
        bytes: enc({ seasons: shard[pid].trends }),
        immutable: false,
        at: SNAPSHOT_AT,
      };
    }
  }
  const playerSeasonStatsMatch =
    /^players\/([1-9]\d{0,11})\/seasons\/(\d{4}-\d{2})\/stats$/.exec(path);
  if (playerSeasonStatsMatch && !url.search) {
    const pid = playerSeasonStatsMatch[1];
    const season = playerSeasonStatsMatch[2];
    const shard = await fetchEdgeJson(
      env,
      url,
      `/edge-data/players/trends-shards/${Number(pid) % 200}.json`,
    );
    const stats = shard?.[pid]?.trends?.find((s) => s.season === season);
    if (stats) {
      return {
        bytes: enc({ stats }),
        immutable: season < LATEST_SEASON,
        at: SNAPSHOT_AT,
      };
    }
  }
  const playerGamesMatch =
    /^players\/([1-9]\d{0,11})\/seasons\/(\d{4}-\d{2})\/games$/.exec(path);
  if (playerGamesMatch && !url.search) {
    const pid = playerGamesMatch[1];
    const season = playerGamesMatch[2];
    const shard = await fetchEdgeJson(
      env,
      url,
      `/edge-data/players/gamelogs/${season}/${Number(pid) % 25}.json`,
    );
    if (shard && Object.prototype.hasOwnProperty.call(shard, pid)) {
      return {
        bytes: enc({ season, games: shard[pid] }),
        immutable: season < LATEST_SEASON,
        at: SNAPSHOT_AT,
      };
    }
    const cShard = await fetchEdgeJson(
      env,
      url,
      `/edge-data/players/gamelogs-compact/${season}/${Number(pid) % 20}.json`,
    );
    if (cShard && Object.prototype.hasOwnProperty.call(cShard, pid)) {
      const games = (cShard[pid] || []).map((r) => ({
        id: r[0],
        date: r[1],
        team: { abbreviation: r[2] },
        opponent: { abbreviation: r[3] },
        location: r[4] ? 'home' : 'away',
        result: r[5] ? 'W' : 'L',
        minutes: r[6],
        points: r[7],
        rebounds: r[8],
        assists: r[9],
      }));
      return {
        bytes: enc({ season, games }),
        immutable: true,
        at: SNAPSHOT_AT,
      };
    }
  }
  const playerCareerMatch = /^players\/([1-9]\d{0,11})\/career$/.exec(path);
  if (
    playerCareerMatch &&
    onlyParams(params, new Set(['metric', 'minGames', 'scope']))
  ) {
    const pid = playerCareerMatch[1];
    const metric = params.get('metric') || 'pointsPerGame';
    const scope = params.get('scope') || 'regular-season';
    const minGames = params.has('minGames') ? Number(params.get('minGames')) : 20;
    if (
      CAREER_METRICS.has(metric) &&
      (scope === 'regular-season' || scope === 'playoffs') &&
      Number.isInteger(minGames) &&
      minGames >= 1 &&
      minGames <= 82
    ) {
      const b = Number(pid) % 200;
      const [pShard, cShard] = await Promise.all([
        fetchEdgeJson(env, url, `/edge-data/players/profile-shards/${b}.json`),
        fetchEdgeJson(env, url, `/edge-data/players/career-shards/${b}.json`),
      ]);
      if (pShard?.[pid] && cShard?.[pid]) {
        const recs = scope === 'playoffs' ? cShard[pid].po : cShard[pid].reg;
        const st = scope === 'playoffs' ? cShard[pid].poStints : cShard[pid].regStints;
        const resp = buildCareerResponse(
          pShard[pid],
          recs,
          st,
          metric,
          minGames,
          scope,
        );
        return { bytes: enc(resp), immutable: false, at: SNAPSHOT_AT };
      }
    }
  }
  if (
    path === 'analytics/careers' &&
    onlyParams(params, new Set(['players', 'metric', 'minGames', 'scope'])) &&
    params.has('players')
  ) {
    const ids = params.get('players').split(',').filter(Boolean);
    const metric = params.get('metric') || 'pointsPerGame';
    const scope = params.get('scope') || 'regular-season';
    const minGames = params.has('minGames') ? Number(params.get('minGames')) : 20;
    if (
      ids.length >= 2 &&
      ids.length <= 4 &&
      new Set(ids).size === ids.length &&
      ids.every((id) => PLAYER_ID_RE.test(id)) &&
      CAREER_METRICS.has(metric) &&
      (scope === 'regular-season' || scope === 'playoffs') &&
      Number.isInteger(minGames) &&
      minGames >= 1 &&
      minGames <= 82
    ) {
      const rows = await Promise.all(
        ids.map(async (pid) => {
          const b = Number(pid) % 200;
          const [pShard, cShard] = await Promise.all([
            fetchEdgeJson(env, url, `/edge-data/players/profile-shards/${b}.json`),
            fetchEdgeJson(env, url, `/edge-data/players/career-shards/${b}.json`),
          ]);
          if (!pShard?.[pid] || !cShard?.[pid]) {
            return { playerId: pid, data: null, status: 'player-unavailable' };
          }
          const recs = scope === 'playoffs' ? cShard[pid].po : cShard[pid].reg;
          const st =
            scope === 'playoffs' ? cShard[pid].poStints : cShard[pid].regStints;
          const data = buildCareerResponse(
            pShard[pid],
            recs,
            st,
            metric,
            minGames,
            scope,
          );
          return { playerId: pid, data, status: data.status };
        }),
      );
      return { bytes: enc({ rows }), immutable: false, at: SNAPSHOT_AT };
    }
  }
  if (
    path === 'analytics/compare' &&
    onlyParams(params, new Set(['players', 'seasons'])) &&
    params.has('players') &&
    params.has('seasons')
  ) {
    const ids = params.get('players').split(',').filter(Boolean);
    const seasons = params.get('seasons').split(',').filter(Boolean);
    if (
      ids.length >= 2 &&
      ids.length <= 4 &&
      ids.length === seasons.length &&
      new Set(ids).size === ids.length &&
      ids.every((id) => PLAYER_ID_RE.test(id)) &&
      seasons.every((s) => SEASON_RE.test(s))
    ) {
      const rows = await Promise.all(
        ids.map(async (pid, i) => {
          const season = seasons[i];
          const b = Number(pid) % 200;
          const [pShard, tShard] = await Promise.all([
            fetchEdgeJson(env, url, `/edge-data/players/profile-shards/${b}.json`),
            fetchEdgeJson(env, url, `/edge-data/players/trends-shards/${b}.json`),
          ]);
          const player = pShard?.[pid] ?? null;
          const stats =
            player && tShard?.[pid]?.trends
              ? (tShard[pid].trends.find((r) => r.season === season) ?? null)
              : null;
          return {
            playerId: pid,
            season,
            player,
            stats,
            status: !player
              ? 'player-not-found'
              : stats
                ? 'available'
                : 'season-unavailable',
          };
        }),
      );
      const iso = new Date(SNAPSHOT_AT).toISOString();
      return {
        bytes: enc({
          rows,
          provenance: {
            source: 'nba-stats',
            servedAt: iso,
            retrievedAt: iso,
            asOf: null,
            isLive: false,
            scope: 'regular-season',
            coverage:
              'Selected player-season summaries. Raw per-game values and sourced shooting ratios; no era adjustment.',
            warnings: [],
          },
        }),
        immutable: seasons.every((s) => s < LATEST_SEASON),
        at: SNAPSHOT_AT,
      };
    }
  }
  if (
    path === 'analytics/cohort' &&
    onlyParams(
      params,
      new Set(['players', 'seasons', 'x', 'y', 'weightX', 'weightY', 'minGames']),
    ) &&
    params.has('players') &&
    params.has('seasons')
  ) {
    const ids = params.get('players').split(',').filter(Boolean);
    const seasons = params.get('seasons').split(',').filter(Boolean);
    const x = params.get('x') || 'pointsPerGame';
    const y = params.get('y') || 'reboundsPerGame';
    const weightX = params.has('weightX') ? Number(params.get('weightX')) : 1;
    const weightY = params.has('weightY') ? Number(params.get('weightY')) : 1;
    const minGames = params.has('minGames') ? Number(params.get('minGames')) : 10;
    if (
      ids.length >= 2 &&
      ids.length <= 4 &&
      ids.length === seasons.length &&
      new Set(ids).size === ids.length &&
      ids.every((id) => PLAYER_ID_RE.test(id)) &&
      seasons.every((s) => SEASON_RE.test(s)) &&
      ANALYTICS_METRICS.has(x) &&
      ANALYTICS_METRICS.has(y) &&
      Number.isFinite(weightX) &&
      weightX >= -5 &&
      weightX <= 5 &&
      Number.isFinite(weightY) &&
      weightY >= -5 &&
      weightY <= 5 &&
      Number.isInteger(minGames) &&
      minGames >= 0 &&
      minGames <= 82
    ) {
      const totalsMap = new Map();
      const rows = await Promise.all(
        ids.map(async (pid, i) => {
          const season = seasons[i];
          const b = Number(pid) % 200;
          const [pShard, tShard, cShard] = await Promise.all([
            fetchEdgeJson(env, url, `/edge-data/players/profile-shards/${b}.json`),
            fetchEdgeJson(env, url, `/edge-data/players/trends-shards/${b}.json`),
            fetchEdgeJson(env, url, `/edge-data/players/career-shards/${b}.json`),
          ]);
          const player = pShard?.[pid] ?? null;
          const stats =
            player && tShard?.[pid]?.trends
              ? (tShard[pid].trends.find((r) => r.season === season) ?? null)
              : null;
          const rawTot = cShard?.[pid]?.reg?.find((r) => r.season === season) ?? null;
          if (rawTot) totalsMap.set(`${pid}:${season}`, rawTot);
          return {
            playerId: pid,
            season,
            player,
            stats,
            status: !player
              ? 'player-not-found'
              : stats
                ? 'available'
                : 'season-unavailable',
          };
        }),
      );
      const body = computeCohortResponse(
        rows,
        totalsMap,
        { x, y, weightX, weightY, minGames },
        efficiencyMetrics,
        new Date(SNAPSHOT_AT).toISOString(),
      );
      return {
        bytes: enc(body),
        immutable: seasons.every((s) => s < LATEST_SEASON),
        at: SNAPSHOT_AT,
      };
    }
  }
  const playerScopesMatch = /^players\/([1-9]\d{0,11})\/season-scopes$/.exec(path);
  if (
    playerScopesMatch &&
    onlyParams(params, new Set(['season'])) &&
    params.has('season')
  ) {
    const pid = playerScopesMatch[1];
    const season = params.get('season');
    if (SEASON_RE.test(season)) {
      const b = Number(pid) % 200;
      const [pShard, cShard] = await Promise.all([
        fetchEdgeJson(env, url, `/edge-data/players/profile-shards/${b}.json`),
        fetchEdgeJson(env, url, `/edge-data/players/career-shards/${b}.json`),
      ]);
      if (pShard?.[pid] && cShard?.[pid]) {
        const iso = new Date(SNAPSHOT_AT).toISOString();
        const rows = ['regular-season', 'playoffs'].map((scope) => {
          const list = scope === 'playoffs' ? cShard[pid].po : cShard[pid].reg;
          const totals = (list || []).find((r) => r.season === season) ?? null;
          return {
            scope,
            status: totals ? 'available' : 'season-unavailable',
            totals,
            metrics: totals ? efficiencyMetrics(totals) : null,
            provenance: {
              source: 'nba-stats',
              servedAt: iso,
              retrievedAt: iso,
              asOf: null,
              isLive: false,
              scope,
              coverage: `Raw ${scope} totals for one selected season.`,
              warnings: [
                'Equal season, separately labelled scopes. No playoffs is unavailable, not zero.',
                'TS% is an estimate with 0.44 × FTA; zero/unknown denominators unavailable.',
              ],
            },
          };
        });
        return {
          bytes: enc({ player: pShard[pid], season, rows }),
          immutable: season < LATEST_SEASON,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  const playerTotalsMatch = /^players\/([1-9]\d{0,11})\/totals$/.exec(path);
  if (
    playerTotalsMatch &&
    onlyParams(params, new Set(['season'])) &&
    params.has('season')
  ) {
    const pid = playerTotalsMatch[1];
    const season = params.get('season');
    if (SEASON_RE.test(season)) {
      const cShard = await fetchEdgeJson(
        env,
        url,
        `/edge-data/players/career-shards/${Number(pid) % 200}.json`,
      );
      const totals = cShard?.[pid]?.reg?.find((r) => r.season === season) ?? null;
      if (cShard?.[pid]) {
        const iso = new Date(SNAPSHOT_AT).toISOString();
        return {
          bytes: enc({
            status: totals ? 'available' : 'season-unavailable',
            totals,
            metrics: totals ? efficiencyMetrics(totals) : null,
            provenance: {
              source: 'nba-stats',
              servedAt: iso,
              retrievedAt: iso,
              asOf: null,
              isLive: false,
              scope: 'regular-season',
              coverage:
                'Sourced raw regular-season totals; derived shooting metrics use aggregated attempts.',
              warnings: [
                'TS% is an estimate with the conventional 0.44 free-throw multiplier. Zero/unknown denominators yield unavailable.',
                ...(totals && totals.gamesPlayed < 10
                  ? ['Small sample: fewer than ten recorded games.']
                  : []),
              ],
            },
          }),
          immutable: season < LATEST_SEASON,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  const playerInsightsMatch = /^players\/([1-9]\d{0,11})\/insights$/.exec(path);
  if (
    playerInsightsMatch &&
    onlyParams(params, new Set(['season', 'window'])) &&
    (!params.has('window') || params.get('window') === '10')
  ) {
    const pid = playerInsightsMatch[1];
    const shard = await fetchEdgeJson(
      env,
      url,
      `/edge-data/players/insights-shards/${Number(pid) % 30}.json`,
    );
    const hit = shard?.[pid];
    if (hit && (!params.has('season') || hit.season === params.get('season'))) {
      return { bytes: enc(hit), immutable: false, at: SNAPSHOT_AT };
    }
  }
  const playerGameResMatch = /^players\/([1-9]\d{0,11})\/game-research$/.exec(path);
  if (
    playerGameResMatch &&
    onlyParams(params, new Set(['season', 'scope', 'window', 'minSample'])) &&
    (!params.has('scope') || params.get('scope') === 'regular-season') &&
    (!params.has('window') || params.get('window') === '10') &&
    (!params.has('minSample') || params.get('minSample') === '5')
  ) {
    const pid = playerGameResMatch[1];
    const shard = await fetchEdgeJson(
      env,
      url,
      `/edge-data/players/game-research-shards/${Number(pid) % 100}.json`,
    );
    const hit = shard?.[pid + ':' + params.get('season')] ?? shard?.[pid];
    if (hit && (!params.has('season') || hit.season === params.get('season'))) {
      return { bytes: enc(hit), immutable: false, at: SNAPSHOT_AT };
    }
  }

  // 12. Game Shooting & Shot Explorer (/api/shots/* across ALL 31 seasons 1996-97 .. 2026-27!).
  if (
    path === 'shots/directory' &&
    onlyParams(params, new Set(['season', 'scope', 'team', 'player']))
  ) {
    const season = params.get('season') || '2017-18';
    const scope = params.get('scope') || 'playoffs';
    const team = params.get('team');
    const player = params.get('player');
    if (
      SEASON_RE.test(season) &&
      (scope === 'regular-season' || scope === 'playoffs' || scope === 'play-in') &&
      (!team || TEAM_ID_RE.test(team)) &&
      (!player || PLAYER_ID_RE.test(player))
    ) {
      const dirRaw = await fetchEdgeJson(
        env,
        url,
        `/edge-data/shots/dir/${season}__${scope}.json`,
      );
      if (dirRaw) {
        const { allGames, ...baseDir } = dirRaw;
        const immutable = season < LATEST_SEASON;
        if (!team && !player) {
          return { bytes: enc(baseDir), immutable, at: SNAPSHOT_AT };
        }
        if (team && !player) {
          const games = (allGames || [])
            .filter((g) => g[4] === team || g[5] === team)
            .map((g) => ({
              id: g[0],
              date: g[1],
              home: g[2],
              away: g[3],
              attempts: g[6],
            }));
          return {
            bytes: enc({ ...baseDir, gamesListed: true, games }),
            immutable,
            at: SNAPSHOT_AT,
          };
        }
        const pdir = await fetchEdgeJson(
          env,
          url,
          `/edge-data/shots/pdir/${season}__${scope}.json`,
        );
        if (pdir) {
          const list = allGames || [];
          const games = (pdir[player] || [])
            .map(([idx, cnt]) => {
              const g = list[idx];
              if (!g) return null;
              if (team && g[4] !== team && g[5] !== team) return null;
              return { id: g[0], date: g[1], home: g[2], away: g[3], attempts: cnt };
            })
            .filter(Boolean);
          return {
            bytes: enc({ ...baseDir, gamesListed: true, games }),
            immutable,
            at: SNAPSHOT_AT,
          };
        }
      }
    }
  }
  const shotPlayerSeasonsMatch = /^shots\/players\/([1-9]\d{0,11})$/.exec(path);
  if (shotPlayerSeasonsMatch && !url.search) {
    const pid = shotPlayerSeasonsMatch[1];
    const shard = await fetchEdgeJson(
      env,
      url,
      `/edge-data/shots/player-seasons/${Number(pid) % 20}.json`,
    );
    if (shard) {
      return {
        bytes: enc({ playerId: pid, seasons: shard[pid] ?? [] }),
        immutable: false,
        at: SNAPSHOT_AT,
      };
    }
  }
  if (
    path === 'shots/box' &&
    onlyParams(params, new Set(['game', 'minAttempts'])) &&
    params.has('game')
  ) {
    const gameId = params.get('game');
    const rawMin = params.get('minAttempts') ?? '1';
    const minAtt = /^\d{1,3}$/.test(rawMin) ? Number(rawMin) : NaN;
    if (
      /^nba:\d{10}$/.test(gameId) &&
      Number.isInteger(minAtt) &&
      minAtt >= 1 &&
      minAtt <= 50
    ) {
      const bare = gameId.slice(4);
      const scopeDigit = bare[2];
      const season = seasonOfGameId(bare);
      const shardKey =
        scopeDigit === '2'
          ? `${season}__2__${Math.floor(Number(bare.slice(5)) / 25)}`
          : `${season}__${scopeDigit}`;
      const shard = await fetchEdgeJson(
        env,
        url,
        `/edge-data/shots/box/${shardKey}.json`,
      );
      const rawBox = shard?.games?.[gameId];
      if (rawBox) {
        const immutable = season < LATEST_SEASON;
        const { _cov, _w0, ...rest } = rawBox;
        const adj = (row) =>
          minAtt === 1
            ? row
            : {
                ...row,
                fgPercentage: row.attempts >= minAtt ? row.fgPercentage : null,
                threePercentage:
                  row.threeAttempts >= minAtt ? row.threePercentage : null,
                efgPercentage: row.attempts >= minAtt ? row.efgPercentage : null,
              };
        const fullBox = {
          ...rest,
          minAttempts: minAtt,
          players: rest.players.map(adj),
          teams: rest.teams.map(adj),
          source: shard.source,
          provenance: {
            ...shard.baseProv,
            coverage: _cov,
            warnings: [
              _w0,
              `Percentages need at least ${minAtt} attempt${minAtt === 1 ? '' : 's'}.`,
            ],
          },
        };
        return { bytes: enc(fullBox), immutable, at: SNAPSHOT_AT };
      }
    }
  }
  if (path === 'shots') {
    if (url.search === '?players=201939&season=2015-16&scope=regular-season') {
      const bytes = await fetchEdgeAsset(
        env,
        url,
        '/edge-data/shots/curry-2015-16.json',
      );
      if (bytes) return { bytes, immutable: true, at: SNAPSHOT_AT };
    }
    if (
      (params.has('players') && !params.has('game')) ||
      (params.has('game') &&
        seasonOfGameId(params.get('game').slice(4)) < LATEST_SEASON)
    ) {
      const result = await playerShots(params, (file) =>
        fetchEdgeJson(env, url, file),
      ).catch(() => null);
      if (result) {
        return {
          bytes: enc(result),
          immutable: result.groups.every((g) => g.season < LATEST_SEASON),
          at: SNAPSHOT_AT,
        };
      }
    }
    if (
      params.has('game') &&
      onlyParams(
        params,
        new Set([
          'season',
          'scope',
          'game',
          'team',
          'players',
          'period',
          'result',
          'type',
          'zone',
          'minAttempts',
          'page',
          'pageSize',
        ]),
      )
    ) {
      const gameId = params.get('game');
      if (/^nba:\d{10}$/.test(gameId)) {
        const bare = gameId.slice(4);
        const scopeDigit = bare[2];
        const season = params.get('season') || seasonOfGameId(bare);
        const bucket =
          scopeDigit === '2'
            ? Math.floor(Number(bare.slice(5)) / 5)
            : Math.floor(Number(bare.slice(5)) / 10);
        const shard = await fetchEdgeJson(
          env,
          url,
          `/edge-data/shots/game-shards/${season}__${scopeDigit}__${bucket}.json`,
        );
        if (shard?.games?.[gameId]) {
          const body = computeGameShots(
            shard.meta,
            shard.games[gameId],
            gameId,
            params,
            new Date(SNAPSHOT_AT).toISOString(),
          );
          if (body) {
            return {
              bytes: enc(body),
              immutable: season < LATEST_SEASON,
              at: SNAPSHOT_AT,
            };
          }
        }
      }
    }
    if (
      onlyParams(
        params,
        new Set(['season', 'scope', 'page', 'pageSize', 'minAttempts']),
      )
    ) {
      const season = params.get('season') || '2017-18';
      const scope = params.get('scope') || 'playoffs';
      const page = params.get('page') || '1';
      const minA = params.get('minAttempts') || '10';
      if (
        SEASON_RE.test(season) &&
        page === '1' &&
        minA === '10' &&
        (!params.has('pageSize') || params.get('pageSize') === '100')
      ) {
        const bytes = await fetchEdgeAsset(
          env,
          url,
          `/edge-data/shots/cohort/${season}__${scope}.json`,
        );
        if (bytes) {
          return { bytes, immutable: season < LATEST_SEASON, at: SNAPSHOT_AT };
        }
      }
    }
    if (
      onlyParams(
        params,
        new Set(['players', 'season', 'scope', 'minAttempts', 'page', 'pageSize']),
      ) &&
      params.get('season') === LATEST_SEASON &&
      params.get('scope') === 'regular-season' &&
      (!params.has('minAttempts') || params.get('minAttempts') === '10') &&
      (!params.has('pageSize') || params.get('pageSize') === '100') &&
      (!params.has('page') || params.get('page') === '1') &&
      PLAYER_ID_RE.test(params.get('players') ?? '')
    ) {
      const bytes = await fetchEdgeAsset(
        env,
        url,
        `/edge-data/shots/player/${LATEST_SEASON}__${params.get('players')}.json`,
      );
      if (bytes) return { bytes, immutable: false, at: SNAPSHOT_AT };
    }
  }

  // 13. History seasons, verified 2023-24 awards & 2023 draft (dynamic filtering + pagination!).
  const histMatch = /^history\/seasons(?:\/(\d{4}-\d{2}))?$/.exec(path);
  if (histMatch && onlyParams(params, new Set(['from', 'to', 'champion']))) {
    const baseHist = await fetchEdgeJson(env, url, '/edge-data/history/seasons.json');
    if (baseHist && Array.isArray(baseHist.seasons)) {
      const requested = histMatch[1];
      const from = params.has('from') ? Number(params.get('from')) : undefined;
      const to = params.has('to') ? Number(params.get('to')) : undefined;
      const champion = params.get('champion') || undefined;
      if (!requested && from === undefined && to === undefined && !champion) {
        return { bytes: enc(baseHist), immutable: true, at: SNAPSHOT_AT };
      }
      const all = baseHist.seasons;
      const wanted = new Set(
        all.flatMap((s) =>
          (s.winners || []).flatMap((w) =>
            w.id === champion && w.label ? [w.label] : [],
          ),
        ),
      );
      const candidates = all.filter(
        (s) =>
          (from === undefined || Number(s.season.slice(0, 4)) >= from) &&
          (to === undefined || Number(s.season.slice(0, 4)) <= to) &&
          (!champion ||
            (s.winners || []).some((w) => w.id === champion) ||
            (s.archiveChampion !== undefined && wanted.has(s.archiveChampion.name))),
      );
      const seasons = candidates.filter((s) => !requested || s.season === requested);
      if (!requested || seasons.length) {
        const index = requested
          ? candidates.findIndex((s) => s.season === requested)
          : -1;
        return {
          bytes: enc({
            ...baseHist,
            seasons,
            navigation: {
              previous: index >= 0 ? (candidates[index + 1]?.season ?? null) : null,
              next: index > 0 ? (candidates[index - 1]?.season ?? null) : null,
            },
          }),
          immutable: true,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  if (path === 'history/awards' && onlyParams(params, new Set(['season']))) {
    const season = params.get('season') || '2023-24';
    if (season === '2023-24') {
      const bytes = await fetchEdgeAsset(env, url, '/edge-data/history/awards.json');
      return bytes ? { bytes, immutable: true, at: SNAPSHOT_AT } : null;
    }
  }
  if (
    path === 'history/draft' &&
    onlyParams(
      params,
      new Set([
        'year',
        'round',
        'team',
        'fromPick',
        'toPick',
        'search',
        'page',
        'pageSize',
      ]),
    )
  ) {
    const year = params.get('year') || '2023';
    if (year === '2023') {
      const base = await fetchEdgeJson(env, url, '/edge-data/history/draft-all.json');
      if (base && Array.isArray(base.selections)) {
        const round = params.has('round') ? Number(params.get('round')) : null;
        const team = params.get('team') || null;
        const fromPick = params.has('fromPick') ? Number(params.get('fromPick')) : 1;
        const toPick = params.has('toPick') ? Number(params.get('toPick')) : 60;
        const search = (params.get('search') || '').trim().toLowerCase();
        const page = params.has('page') ? Number(params.get('page')) : 1;
        const pageSize = params.has('pageSize') ? Number(params.get('pageSize')) : 20;
        if (
          (round === null || round === 1 || round === 2) &&
          (!team || TEAM_ID_RE.test(team)) &&
          Number.isInteger(fromPick) &&
          Number.isInteger(toPick) &&
          fromPick >= 1 &&
          toPick <= 60 &&
          fromPick <= toPick &&
          Number.isInteger(page) &&
          page >= 1 &&
          page <= 10 &&
          Number.isInteger(pageSize) &&
          pageSize >= 1 &&
          pageSize <= 30
        ) {
          const rows = base.selections.filter(
            (p) =>
              (round === null || p.round === round) &&
              (!team || p.listedTeam?.id === team) &&
              p.pick >= fromPick &&
              p.pick <= toPick &&
              (!search ||
                `${p.name} ${p.schoolClub ?? ''}`.toLowerCase().includes(search)),
          );
          return {
            bytes: enc({
              ...base,
              selections: rows.slice((page - 1) * pageSize, page * pageSize),
              total: rows.length,
              page,
              pageSize,
            }),
            immutable: true,
            at: SNAPSHOT_AT,
          };
        }
      }
    }
  }

  // 14. Static committed 2023-24 Wikipedia, Recorded Archive, Lineup Study, Coverage & Explore.
  if (path === 'research-lineups/directory' && !url.search) {
    const bytes = await fetchEdgeAsset(
      env,
      url,
      '/edge-data/research-lineups/directory.json',
    );
    return bytes ? { bytes, immutable: true, at: SNAPSHOT_AT } : null;
  }
  if (path === 'research-lineups' && onlyParams(params, new Set(['team']))) {
    const team = params.get('team');
    if (!team) {
      const bytes = await fetchEdgeAsset(
        env,
        url,
        '/edge-data/research-lineups/default.json',
      );
      return bytes ? { bytes, immutable: true, at: SNAPSHOT_AT } : null;
    }
    if (TEAM_ID_RE.test(team)) {
      const bytes = await fetchEdgeAsset(
        env,
        url,
        `/edge-data/research-lineups/team-${team.replace(':', '_')}.json`,
      );
      return bytes ? { bytes, immutable: true, at: SNAPSHOT_AT } : null;
    }
  }
  if (path === 'coverage' && !url.search) {
    const bytes = await fetchEdgeAsset(env, url, '/edge-data/coverage.json');
    return bytes ? { bytes, immutable: false, at: SNAPSHOT_AT } : null;
  }
  if (path === 'data-sources/status' && !url.search) {
    const bytes = await fetchEdgeAsset(env, url, '/edge-data/data-sources/status.json');
    return bytes ? { bytes, immutable: false, at: SNAPSHOT_AT } : null;
  }
  if (
    (path === 'standings' || path === 'leaders') &&
    onlyParams(params, new Set(['season'])) &&
    (!params.has('season') || params.get('season') === '2023-24')
  ) {
    const bytes = await fetchEdgeAsset(
      env,
      url,
      '/edge-data/wiki/standings-2023-24.json',
    );
    return bytes ? { bytes, immutable: true, at: SNAPSHOT_AT } : null;
  }
  if (
    path === 'games' &&
    onlyParams(params, new Set(['season', 'team', 'date'])) &&
    (!params.has('season') || params.get('season') === '2023-24')
  ) {
    const team = params.get('team');
    const date = params.get('date');
    if ((team && !TEAM_ID_RE.test(team)) || (date && !DATE_RE.test(date))) return null;
    if (!team && !date) {
      const bytes = await fetchEdgeAsset(
        env,
        url,
        '/edge-data/wiki/games-2023-24.json',
      );
      return bytes ? { bytes, immutable: true, at: SNAPSHOT_AT } : null;
    }
    const base = await fetchEdgeJson(env, url, '/edge-data/wiki/games-2023-24.json');
    if (base && Array.isArray(base.games)) {
      const filtered = base.games.filter(
        (g) =>
          (!date || g.date === date) &&
          (!team || g.home?.id === team || g.away?.id === team),
      );
      return {
        bytes: enc({ ...base, games: filtered }),
        immutable: true,
        at: SNAPSHOT_AT,
      };
    }
  }
  const recordedGame = /^games\/(nba(?::|%3A)00423\d{5})$/.exec(path);
  if (
    recordedGame &&
    onlyParams(params, new Set(['season'])) &&
    (!params.has('season') || params.get('season') === '2023-24')
  ) {
    const details = await fetchEdgeJson(
      env,
      url,
      '/edge-data/wiki/game-details-2024.json',
    );
    const detail = details?.[decodeURIComponent(recordedGame[1])];
    if (detail) return { bytes: enc(detail), immutable: true, at: SNAPSHOT_AT };
  }
  if (path === 'games/bracket' && onlyParams(params, new Set(['season']))) {
    if (!params.has('season') || params.get('season') === '2023-24') {
      const bytes = await fetchEdgeAsset(env, url, '/edge-data/wiki/bracket-2024.json');
      return bytes ? { bytes, immutable: true, at: SNAPSHOT_AT } : null;
    }
  }
  const wikiSeriesMatch = /^games\/series\/([^/]+)$/.exec(path);
  if (wikiSeriesMatch && !url.search) {
    const sid = decodeURIComponent(wikiSeriesMatch[1]);
    const map = await fetchEdgeJson(env, url, '/edge-data/wiki/series-2024.json');
    if (map?.[sid]) return { bytes: enc(map[sid]), immutable: true, at: SNAPSHOT_AT };
  }

  const recordedNoQuery = {
    'recorded/directory': 'recorded/directory.json',
    'recorded/leaders': 'recorded/leaders.json',
    'recorded/records': 'recorded/records.json',
    'recorded/team-rankings': 'recorded/team-rankings.json',
    'recorded/analytics': 'recorded/analytics.json',
    'recorded/profiles': 'recorded/profiles.json',
    'recorded/discovery': 'recorded/discovery.json',
    'recorded/workbench': 'recorded/workbench.json',
  };
  if (recordedNoQuery[path] && !params.size) {
    const bytes = await fetchEdgeAsset(env, url, `/edge-data/${recordedNoQuery[path]}`);
    return bytes ? { bytes, immutable: true, at: SNAPSHOT_AT } : null;
  }
  const isoNow = new Date(SNAPSHOT_AT).toISOString();
  if (
    path === 'recorded/leaders' &&
    onlyParams(
      params,
      new Set([
        'season',
        'scope',
        'metric',
        'minGames',
        'team',
        'position',
        'search',
        'page',
        'pageSize',
      ]),
    )
  ) {
    const season = params.get('season') || '2023-24';
    const scope = params.get('scope') || 'regular-season';
    const metric = params.get('metric') || 'pointsPerGame';
    const minGames = params.has('minGames') ? Number(params.get('minGames')) : 20;
    const team = params.get('team') || undefined;
    const position = params.get('position') || undefined;
    const search = params.has('search') ? params.get('search') : undefined;
    const page = params.has('page') ? Number(params.get('page')) : 1;
    const pageSize = params.has('pageSize') ? Number(params.get('pageSize')) : 25;
    if (
      season === '2023-24' &&
      (scope === 'regular-season' || scope === 'playoffs') &&
      ARCHIVE_METRICS.has(metric) &&
      Number.isInteger(minGames) &&
      minGames >= 1 &&
      minGames <= 150 &&
      (!team || TEAM_ID_RE.test(team)) &&
      (!position || position === 'G' || position === 'F' || position === 'C') &&
      Number.isInteger(page) &&
      page >= 1 &&
      page <= 99 &&
      Number.isInteger(pageSize) &&
      pageSize >= 1 &&
      pageSize <= 50
    ) {
      const cp = await fetchEdgeJson(
        env,
        url,
        '/edge-data/recorded/compact-players.json',
      );
      if (cp) {
        return {
          bytes: enc(
            computeRecordedLeaders(
              cp,
              { scope, metric, minGames, team, position, search, page, pageSize },
              isoNow,
            ),
          ),
          immutable: true,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  if (
    path === 'recorded/player-comparison' &&
    onlyParams(params, new Set(['season', 'players', 'minGames'])) &&
    params.has('players')
  ) {
    const season = params.get('season') || '2023-24';
    const players = params.get('players').split(',').filter(Boolean);
    const minGames = params.has('minGames') ? Number(params.get('minGames')) : 20;
    if (
      season === '2023-24' &&
      players.length >= 2 &&
      players.length <= 4 &&
      new Set(players).size === players.length &&
      players.every((id) => PLAYER_ID_RE.test(id)) &&
      Number.isInteger(minGames) &&
      minGames >= 1 &&
      minGames <= 82
    ) {
      const cp = await fetchEdgeJson(
        env,
        url,
        '/edge-data/recorded/compact-players.json',
      );
      if (cp) {
        return {
          bytes: enc(
            computeRecordedPlayerComparison(cp, { players, minGames }, isoNow),
          ),
          immutable: true,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  if (
    path === 'recorded/similarity' &&
    onlyParams(params, new Set(['season', 'player', 'metrics', 'minGames', 'limit'])) &&
    params.has('player') &&
    params.has('metrics')
  ) {
    const season = params.get('season') || '2023-24';
    const player = params.get('player');
    const metrics = params.get('metrics').split(',').filter(Boolean);
    const minGames = params.has('minGames') ? Number(params.get('minGames')) : 20;
    const limit = params.has('limit') ? Number(params.get('limit')) : 10;
    if (
      season === '2023-24' &&
      PLAYER_ID_RE.test(player) &&
      metrics.length >= 2 &&
      metrics.length <= 9 &&
      new Set(metrics).size === metrics.length &&
      metrics.every((m) => SIMILARITY_METRICS.has(m)) &&
      Number.isInteger(minGames) &&
      minGames >= 1 &&
      minGames <= 82 &&
      Number.isInteger(limit) &&
      limit >= 1 &&
      limit <= 25
    ) {
      const cp = await fetchEdgeJson(
        env,
        url,
        '/edge-data/recorded/compact-players.json',
      );
      if (cp) {
        const res = computeRecordedSimilarity(
          cp,
          { player, metrics, minGames, limit },
          isoNow,
        );
        if (res) return { bytes: enc(res), immutable: true, at: SNAPSHOT_AT };
        return {
          bytes: enc({
            error: {
              code: 'PLAYER_NOT_IN_RECORDED_ARCHIVE',
              status: 404,
              message: 'Player not found in recorded 2023-24 source.',
            },
          }),
          status: 404,
          immutable: true,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  if (
    path === 'recorded/profiles' &&
    onlyParams(params, new Set(['season', 'scope', 'minGames', 'metrics', 'players']))
  ) {
    const season = params.get('season') || '2023-24';
    const scope = params.get('scope') || 'regular-season';
    const minGames = params.has('minGames') ? Number(params.get('minGames')) : 20;
    const metrics = (
      params.get('metrics') ||
      'pointsPerGame,reboundsPerGame,assistsPerGame,stealsPerGame,blocksPerGame'
    )
      .split(',')
      .filter(Boolean);
    const players = (params.get('players') || '201939').split(',').filter(Boolean);
    if (
      season === '2023-24' &&
      (scope === 'regular-season' || scope === 'playoffs') &&
      Number.isInteger(minGames) &&
      minGames >= 1 &&
      minGames <= 150 &&
      metrics.length >= 3 &&
      metrics.length <= 6 &&
      new Set(metrics).size === metrics.length &&
      metrics.every((m) => PROFILE_METRIC_SET.has(m)) &&
      players.length >= 1 &&
      players.length <= 4 &&
      new Set(players).size === players.length &&
      players.every((id) => PLAYER_ID_RE.test(id))
    ) {
      const cp = await fetchEdgeJson(
        env,
        url,
        '/edge-data/recorded/compact-players.json',
      );
      if (cp) {
        return {
          bytes: enc(
            computeRecordedProfiles(cp, { scope, minGames, metrics, players }, isoNow),
          ),
          immutable: true,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  if (
    path === 'recorded/analytics' &&
    onlyParams(
      params,
      new Set([
        'season',
        'scope',
        'x',
        'y',
        'minGames',
        'target',
        'weightX',
        'weightY',
      ]),
    )
  ) {
    const season = params.get('season') || '2023-24';
    const scope = params.get('scope') || 'regular-season';
    const x = params.get('x') || 'pointsPerGame';
    const y = params.get('y') || 'reboundsPerGame';
    const minGames = params.has('minGames') ? Number(params.get('minGames')) : 20;
    const target = params.get('target') || undefined;
    const weightX = params.has('weightX') ? Number(params.get('weightX')) : 1;
    const weightY = params.has('weightY') ? Number(params.get('weightY')) : 1;
    if (
      season === '2023-24' &&
      (scope === 'regular-season' || scope === 'playoffs') &&
      ARCHIVE_METRICS.has(x) &&
      ARCHIVE_METRICS.has(y) &&
      x !== y &&
      Number.isInteger(minGames) &&
      minGames >= 1 &&
      minGames <= 150 &&
      (!target || PLAYER_ID_RE.test(target)) &&
      Number.isFinite(weightX) &&
      weightX >= -5 &&
      weightX <= 5 &&
      Number.isFinite(weightY) &&
      weightY >= -5 &&
      weightY <= 5
    ) {
      const cp = await fetchEdgeJson(
        env,
        url,
        '/edge-data/recorded/compact-players.json',
      );
      if (cp) {
        return {
          bytes: enc(
            computeRecordedAnalytics(
              cp,
              { scope, x, y, minGames, target, weightX, weightY },
              isoNow,
            ),
          ),
          immutable: true,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  if (
    path === 'recorded/discovery' &&
    onlyParams(
      params,
      new Set([
        'season',
        'scope',
        'x',
        'y',
        'mode',
        'minGames',
        'target',
        'maxX',
        'minY',
        'limit',
      ]),
    )
  ) {
    const season = params.get('season') || '2023-24';
    const scope = params.get('scope') || 'regular-season';
    const x = params.get('x') || 'pointsPerGame';
    const y = params.get('y') || 'reboundsPerGame';
    const mode = params.get('mode') || 'neighbors';
    const minGames = params.has('minGames') ? Number(params.get('minGames')) : 20;
    const target = params.get('target') || undefined;
    const maxX = params.has('maxX') ? Number(params.get('maxX')) : 15;
    const minY = params.has('minY') ? Number(params.get('minY')) : 8;
    const limit = params.has('limit') ? Number(params.get('limit')) : 20;
    if (
      season === '2023-24' &&
      (scope === 'regular-season' || scope === 'playoffs') &&
      ARCHIVE_METRICS.has(x) &&
      ARCHIVE_METRICS.has(y) &&
      x !== y &&
      (mode === 'neighbors' || mode === 'thresholds') &&
      Number.isInteger(minGames) &&
      minGames >= 1 &&
      minGames <= 150 &&
      (!target || PLAYER_ID_RE.test(target)) &&
      Number.isFinite(maxX) &&
      maxX >= 0 &&
      Number.isFinite(minY) &&
      minY >= 0 &&
      Number.isInteger(limit) &&
      limit >= 1 &&
      limit <= 50
    ) {
      const cp = await fetchEdgeJson(
        env,
        url,
        '/edge-data/recorded/compact-players.json',
      );
      if (cp) {
        return {
          bytes: enc(
            computeRecordedDiscovery(
              cp,
              { scope, x, y, mode, minGames, target, maxX, minY, limit },
              isoNow,
            ),
          ),
          immutable: true,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  if (
    path === 'recorded/workbench' &&
    onlyParams(
      params,
      new Set([
        'season',
        'entity',
        'view',
        'metric',
        'y',
        'minGames',
        'order',
        'team',
        'position',
        'conference',
      ]),
    )
  ) {
    const season = params.get('season') || '2023-24';
    const entity = params.get('entity') || 'players';
    const view = params.get('view') || 'rank';
    const metric =
      params.get('metric') || (entity === 'teams' ? 'winPercentage' : 'pointsPerGame');
    const y = params.get('y') || undefined;
    const minGames = params.has('minGames')
      ? Number(params.get('minGames'))
      : undefined;
    const order = params.get('order') || 'desc';
    const team = params.get('team') || undefined;
    const position = params.get('position') || undefined;
    const conference = params.get('conference') || undefined;
    const okM = (m) =>
      entity === 'players' ? ARCHIVE_METRICS.has(m) : TEAM_WB_METRICS.has(m);
    if (
      season === '2023-24' &&
      (entity === 'players' || entity === 'teams') &&
      (view === 'rank' || view === 'distribution' || view === 'relationship') &&
      okM(metric) &&
      (!y || (okM(y) && y !== metric)) &&
      (view !== 'relationship' || Boolean(y)) &&
      (order === 'desc' || order === 'asc') &&
      (minGames === undefined ||
        (Number.isInteger(minGames) && minGames >= 1 && minGames <= 82)) &&
      (!team || (entity === 'players' && TEAM_ID_RE.test(team))) &&
      (!position ||
        (entity === 'players' &&
          (position === 'G' || position === 'F' || position === 'C'))) &&
      (!conference ||
        (entity === 'teams' && (conference === 'East' || conference === 'West')))
    ) {
      const [cp, ct] = await Promise.all([
        fetchEdgeJson(env, url, '/edge-data/recorded/compact-players.json'),
        entity === 'teams'
          ? fetchEdgeJson(env, url, '/edge-data/recorded/compact-teams.json')
          : Promise.resolve(null),
      ]);
      if (cp && (entity === 'players' || ct)) {
        return {
          bytes: enc(
            computeRecordedWorkbench(
              cp,
              ct,
              { entity, view, metric, y, minGames, order, team, position, conference },
              isoNow,
            ),
          ),
          immutable: true,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  if (
    path === 'recorded/hypothetical' &&
    onlyParams(params, new Set(['season', 'scope', 'players'])) &&
    params.has('players')
  ) {
    const season = params.get('season') || '2023-24';
    const scope = params.get('scope') || 'regular-season';
    const players = params.get('players').split(',').filter(Boolean);
    if (
      season === '2023-24' &&
      (scope === 'regular-season' || scope === 'playoffs') &&
      players.length === 5 &&
      new Set(players).size === 5 &&
      players.every((id) => PLAYER_ID_RE.test(id))
    ) {
      const cp = await fetchEdgeJson(
        env,
        url,
        '/edge-data/recorded/compact-players.json',
      );
      if (cp) {
        return {
          bytes: enc(computeRecordedHypothetical(cp, players, scope, isoNow)),
          immutable: true,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  if (
    path === 'recorded/team-comparison' &&
    onlyParams(params, new Set(['season', 'teams'])) &&
    params.has('teams')
  ) {
    const season = params.get('season') || '2023-24';
    const teams = params.get('teams').split(',').filter(Boolean);
    if (
      season === '2023-24' &&
      teams.length === 2 &&
      teams[0] !== teams[1] &&
      teams.every((t) => TEAM_ID_RE.test(t))
    ) {
      const ct = await fetchEdgeJson(
        env,
        url,
        '/edge-data/recorded/compact-teams.json',
      );
      if (ct) {
        const body = computeRecordedTeamComparison(ct, teams, isoNow);
        if (body) return { bytes: enc(body), immutable: true, at: SNAPSHOT_AT };
      }
    }
  }
  if (
    path === 'recorded/team-rankings' &&
    onlyParams(
      params,
      new Set([
        'season',
        'conference',
        'metric',
        'order',
        'minGames',
        'completeOnly',
        'search',
      ]),
    )
  ) {
    const season = params.get('season') || '2023-24';
    const conference = params.get('conference') || undefined;
    const metric = params.get('metric') || 'winPercentage';
    const order = params.get('order') || 'desc';
    const minGames = params.has('minGames') ? Number(params.get('minGames')) : 1;
    const completeOnly = params.get('completeOnly') === 'true';
    const search = (params.get('search') || '').trim() || undefined;
    if (
      season === '2023-24' &&
      (!conference || conference === 'East' || conference === 'West') &&
      [
        'winPercentage',
        'pointsPerGame',
        'opponentPointsPerGame',
        'finalMarginPerGame',
        'lastTenWins',
      ].includes(metric) &&
      (order === 'asc' || order === 'desc') &&
      Number.isInteger(minGames) &&
      minGames >= 1 &&
      minGames <= 82
    ) {
      const ct = await fetchEdgeJson(
        env,
        url,
        '/edge-data/recorded/compact-teams.json',
      );
      if (ct) {
        return {
          bytes: enc(
            computeRecordedTeamRankings(
              ct,
              { conference, metric, order, minGames, completeOnly, search },
              isoNow,
            ),
          ),
          immutable: true,
          at: SNAPSHOT_AT,
        };
      }
    }
  }
  if (
    path === 'recorded/records' &&
    onlyParams(params, new Set(['season', 'team', 'metric']))
  ) {
    const season = params.get('season') || '2023-24';
    const team = params.get('team') || undefined;
    const metric = params.get('metric') || 'teamPoints';
    if (
      season === '2023-24' &&
      (!team || TEAM_ID_RE.test(team)) &&
      (metric === 'teamPoints' ||
        metric === 'finalMargin' ||
        metric === 'combinedPoints')
    ) {
      const ct = await fetchEdgeJson(
        env,
        url,
        '/edge-data/recorded/compact-teams.json',
      );
      if (ct) {
        const body = computeRecordedRecords(ct, { team, metric }, isoNow);
        if (body) return { bytes: enc(body), immutable: true, at: SNAPSHOT_AT };
      }
    }
  }
  if (
    path === 'recorded/progression' &&
    onlyParams(
      params,
      new Set(['metric', 'season', 'team', 'from', 'to', 'minDailyGames']),
    )
  ) {
    const season = params.get('season') || '2023-24';
    const metric = params.get('metric') || 'teamPoints';
    const team = params.get('team') || undefined;
    const from = params.get('from') || undefined;
    const to = params.get('to') || undefined;
    const minDailyGames = params.has('minDailyGames')
      ? Number(params.get('minDailyGames'))
      : 1;
    if (
      season === '2023-24' &&
      (metric === 'teamPoints' ||
        metric === 'finalMargin' ||
        metric === 'combinedPoints') &&
      (!team || TEAM_ID_RE.test(team)) &&
      (!from || DATE_RE.test(from)) &&
      (!to || DATE_RE.test(to)) &&
      Number.isInteger(minDailyGames) &&
      minDailyGames >= 1 &&
      minDailyGames <= 15
    ) {
      const ct = await fetchEdgeJson(
        env,
        url,
        '/edge-data/recorded/compact-teams.json',
      );
      if (ct) {
        const body = computeRecordedProgression(
          ct,
          { metric, team, from, to, minDailyGames },
          isoNow,
        );
        if (body) return { bytes: enc(body), immutable: true, at: SNAPSHOT_AT };
      }
    }
  }
  if (
    path === 'recorded/calendar' &&
    onlyParams(params, new Set(['day', 'season', 'team'])) &&
    params.has('day')
  ) {
    const day = params.get('day');
    const season = params.get('season') || '2023-24';
    const team = params.get('team') || undefined;
    if (
      season === '2023-24' &&
      (!team || TEAM_ID_RE.test(team)) &&
      /^\d{2}-\d{2}$/.test(day) &&
      !Number.isNaN(Date.parse(`2000-${day}T00:00:00Z`)) &&
      new Date(`2000-${day}T00:00:00Z`).toISOString().slice(5, 10) === day
    ) {
      if (!team) {
        const cal = await fetchEdgeJson(
          env,
          url,
          '/edge-data/recorded/calendar-2023-24.json',
        );
        if (cal?.base && cal?.byDay) {
          return {
            bytes: enc({ ...cal.base, day, team: null, games: cal.byDay[day] ?? [] }),
            immutable: true,
            at: SNAPSHOT_AT,
          };
        }
      } else {
        const ct = await fetchEdgeJson(
          env,
          url,
          '/edge-data/recorded/compact-teams.json',
        );
        if (ct) {
          const body = computeRecordedCalendar(ct, { day, team }, isoNow);
          if (body) return { bytes: enc(body), immutable: true, at: SNAPSHOT_AT };
        }
      }
    }
  }
  if (
    path === 'recorded/standings-race' &&
    onlyParams(params, new Set(['conference']))
  ) {
    const conf = params.get('conference') || 'East';
    if (conf === 'East' || conf === 'West') {
      const bytes = await fetchEdgeAsset(
        env,
        url,
        `/edge-data/recorded/standings-race-${conf}.json`,
      );
      return bytes ? { bytes, immutable: true, at: SNAPSHOT_AT } : null;
    }
  }
  if (
    path === 'recorded/team-season' &&
    onlyParams(params, new Set(['team'])) &&
    params.has('team')
  ) {
    const team = params.get('team');
    if (TEAM_ID_RE.test(team)) {
      const safe = team.replace(':', '_');
      const bytes = await fetchEdgeAsset(
        env,
        url,
        `/edge-data/recorded/team-season/${safe}.json`,
      );
      return bytes ? { bytes, immutable: true, at: SNAPSHOT_AT } : null;
    }
  }
  if (
    path === 'recorded/player-season' &&
    onlyParams(params, new Set(['player', 'season', 'minGames'])) &&
    params.has('player') &&
    (!params.has('season') || params.get('season') === '2023-24') &&
    (!params.has('minGames') || params.get('minGames') === '20')
  ) {
    const pid = params.get('player');
    if (PLAYER_ID_RE.test(pid)) {
      const shard = await fetchEdgeJson(
        env,
        url,
        `/edge-data/recorded/player-season-shards/${Number(pid) % 20}.json`,
      );
      if (shard?.[pid])
        return { bytes: enc(shard[pid]), immutable: true, at: SNAPSHOT_AT };
    }
  }

  // 15. Predictions team/game/performance (live KV derivation + bundle fallback).
  const predTeamMatch = /^predictions\/teams\/([A-Z]{3})$/.exec(path);
  if (predTeamMatch && onlyParams(params, new Set(['snapshot']))) {
    const abbr = predTeamMatch[1];
    const reqRev = params.get('snapshot');
    if (env.PUBLIC) {
      const rev =
        reqRev || (await get(env, 'predictions/status', ctx, url))?.rev || null;
      if (rev) {
        const [seaRec, poRec] = await Promise.all([
          get(env, `predictions/season/${rev}`, ctx, url),
          get(env, `predictions/postseason/${rev}`, ctx, url),
        ]);
        if (seaRec && poRec) {
          try {
            const sea = JSON.parse(new TextDecoder().decode(seaRec.bytes));
            const po = JSON.parse(new TextDecoder().decode(poRec.bytes));
            const baseTeam = sea.teams?.[abbr];
            if (baseTeam) {
              const firstRound = (po.series || []).filter(
                (s) =>
                  s.round === 'playoffs' &&
                  Array.isArray(s.teams) &&
                  s.teams.includes(abbr),
              );
              const totalPaths = firstRound.reduce((acc, s) => acc + (s.paths || 0), 0);
              const opponents = firstRound
                .map((s) => {
                  const other = s.teams[0] === abbr ? s.teams[1] : s.teams[0];
                  return {
                    team: other,
                    paths: s.paths,
                    probability: s.probability,
                    givenPlayoffs: totalPaths > 0 ? s.paths / totalPaths : 0,
                  };
                })
                .sort((a, b) => b.paths - a.paths);
              const { titles: _t, teams: _tm, assumptions: _a, ...meta } = sea;
              return {
                bytes: enc({ ...meta, team: { ...baseTeam, opponents } }),
                immutable: false,
                at: seaRec.at,
              };
            }
          } catch {
            /* Continue to the fallback when this source is unavailable. */
          }
        }
      }
    }
    const bt = await fetchEdgeJson(
      env,
      url,
      '/edge-data/predictions/bundle-teams.json',
    );
    if (bt?.teams?.[abbr]) {
      return {
        bytes: enc({ ...bt.meta, team: bt.teams[abbr] }),
        immutable: false,
        at: SNAPSHOT_AT,
      };
    }
  }
  const predGameMatch = /^predictions\/games\/(?:nba(?::|%3A))?(\d{10})$/.exec(path);
  if (predGameMatch && onlyParams(params, new Set(['snapshot']))) {
    const gid = predGameMatch[1];
    const reqRev = params.get('snapshot');
    if (env.PUBLIC) {
      const rev =
        reqRev || (await get(env, 'predictions/status', ctx, url))?.rev || null;
      if (rev) {
        const [slRec, seaRec] = await Promise.all([
          get(env, `predictions/slate/${rev}`, ctx, url),
          get(env, `predictions/season/${rev}`, ctx, url),
        ]);
        if (slRec) {
          try {
            const sl = JSON.parse(new TextDecoder().decode(slRec.bytes));
            const game = (sl.games || []).find((g) => g.id === gid);
            if (game) {
              const sea = seaRec
                ? JSON.parse(new TextDecoder().decode(seaRec.bytes))
                : null;
              const { date: _d, games: _g, ...meta } = sl;
              return {
                bytes: enc({
                  ...meta,
                  game,
                  assumptions: sea?.assumptions ?? [],
                }),
                immutable: false,
                at: slRec.at,
              };
            }
          } catch {
            /* Continue to the fallback when this source is unavailable. */
          }
        }
      }
    }
    const bg = await fetchEdgeJson(
      env,
      url,
      `/edge-data/predictions/games-shards/${Number(gid) % 20}.json`,
    );
    if (bg?.games?.[gid]) {
      const meta =
        reqRev && reqRev !== bg.meta.snapshot
          ? {
              ...bg.meta,
              snapshot: reqRev,
              warnings: [
                ...(bg.meta.warnings || []),
                `Saved matchup forecast · from revision ${bg.meta.snapshot}`,
              ],
            }
          : bg.meta;
      return {
        bytes: enc({ ...meta, game: bg.games[gid], assumptions: bg.assumptions }),
        immutable: false,
        at: SNAPSHOT_AT,
      };
    }
  }
  if (path === 'predictions/performance' && onlyParams(params, new Set(['snapshot']))) {
    const bytes = await fetchEdgeAsset(
      env,
      url,
      '/edge-data/predictions/performance.json',
    );
    return bytes ? { bytes, immutable: false, at: SNAPSHOT_AT } : null;
  }
  if (
    path === 'predictions/postseason' &&
    onlyParams(params, new Set(['team', 'snapshot'])) &&
    params.has('team')
  ) {
    const team = params.get('team');
    const reqRev = params.get('snapshot');
    if (/^[A-Z]{3}$/.test(team)) {
      let po = null;
      let at = SNAPSHOT_AT;
      if (env.PUBLIC) {
        const rev =
          reqRev || (await get(env, 'predictions/status', ctx, url))?.rev || null;
        if (rev) {
          const rec = await get(env, `predictions/postseason/${rev}`, ctx, url);
          if (rec) {
            try {
              po = JSON.parse(new TextDecoder().decode(rec.bytes));
              at = rec.at;
            } catch {
              /* Continue to the fallback when this source is unavailable. */
            }
          }
        }
      }
      if (!po) {
        po = await fetchEdgeJson(
          env,
          url,
          '/edge-data/predictions/bundle-postseason.json',
        );
      }
      if (po) {
        const filtered = {
          ...po,
          ...(reqRev && reqRev !== po.snapshot
            ? {
                snapshot: reqRev,
                warnings: [
                  ...(po.warnings || []),
                  `Saved postseason paths · from revision ${po.snapshot}`,
                ],
              }
            : {}),
          series: (po.series || []).filter(
            (s) => Array.isArray(s.teams) && s.teams.includes(team),
          ),
        };
        return { bytes: enc(filtered), immutable: false, at };
      }
    }
  }
  if (
    path === 'predictions/context' &&
    onlyParams(params, new Set(['player', 'game', 'snapshot'])) &&
    (params.has('player') || params.has('game'))
  ) {
    const player = params.get('player');
    const game = params.get('game');
    const reqRev = params.get('snapshot');
    if (
      (!player || PLAYER_ID_RE.test(player)) &&
      (!game || /^(?:nba:)?\d{10}$/.test(game))
    ) {
      let info = null;
      let at = SNAPSHOT_AT;
      if (env.PUBLIC) {
        const rev =
          reqRev || (await get(env, 'predictions/status', ctx, url))?.rev || null;
        if (rev) {
          const rec = await get(env, `predictions/context/${rev}`, ctx, url);
          if (rec) {
            try {
              info = JSON.parse(new TextDecoder().decode(rec.bytes));
              at = rec.at;
            } catch {
              /* Continue to the fallback when this source is unavailable. */
            }
          }
        }
      }
      if (!info) {
        info = await fetchEdgeJson(
          env,
          url,
          '/edge-data/predictions/bundle-context.json',
        );
      }
      if (info) {
        const {
          records: _r,
          locked: _l,
          blocked: _b,
          players: pList,
          graded: gList,
          schedule: sList,
          ...meta
        } = info;
        const outMeta =
          reqRev && reqRev !== meta.snapshot ? { ...meta, snapshot: reqRev } : meta;
        if (game) {
          const bare = game.replace(/^nba:/, '');
          const found =
            (sList || []).some((g) => g.id === bare) ||
            (gList || []).some((g) => g.id === bare);
          return { bytes: enc({ ...outMeta, found }), immutable: false, at };
        }
        const hit = (pList || []).find((p) => p.id === player) ?? null;
        return { bytes: enc({ ...outMeta, player: hit }), immutable: false, at };
      }
    }
  }
  if (
    path === 'predictions/slate' &&
    onlyParams(params, new Set(['date', 'snapshot'])) &&
    params.has('date')
  ) {
    const date = params.get('date');
    const reqRev = params.get('snapshot');
    if (DATE_RE.test(date)) {
      if (env.PUBLIC) {
        const rev =
          reqRev || (await get(env, 'predictions/status', ctx, url))?.rev || null;
        if (rev) {
          const rec = await get(env, `predictions/slate/${rev}`, ctx, url);
          if (rec) {
            try {
              const sl = JSON.parse(new TextDecoder().decode(rec.bytes));
              if (sl.date === date)
                return { bytes: rec.bytes, immutable: false, at: rec.at };
            } catch {
              /* Continue to the fallback when this source is unavailable. */
            }
          }
        }
      }
      const sl = await fetchEdgeJson(
        env,
        url,
        `/edge-data/predictions/slate/${date}.json`,
      );
      if (sl) {
        const out =
          reqRev && reqRev !== sl.snapshot
            ? {
                ...sl,
                snapshot: reqRev,
                warnings: [
                  ...(sl.warnings || []),
                  `Saved game slate · from revision ${sl.snapshot}`,
                ],
              }
            : sl;
        return { bytes: enc(out), immutable: false, at: SNAPSHOT_AT };
      }
      const bt = await fetchEdgeJson(
        env,
        url,
        '/edge-data/predictions/bundle-teams.json',
      );
      if (bt?.meta) {
        const outMeta =
          reqRev && reqRev !== bt.meta.snapshot
            ? { ...bt.meta, snapshot: reqRev }
            : bt.meta;
        return {
          bytes: enc({ ...outMeta, date, games: [] }),
          immutable: false,
          at: SNAPSHOT_AT,
        };
      }
    }
  }

  return null;
}

async function read(req, env, ctx) {
  const url = new URL(req.url),
    path = url.pathname.slice(5);
  if (path.startsWith('_snapshot/')) return publish(req, env, path.slice(10));
  if (
    req.method !== 'GET' ||
    req.headers.has('range') ||
    req.headers.has('authorization') ||
    path.startsWith('predictions/scenarios')
  )
    return upstream.fetch(req, env);
  const revision = url.searchParams.get('snapshot');
  const photoMatch = /^current\/photos\/(\d+)(\/large)?$/.exec(path);
  if (photoMatch) {
    if (env.ASSETS) {
      const candidates = photoMatch[2]
        ? [
            `/edge-data/current/photos/large/${photoMatch[1]}.png`,
            `/edge-data/current/photos/${photoMatch[1]}.png`,
          ]
        : [`/edge-data/current/photos/${photoMatch[1]}.png`];
      for (const rel of candidates) {
        const asset = await env.ASSETS.fetch(new Request(url.origin + rel)).catch(
          () => null,
        );
        if (
          asset?.status === 200 &&
          asset.headers.get('content-type')?.includes('image/png')
        ) {
          return new Response(asset.body, {
            status: 200,
            headers: {
              'content-type': 'image/png',
              'cache-control': /^\?v=[a-f0-9]{12}$/.test(url.search)
                ? 'public, max-age=31536000, immutable'
                : 'public, max-age=86400',
              'x-content-type-options': 'nosniff',
            },
          });
        }
      }
    }
    if (/^\?v=[a-f0-9]{12}$/.test(url.search)) {
      const cache = caches.default;
      const key = new Request(req.url);
      const hit = await cache.match(key).catch(() => null);
      if (hit) return hit;
      const response = await upstream.fetch(req, env);
      if (
        response.status === 200 &&
        response.headers.get('cache-control')?.includes('immutable')
      )
        ctx.waitUntil(cache.put(key, response.clone()).catch(() => {}));
      return response;
    }
  }

  // Check immutable edge-data first: zero origin round-trip, zero cache misses.
  const edgeSnap =
    url.search.length <= 450 ? await resolveEdgeSnapshot(env, url, path, ctx) : null;
  if (edgeSnap?.immutable || (edgeSnap?.status && edgeSnap.status >= 400)) {
    return new Response(edgeSnap.bytes, {
      status: edgeSnap.status || 200,
      headers: stamp(
        edgeSnap.at,
        false,
        path !== 'health' && (!edgeSnap.status || edgeSnap.status === 200),
      ),
    });
  }

  const pred =
    /^predictions\/(status|context|season|slate|postseason|snapshots)$/.test(path) &&
    (!url.search || /^\?snapshot=[a-f0-9]{20}$/.test(url.search));
  const seasons = path === 'league/seasons' && !url.search;
  const board = path === 'league/games' && !url.search;
  const live = path === 'health' && !url.search;
  const other =
    /^league\/(calendar|snapshot|games|status|pending)$/.test(path) ||
    /^current\/(overview|teams\/[^/]+|players\/[^/]+|games\/[^/]+)$/.test(path) ||
    /^predictions\/(teams\/[A-Z]{3}|games\/(?:nba(?::|%3A))?\d{10}|performance|slate|postseason|context)$/.test(
      path,
    );
  const archive =
    /^league\/(honours|eras|records|standings|standings\/current|standings-race|bracket|leaders|team-season|team-rankings|movement|distribution|era-players|player-search|lineups(?:\/stints)?|teams\/[^/]+|players\/\d+|series\/[^/]+|games\/(?:nba%3A|nba:)?\d{10}(?:\/play-by-play)?)$/.test(
      path,
    ) ||
    /^teams(?:\/.+)?$/.test(path) ||
    /^players(?:\/.+)?$/.test(path) ||
    /^recorded\/.+$/.test(path) ||
    /^history\/.+$/.test(path) ||
    /^research-lineups(?:\/.+)?$/.test(path) ||
    /^analytics\/.+$/.test(path) ||
    /^games\/series\/.+$/.test(path) ||
    path === 'coverage' ||
    path === 'data-sources/status' ||
    path === 'standings' ||
    path === 'leaders' ||
    path === 'games' ||
    path === 'games/bracket';
  const current = path === 'current/version' || path === 'current/photos';
  // These endpoints otherwise drop back to build-time files once their
  // short freshness window ends. Retain the last good bytes independently.
  const changing = currentSchemas.has(path);
  // Scores, the schedule, injuries and news: an old saved copy of these is wrong, not just old.
  const timely =
    changing ||
    path === 'league/calendar' ||
    /^(?:league\/games|current)(?:\/|$)/.test(path);
  const shots = /^shots(?:\/.+)?$/.test(path);
  // A finished game's saved copy is right already: show it at once, then look for more detail.
  const over =
    Boolean(edgeSnap) &&
    aboutOneGame(path, url) &&
    finished(path, JSON.parse(new TextDecoder().decode(edgeSnap.bytes)));
  // One player's, team's or game's news: show what is saved, then let the page ask again.
  const single = /^current\/(?:players|teams|games)\//.test(path);
  // Plays and shots of a game played since the last build have no saved copy to show meanwhile.
  const patient =
    path.endsWith('/play-by-play') ||
    (path === 'shots' && url.searchParams.has('game'));
  if (
    !(pred || seasons || board || live || other || archive || current || shots) ||
    url.search.length > 450
  )
    return upstream.fetch(req, env);

  const cache = caches.default;
  const cacheKey = new Request(req.url);
  const now = Date.now();
  let backup;

  if (path === 'predictions/status' && revision) {
    const earlier = await earlierStatus(env, revision, ctx, url).catch(() => null);
    if (earlier)
      return new Response(JSON.stringify(earlier), {
        headers: stamp(Date.parse(earlier.generated)),
      });
  }
  if (seasons || pred) {
    let id = revision;
    if (pred && !id && path !== 'predictions/status')
      id = (await get(env, 'predictions/status', ctx, url))?.rev;
    const key =
      seasons || path === 'predictions/status' ? path : id ? path + '/' + id : null;
    const record = key && (await get(env, key, ctx, url));
    if (record && (!revision || record.rev === revision)) {
      const age = now - record.at;
      if (path === 'predictions/status') {
        const s = JSON.parse(new TextDecoder().decode(record.bytes));
        const stale =
          age > 420000 ||
          !(now - Date.parse(s.scheduleChecked) < 7200000) ||
          s.stale === true;
        if (stale) {
          s.stale = true;
          s.scenarios = false;
          s.precise = false;
          s.warnings = [
            ...new Set([
              ...s.warnings,
              'Saved forecast · last synchronized ' + new Date(record.at).toISOString(),
            ]),
          ];
        }
        backup = new Response(JSON.stringify(s), { headers: stamp(record.at, stale) });
        if (!stale) return backup;
      } else {
        backup = new Response(record.bytes, {
          headers: stamp(
            record.at,
            seasons ? age > 14400000 : !revision && age > 420000,
          ),
        });
        if (seasons ? age <= 14400000 : revision || age <= 420000) return backup;
      }
    }
  }

  const prior = await cache.match(cacheKey).catch(() => null);
  const fixedForecast =
    /^predictions\/(teams\/[A-Z]{3}|games\/(?:nba(?::|%3A))?\d{10}|performance)$/.test(
      path,
    ) && /^\?snapshot=[a-f0-9]{20}$/.test(url.search);
  const fixed =
    fixedForecast ||
    /^recorded\//.test(path) ||
    /^history\//.test(path) ||
    path === 'standings' ||
    path === 'leaders' ||
    path === 'games' ||
    path === 'games/bracket';
  const reqSeason = url.searchParams.get('season');
  const historicalSeason = Boolean(
    reqSeason && SEASON_RE.test(reqSeason) && reqSeason < LATEST_SEASON,
  );
  const completedShots =
    shots &&
    Boolean(
      reqSeason && Number(reqSeason.slice(0, 4)) < new Date(now).getUTCFullYear() - 1,
    );
  const ttl =
    fixed || historicalSeason || completedShots
      ? 604800000
      : live
        ? 30000
        : current
          ? 60000
          : board
            ? 20000
            : pred
              ? 30000
              : path === 'league/honours' ||
                  path === 'league/eras' ||
                  path === 'league/records' ||
                  path === 'league/seasons'
                ? 3600000
                : shots ||
                    path === 'league/calendar' ||
                    path === 'league/standings/current' ||
                    path === 'league/standings' ||
                    path === 'league/leaders' ||
                    path === 'league/bracket' ||
                    path === 'league/standings-race' ||
                    path === 'league/team-rankings' ||
                    path === 'league/team-season' ||
                    path.startsWith('league/teams/') ||
                    path.startsWith('players')
                  ? 300000
                  : 60000;

  if (prior) {
    const asof = Date.parse(prior.headers.get('x-nba-asof'));
    if (now - asof < (prior.headers.has('x-final-game') ? 604800000 : ttl))
      return new Response(prior.body, { headers: stamp(asof) });
    if (
      !live &&
      !backup &&
      path !== 'predictions/status' &&
      Number.isFinite(asof) &&
      (!changing || !edgeSnap || asof >= edgeSnap.at)
    )
      backup = new Response(prior.body, { headers: stamp(asof, true) });
  }

  // If no fresh cache hit yet, use precomputed edge snapshot as instant SWR backup.
  if (!backup && edgeSnap && !url.search) {
    const held = await lastShared(env, path);
    if (held && held.at > edgeSnap.at)
      backup = new Response(held.bytes, { headers: stamp(held.at, true) });
  }
  if (!backup && edgeSnap) {
    backup = new Response(edgeSnap.bytes, { headers: stamp(edgeSnap.at, true) });
  }

  const savedBoard =
    board && (!backup || now - Date.parse(backup.headers.get('x-nba-asof')) > 300000)
      ? get(env, 'league/games', ctx, url)
      : null;

  const refreshOrigin = async () => {
    const response = await askOrigin(req, env, path);
    if (
      changing &&
      response.status === 200 &&
      !response.headers.get('content-type')?.includes('application/json')
    )
      return { status: 502 };
    if (
      response.status !== 200 ||
      !response.headers.get('content-type')?.includes('application/json')
    )
      return {
        status: response.status,
        bytes: await response.arrayBuffer(),
        headers: response.headers,
      };
    const bytes = await response.arrayBuffer();
    if (
      changing &&
      !currentSchemas.get(path).safeParse(JSON.parse(new TextDecoder().decode(bytes)))
        .success
    )
      return { status: 502 };
    if (
      path === 'predictions/status' &&
      !JSON.parse(new TextDecoder().decode(bytes)).available
    ) {
      return backup ? { status: 503 } : { status: 200, bytes, headers: privateHeaders };
    }
    if (
      fixedForecast &&
      JSON.parse(new TextDecoder().decode(bytes)).snapshot !== revision
    )
      return { status: 502 };
    const at = Date.now();
    const h = stamp(at);
    if (!url.search) ctx.waitUntil(share(env, path, bytes, at).catch(() => {}));
    if (bytes.byteLength < 3000000) {
      const stored = new Response(bytes, {
        headers: {
          ...h,
          'cache-control':
            'public, max-age=' +
            (live ? 30 : changing ? 86400 : archive || fixed ? 604800 : 86400),
        },
      });
      if (
        bytes.byteLength < 250000 &&
        aboutOneGame(path, url) &&
        finished(path, JSON.parse(new TextDecoder().decode(bytes)))
      )
        stored.headers.set('x-final-game', '1');
      ctx.waitUntil(cache.put(cacheKey, stored).catch(() => {}));
    }
    return { status: 200, bytes, headers: h };
  };
  const refresh = () => refreshOrigin().catch(() => ({ status: 503 }));
  let work;

  if (savedBoard) {
    work = refresh();
    const first = await Promise.race([savedBoard, work]);
    const saved = first?.at ? first : first?.status >= 500 ? await savedBoard : null;
    if (saved && (!backup || saved.at > Date.parse(backup.headers.get('x-nba-asof'))))
      backup = new Response(saved.bytes, { headers: stamp(saved.at, true) });
    if (first?.status === 200)
      return new Response(first.bytes, { headers: first.headers });
  }

  const progressive =
    !live &&
    path !== 'predictions/status' &&
    path !== 'predictions/performance' &&
    (board || current || other || archive || shots || seasons);
  if (progressive && backup) {
    const lockKey = new Request(
      url.origin + '/_swr-lock/' + encodeURIComponent(path + url.search),
    );
    if (!env.ORIGIN_KEY && !env.ORIGIN) return backup;
    const locked = !board && (await cache.match(lockKey).catch(() => null));
    if (!locked) {
      if (!board) {
        ctx.waitUntil(
          cache
            .put(
              lockKey,
              new Response('1', {
                headers: {
                  'cache-control': timely
                    ? 'public, max-age=15'
                    : 'public, max-age=120',
                },
              }),
            )
            .catch(() => {}),
        );
      }
      work ??= refresh();
      ctx.waitUntil(work);
      // Give a quick live origin a chance on the first read, and longer when the saved
      // copy is over ten minutes old. A slow origin continues in the background.
      if (timely) {
        const old = now - Date.parse(backup.headers.get('x-nba-asof')) > 600000;
        let timer;
        const result = await Promise.race([
          work,
          new Promise((resolve) => {
            timer = setTimeout(
              () => resolve(null),
              over || single ? 0 : old ? 2500 : 250,
            );
          }),
        ]);
        clearTimeout(timer);
        if (result?.status === 200 && result.headers?.['x-nba-asof'])
          return new Response(result.bytes, { headers: result.headers });
      }
      if (!current || single) backup.headers.set('x-nba-refresh', '1');
    }
    return backup;
  }

  work ??= refresh();
  let timer;
  const result = await Promise.race([
    work,
    new Promise((resolve) => {
      timer = setTimeout(
        () => resolve(null),
        backup ? 350 : live ? 9000 : patient ? 25000 : 12000,
      );
    }),
  ]);
  clearTimeout(timer);
  if (!result) {
    ctx.waitUntil(work);
    return backup || reply(504);
  }
  if ((result.status >= 500 || result.status === 429) && backup) return backup;
  if (!result.bytes) return reply(result.status);
  return new Response([204, 304].includes(result.status) ? null : result.bytes, {
    status: result.status,
    headers: result.headers,
  });
}

// This small static MP4 needs byte ranges for native browser scrubbing.
async function film(req, env) {
  if (!['GET', 'HEAD'].includes(req.method))
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  const asset = await env.ASSETS.fetch(new Request(req.url));
  if (!asset.ok || !asset.headers.get('content-type')?.startsWith('video/mp4'))
    return asset;
  const headers = new Headers(asset.headers);
  headers.set('Accept-Ranges', 'bytes');
  const range = req.headers.get('range');
  const validator = req.headers.get('if-range');
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range || '');
  if (
    req.method === 'HEAD' ||
    !match ||
    (!match[1] && !match[2]) ||
    (validator &&
      validator !== headers.get('etag') &&
      validator !== headers.get('last-modified'))
  ) {
    return new Response(req.method === 'HEAD' ? null : asset.body, { headers });
  }
  const data = await asset.arrayBuffer();
  const size = data.byteLength;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (start > end)
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': 'bytes */' + size },
    });
  headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(data.slice(start, end + 1), { status: 206, headers });
}

export default {
  fetch(req, env, ctx) {
    if (new URL(req.url).pathname === '/explorer-film.mp4') return film(req, env);
    if (new URL(req.url).pathname.startsWith('/api/')) return read(req, env, ctx);
    return upstream.fetch(req, env);
  },
};
