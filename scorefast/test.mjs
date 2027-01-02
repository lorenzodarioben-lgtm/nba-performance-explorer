import worker from './preview.mjs';
import assert from 'node:assert/strict';

const map = new Map();
const now = Date.now();
globalThis.caches = {
  default: {
    async match(k) {
      return map.get(k.url)?.clone();
    },
    async put(k, v) {
      map.set(k.url, v);
    },
  },
};
const rev = '01'.repeat(10);
let writes = 0,
  reads = 0;
const env = {
  API: 'https://origin.example',
  ORIGIN_KEY: 'x'.repeat(40),
  PUBLIC: {
    async getWithMetadata(k) {
      reads++;
      if (
        ![
          'predictions/status',
          'predictions/season/' + rev,
          'league/games',
          'league/seasons',
        ].includes(k)
      )
        return {};
      const value = {
        snapshot: rev,
        available: true,
        scenarios: true,
        precise: true,
        warnings: [],
        scheduleChecked: new Date().toISOString(),
      };
      return {
        value: new TextEncoder().encode(JSON.stringify(value)).buffer,
        metadata: { at: now - 90000000, rev },
      };
    },
  },
};
const wait = [];
const req = (p, customEnv = env) =>
  worker.fetch(new Request('https://preview.example/api/' + p), customEnv, {
    waitUntil(p) {
      wait.push(p);
    },
  });
globalThis.fetch = async () => new Response(null, { status: 503 });
for (const p of ['league/games', 'league/seasons', 'predictions/status']) {
  const r = await req(p);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-nba-saved'), '1');
  if (p === 'predictions/status') assert.equal((await r.json()).scenarios, false);
}
assert.equal((await req('health')).status, 503);
assert.equal((await req('predictions/season?snapshot=' + rev)).status, 200);
assert.equal((await req('predictions/season?snapshot=' + rev)).status, 200);
assert.equal(reads, 4);
assert.equal((await req('predictions/season?snapshot=' + 'f'.repeat(20))).status, 503);
globalThis.fetch = async () => {
  writes++;
  return Response.json({ games: ['new'] });
};
// The stored scoreboard is a day old, so a quick origin answers in its place.
const replaced = await req('league/games');
assert.equal(replaced.headers.has('x-nba-saved'), false);
await Promise.all(wait);
assert.deepEqual(await (await req('league/games')).json(), { games: ['new'] });
assert.equal(writes, 1);
await req('predictions/scenarios/123');
await req('predictions/scenarios/123');
assert.equal(writes, 3);

// Edge static asset tests: immutable historical & teams routes avoid origin completely,
// while current-season snapshots serve immediately with background refresh.
const assets = {
  '/edge-data/meta.json': JSON.stringify({ buildHash: 'test' }),
  '/edge-data/teams/index.json': JSON.stringify({
    teams: [
      { id: 'nba:1610612738', name: 'Boston Celtics', abbreviation: 'BOS' },
      { id: 'nba:1610612747', name: 'Los Angeles Lakers', abbreviation: 'LAL' },
    ],
  }),
  '/edge-data/league/standings/2023-24.json': JSON.stringify({ season: '2023-24' }),
  '/edge-data/league/standings/current.json': JSON.stringify({ season: '2026-27' }),
  '/score-days/2016-06.json': JSON.stringify({
    '2016-06-19': {
      date: '2016-06-19',
      games: [{ status: 'final' }],
      provenance: { retrievedAt: '2026-10-01T00:00:00.000Z' },
    },
  }),
  '/score-days/2026-12.json': JSON.stringify({
    '2026-12-31': {
      date: '2026-12-31',
      games: [
        {
          status: 'scheduled',
          home: { team: { id: 'nba:1610612738' } },
          away: { team: { id: 'nba:1610612747' } },
        },
      ],
      provenance: { retrievedAt: '2026-12-27T00:00:00.000Z' },
    },
  }),
  '/edge-data/league/all-dates.json': JSON.stringify([
    '2024-06-17',
    '2024-10-22',
    '2026-12-23',
    '2026-12-25',
    '2026-12-31',
  ]),
  '/edge-data/league/player-index.json': JSON.stringify([
    { id: '2544', n: 'LeBron James', f: '2003-04', l: '2026-27' },
  ]),
  '/edge-data/players/search-index.json': JSON.stringify([
    {
      id: '2544',
      fullName: 'LeBron James',
      team: { abbreviation: 'LAL' },
      position: 'F',
      active: 1,
      pts: 25,
    },
  ]),
  '/edge-data/league/series/2023-24.json': JSON.stringify({
    '2023-24-r4-BOS-DAL': {
      season: '2023-24',
      series: {
        id: '2023-24-r4-BOS-DAL',
        round: 4,
        teams: [{ abbreviation: 'BOS' }, { abbreviation: 'DAL' }],
      },
    },
  }),
  '/edge-data/league/teams/nba_1610612754__2014-15.json': JSON.stringify({
    season: '2014-15',
    team: { id: 'nba:1610612754' },
  }),
  '/edge-data/league/team-season/nba_1610612754__2014-15.json': JSON.stringify({
    season: '2014-15',
    team: { id: 'nba:1610612754' },
  }),
  '/edge-data/shots/dir/2017-18__regular-season.json': JSON.stringify({
    season: '2017-18',
    scope: 'regular-season',
    gamesListed: false,
    games: [],
    allGames: [
      [
        'nba:0021700001',
        '2017-10-17',
        'CLE',
        'BOS',
        'nba:1610612739',
        'nba:1610612738',
        171,
      ],
      [
        'nba:0021700002',
        '2017-10-17',
        'GSW',
        'HOU',
        'nba:1610612744',
        'nba:1610612745',
        177,
      ],
    ],
  }),
  '/edge-data/shots/box/2017-18__2__0.json': JSON.stringify({
    source: { title: 'NBA.com shot charts' },
    baseProv: { source: 'nba-stats', scope: 'regular-season', isLive: false },
    games: {
      'nba:0021700001': {
        gameId: 'nba:0021700001',
        minAttempts: 1,
        players: [
          {
            playerId: '2544',
            attempts: 19,
            threeAttempts: 5,
            fgPercentage: 0.63,
            threePercentage: 0.2,
            efgPercentage: 0.66,
          },
          {
            playerId: '999',
            attempts: 2,
            threeAttempts: 1,
            fgPercentage: 0.5,
            threePercentage: 0,
            efgPercentage: 0.5,
          },
        ],
        teams: [
          {
            attempts: 83,
            threeAttempts: 22,
            fgPercentage: 0.45,
            threePercentage: 0.22,
            efgPercentage: 0.48,
          },
        ],
        _cov: 'Field goals from recorded shots.',
        _w0: 'Every player’s attempts equal the box score.',
      },
    },
  }),
  '/edge-data/league/distribution/2026-27__regular-season__points.json': JSON.stringify(
    {
      query: { season: '2026-27', scope: 'regular-season', metric: 'points' },
      marker: null,
      profile: [],
    },
  ),
  '/edge-data/league/dist-players/2026-27__regular-season.json': JSON.stringify({
    cats: [['points', 'Points per game', 250]],
    players: { 2544: { n: 'LeBron James', p: [[25.1, 95.2, 12]] } },
  }),
  '/edge-data/players/profile-shards/144.json': JSON.stringify({
    2544: { id: '2544', fullName: 'LeBron James' },
  }),
  '/edge-data/players/career-shards/144.json': JSON.stringify({
    2544: {
      reg: [
        {
          playerId: '2544',
          season: '2025-26',
          gamesPlayed: 70,
          minutes: 2450,
          points: 1750,
          rebounds: 560,
          assists: 560,
          turnovers: 210,
          fieldGoalsMade: 650,
          fieldGoalsAttempted: 1250,
          threesMade: 150,
          threesAttempted: 380,
          freeThrowsMade: 300,
          freeThrowsAttempted: 380,
        },
      ],
      regStints: [
        {
          season: '2025-26',
          teamId: '1610612747',
          teamAbbreviation: 'LAL',
          gamesPlayed: 70,
        },
      ],
      po: [],
      poStints: [],
    },
  }),
  '/edge-data/history/draft-all.json': JSON.stringify({
    year: 2023,
    total: 2,
    selections: [
      {
        pick: 1,
        round: 1,
        name: 'Victor Wembanyama',
        listedTeam: { id: 'nba:1610612759' },
        schoolClub: 'Metropolitans 92',
      },
      {
        pick: 31,
        round: 2,
        name: 'James Nnaji',
        listedTeam: { id: 'nba:1610612765' },
        schoolClub: 'Barcelona',
      },
    ],
  }),
  '/edge-data/current/version.json': JSON.stringify({
    games: 'edge.1',
    rosters: 'edge.1',
    photos: 'v1',
  }),
};
const edgeEnv = {
  ...env,
  ASSETS: {
    async fetch(r) {
      const body = assets[new URL(r.url).pathname];
      // Simulate Cloudflare SPA fallback returning 200 text/html for missing paths!
      return body
        ? new Response(body, {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        : new Response('<!doctype html><html></html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          });
    },
  },
};
const beforeEdge = writes;
const teamsAll = await req('teams', edgeEnv);
assert.equal(teamsAll.status, 200);
assert.equal(teamsAll.headers.get('x-nba-saved'), null);
assert.equal((await teamsAll.json()).teams.length, 2);

const teamsBos = await req('teams?search=celtics', edgeEnv);
assert.equal((await teamsBos.json()).teams.length, 1);

const histStand = await req('league/standings?season=2023-24', edgeEnv);
assert.equal((await histStand.json()).season, '2023-24');
assert.match(histStand.headers.get('cache-control') || '', /max-age=86400/);

const histDay = await req('league/games?date=2016-06-19', edgeEnv);
assert.equal((await histDay.json()).date, '2016-06-19');

// Offseason date (missing month JSON hits SPA HTML fallback) must NOT 500; returns valid empty day!
const offDay = await req('league/games?date=2024-07-04', edgeEnv);
assert.equal(offDay.status, 200);
const offDayBody = await offDay.json();
assert.equal(offDayBody.games.length, 0);
assert.equal(offDayBody.previousDate, '2024-06-17');
assert.equal(offDayBody.nextDate, '2024-10-22');

const offCal = await req('league/calendar?month=2024-07', edgeEnv);
assert.equal(offCal.status, 200);
assert.equal((await offCal.json()).days.length, 0);

const histCal = await req('league/calendar?month=2016-06', edgeEnv);
const histCalBody = await histCal.json();
assert.equal(histCalBody.month, '2016-06');
assert.equal(histCalBody.days[0].games, 1);
assert.equal(writes, beforeEdge, 'Immutable edge requests must not hit origin');

// Scheduled future date (Dec 31) and player search work at edge immediately!
const dec31 = await req('league/games?date=2026-12-31', edgeEnv);
assert.equal(dec31.status, 200);
assert.equal((await dec31.json()).games.length, 1);

const searchGlobal = await req('players?search=lebron', edgeEnv);
assert.equal(searchGlobal.status, 200);
assert.equal((await searchGlobal.json()).players[0].id, '2544');

const searchArchive = await req('league/player-search?q=lebron', edgeEnv);
assert.equal(searchArchive.status, 200);
assert.equal((await searchArchive.json()).results[0].playerId, '2544');

// Current standings returns instant SWR backup and refreshes origin in background.
wait.length = 0;
const curStand = await req('league/standings/current', edgeEnv);
assert.equal(curStand.status, 200);
assert.equal(curStand.headers.get('x-nba-saved'), '1');
assert.equal(curStand.headers.get('x-nba-refresh'), '1');
assert.equal((await curStand.json()).season, '2026-27');
await Promise.all(wait);
assert.equal(writes > beforeEdge, true);

// Non-forecast static routes must not fail snapshot verification.
const histSeasons = await req('history/seasons?year=1996', edgeEnv);
assert.equal(histSeasons.status, 200);

// Round 3 comprehensive edge tests: series film room, historical team seasons, shot directory/box,
// distribution with player marker, dynamic career analysis, draft filters, and current/version.
const legacySeries = await req('league/series/r4-BOS-DAL', edgeEnv);
assert.equal(legacySeries.status, 200);
assert.equal((await legacySeries.json()).series.id, '2023-24-r4-BOS-DAL');

const pacers2015 = await req('league/teams/nba%3A1610612754?season=2014-15', edgeEnv);
assert.equal(pacers2015.status, 200);
assert.equal((await pacers2015.json()).season, '2014-15');

const pacersSeason2015 = await req(
  'league/team-season?team=nba%3A1610612754&season=2014-15',
  edgeEnv,
);
assert.equal(pacersSeason2015.status, 200);
assert.equal((await pacersSeason2015.json()).season, '2014-15');

const shotDirTeam = await req(
  'shots/directory?season=2017-18&scope=regular-season&team=nba%3A1610612738',
  edgeEnv,
);
assert.equal(shotDirTeam.status, 200);
const shotDirBody = await shotDirTeam.json();
assert.equal(shotDirBody.gamesListed, true);
assert.equal(shotDirBody.games.length, 1);
assert.equal(shotDirBody.games[0].id, 'nba:0021700001');

const shotBoxMin5 = await req('shots/box?game=nba%3A0021700001&minAttempts=5', edgeEnv);
assert.equal(shotBoxMin5.status, 200);
const shotBoxBody = await shotBoxMin5.json();
assert.equal(shotBoxBody.minAttempts, 5);
assert.equal(shotBoxBody.players[0].fgPercentage, 0.63);
assert.equal(shotBoxBody.players[1].fgPercentage, null);

const distPlayer = await req(
  'league/distribution?season=2026-27&metric=points&player=2544',
  edgeEnv,
);
assert.equal(distPlayer.status, 200);
const distBody = await distPlayer.json();
assert.equal(distBody.marker.rank, 12);
assert.equal(distBody.profile[0].percentile, 95.2);

const careerTs = await req(
  'players/2544/career?metric=trueShooting&minGames=1&scope=regular-season',
  edgeEnv,
);
assert.equal(careerTs.status, 200);
const careerBody = await careerTs.json();
assert.equal(careerBody.status, 'available');
assert.equal(careerBody.seasons[0].teams[0].teamId, 'nba:1610612747');
assert.equal(careerBody.seasons[0].teams[0].abbreviation, 'LAL');
assert.equal(careerBody.peak.metric, 'trueShooting');

const draftR2 = await req('history/draft?round=2', edgeEnv);
assert.equal(draftR2.status, 200);
assert.equal((await draftR2.json()).selections.length, 1);

const curVer = await req('current/version', edgeEnv);
assert.equal(curVer.status, 200);
assert.equal((await curVer.json()).photos, 'v1');

const scopeComp = await req('players/2544/season-scopes?season=2025-26', edgeEnv);
assert.equal(scopeComp.status, 200);
const scopeBody = await scopeComp.json();
assert.equal(scopeBody.rows.length, 2);
assert.equal(scopeBody.rows[0].status, 'available');
assert.equal(scopeBody.rows[1].status, 'season-unavailable');

const edgeHealth = await req('health', edgeEnv);
assert.equal(edgeHealth.status, 200);
assert.equal((await edgeHealth.json()).status, 'ok');

// Round 4 edge tests: retired player / historical game current fallbacks, compare/cohort,
// dynamic leaders pool, team-rankings pool, and /large portrait fallback.
// The origin is down here: a healthy one would answer these itself.
globalThis.fetch = async () => new Response(null, { status: 503 });
const retiredNow = await req('current/players/893', edgeEnv);
assert.equal(retiredNow.status, 200);
assert.equal((await retiredNow.json()).recorded, false);

const oldGameNow = await req('current/games/nba%3A0042500405', edgeEnv);
assert.equal(oldGameNow.status, 200);
assert.equal((await oldGameNow.json()).recorded, false);

console.log('Outage, cache isolation, refresh, edge-data and scenario bypass passed');

// Migration regressions. These cases returned an HTML shell and then a 503.
const { default: redirect } = await import('./redirect-6c.mjs');
const legacy = await redirect.fetch(
  new Request(
    'https://nba-explorer-6c.lorenzodarioben.workers.dev/games?team=nba%3A1610612744&date=2026-12-16',
  ),
  {},
);
assert.equal(legacy.status, 301);
assert.equal(
  legacy.headers.get('location'),
  'https://nba-explorer.lorenzodarioben.workers.dev/games?team=nba%3A1610612744&date=2026-12-16',
);
const offline = { ASSETS: edgeEnv.ASSETS };
assets['/edge-data/wiki/game-details-2024.json'] = JSON.stringify({
  'nba:0042300405': { game: { id: 'nba:0042300405' } },
});
assets['/edge-data/players/game-research-shards/44.json'] = JSON.stringify({
  2544: { season: '2026-27' },
  '2544:2023-24': { season: '2023-24' },
});
assets['/edge-data/league/lineups/2000-01__nba_1610612747__playoffs.json'] =
  JSON.stringify({
    scope: 'playoffs',
    lineups: [{ ratings: { minutes: 12 } }, { ratings: { minutes: 3 } }],
  });
const recorded = await req('games/nba%3A0042300405?season=2023-24', offline);
assert.equal((await recorded.json()).game.id, 'nba:0042300405');
const history = await req('players/2544/game-research?season=2023-24', offline);
assert.equal((await history.json()).season, '2023-24');
const playoff = await req(
  'league/lineups?season=2000-01&team=nba%3A1610612747&scope=playoffs&minMinutes=10',
  offline,
);
assert.equal((await playoff.json()).lineups.length, 1);
const scheduled = 'nba:0022600458';
assets['/edge-data/league/scheduled-dates.json'] = JSON.stringify({
  [scheduled]: '2026-12-31',
});
assets['/score-days/2026-12.json'] = JSON.stringify({
  '2026-12-31': { games: [{ id: scheduled, status: 'scheduled' }], provenance: {} },
});
const upcoming = await req('league/games/' + encodeURIComponent(scheduled), offline);
assert.equal((await upcoming.json()).game.id, scheduled);
assert.equal(upcoming.headers.has('x-nba-refresh'), false);

// With an unavailable origin, repeated reads during the lock must not start
// another network request, even when the first revalidation already failed.
assets['/edge-data/league/pending.json'] = JSON.stringify({ games: [] });
let refreshes = 0;
globalThis.fetch = async () => {
  refreshes++;
  return new Response(null, { status: 503 });
};
await req('league/pending', edgeEnv);
await Promise.all(wait);
await req('league/pending', edgeEnv);
assert.equal(refreshes, 1);
console.log('Address migration, offline links and refresh locking passed');

const movie = (range, method = 'GET') =>
  worker.fetch(
    new Request('https://local.test/explorer-film.mp4', {
      method,
      headers: range ? { range } : {},
    }),
    {
      ASSETS: {
        fetch: async () =>
          new Response('0123456789', { headers: { 'content-type': 'video/mp4' } }),
      },
    },
  );
for (const [range, status, expected] of [
  [null, 200, '0123456789'],
  ['bytes=2-4', 206, '234'],
  ['bytes=-2', 206, '89'],
  ['bytes=8-', 206, '89'],
  ['bytes=10-', 416, ''],
  ['bytes=8-6', 416, ''],
]) {
  const response = await movie(range);
  assert.equal(response.status, status);
  assert.equal(await response.text(), expected);
}
assert.equal((await movie('bytes=2-4')).headers.get('content-range'), 'bytes 2-4/10');
assert.equal((await movie(null, 'HEAD')).headers.get('accept-ranges'), 'bytes');
console.log('Video range checks passed');
