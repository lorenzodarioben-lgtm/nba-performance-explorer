import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from './preview.mjs';

const samplePlays = JSON.parse(
  readFileSync(new URL('play-by-play-sample.json', import.meta.url), 'utf8'),
);

const origin = 'https://unit.example';
const local = new Map(),
  tasks = [];
globalThis.caches = {
  default: {
    async match(key) {
      return local.get(key.url)?.clone();
    },
    async put(key, value) {
      local.set(key.url, value.clone());
    },
  },
};
const ctx = {
  waitUntil(t) {
    tasks.push(t);
  },
};
const env = {
  ORIGIN_KEY: 'x'.repeat(40),
  API: 'https://origin.example',
  ASSETS: {
    async fetch() {
      return Response.json({ games: 'edge.3', rosters: 'edge.1', photos: 'v1' });
    },
  },
};
const read = (path, settings = env) =>
  worker.fetch(new Request(origin + '/api/' + path), settings, ctx);
const finish = async () => {
  while (tasks.length) await Promise.all(tasks.splice(0));
};
let calls = 0;
globalThis.fetch = async () => {
  calls++;
  return Response.json({ games: 'latest', rosters: 'roster', photos: 'version' });
};
const missing = await read('current/version', { ...env, ORIGIN_KEY: '' });
assert.equal(missing.headers.get('x-nba-saved'), '1');
assert.equal(calls, 0);
const initial = await read('current/version');
await finish();
assert.equal((await initial.json()).games, 'latest');
assert.equal((await (await read('current/version')).json()).games, 'latest');
assert.equal(calls, 1);
const key = origin + '/api/current/version';
const cached = local.get(key);
assert.match(cached.headers.get('cache-control'), /max-age=86400/);
cached.headers.set('x-nba-asof', new Date(Date.now() - 75000).toISOString());
local.delete(origin + '/_swr-lock/current%2Fversion');
globalThis.fetch = async () => new Response(null, { status: 503 });
const saved = await read('current/version');
assert.equal(saved.headers.get('x-nba-saved'), '1');
assert.equal((await saved.json()).games, 'latest');
await finish();
const lock = local.get(origin + '/_swr-lock/current%2Fversion');
assert.match(lock.headers.get('cache-control'), /max-age=15$/);
local.clear();
globalThis.fetch = async () =>
  Response.json({
    season: '2026-27',
    asOf: '2026-12-31',
    current: null,
    statLeaders: [],
    conferenceLeaders: [],
    recent: [],
    upcoming: [],
    provenance: {
      source: 'nba-stats',
      mode: 'committed-snapshot',
      servedAt: new Date().toISOString(),
      retrievedAt: null,
      sourceUpdatedAt: null,
      coverage: 'Offline test',
      warnings: [],
    },
  });
const recovered = await read('league/snapshot');
assert.equal((await recovered.json()).asOf, '2026-12-31');
assert.equal(recovered.headers.has('x-nba-saved'), false);
await finish();

// Without its own key the site asks the Worker that holds one, and never the origin directly.
local.clear();
globalThis.fetch = async () =>
  assert.fail('the public Worker must not call the origin');
let asked = 0;
const bound = {
  ...env,
  ORIGIN_KEY: undefined,
  ORIGIN: {
    async fetch(req) {
      asked++;
      assert.equal(new URL(req.url).pathname, '/api/current/version');
      return Response.json({ games: 'bound', rosters: 'roster', photos: 'version' });
    },
  },
};
const viaBinding = await read('current/version', bound);
assert.equal((await viaBinding.json()).games, 'bound');
assert.equal(viaBinding.headers.has('x-nba-saved'), false);
assert.equal(asked, 1);
await finish();

// An origin slower than the wait still leaves the visitor with the saved copy and its label.
local.clear();
let release;
const slow = {
  ...bound,
  ORIGIN: { fetch: () => new Promise((resolve) => (release = resolve)) },
};
const waited = await read('current/version', slow);
assert.equal(waited.headers.get('x-nba-saved'), '1');
assert.equal((await waited.json()).games, 'edge.3');
release(Response.json({ games: 'late', rosters: 'roster', photos: 'version' }));
await finish();
assert.equal((await (await read('current/version', slow)).json()).games, 'late');

// A failed or slow main server hands scores, and only scores, to the second one.
const day = (status, age = 0) => ({
  date: '2027-01-01',
  games: [],
  previousDate: null,
  nextDate: null,
  performers: [],
  coverage: status,
  provenance: {
    source: 'nba-stats',
    mode: 'live',
    servedAt: new Date().toISOString(),
    retrievedAt: new Date(Date.now() - age).toISOString(),
    sourceUpdatedAt: null,
    coverage: 'Offline test',
    warnings: [],
  },
});
const scores = (ORIGIN) => ({
  ORIGIN: { fetch: ORIGIN },
  SCORES_BACKUP: 'https://second.example',
});
const hosts = [];
let spare = day('second');
globalThis.fetch = async (url) => {
  hosts.push(String(url));
  return Response.json(spare);
};
const board = async (origin) => {
  local.clear();
  const r = await read('league/games?date=2027-01-01', scores(origin));
  const text = await r.text();
  await finish();
  return r.status === 200 ? JSON.parse(text).coverage : r.status;
};
assert.equal(await board(async () => Response.json(day('main'))), 'main');
assert.deepEqual(hosts, []);
const down = async () => new Response(null, { status: 503 });
assert.equal(await board(down), 'second');
assert.deepEqual(hosts, ['https://second.example/api/league/games?date=2027-01-01']);
assert.equal(
  await board(
    () => new Promise((r) => setTimeout(r, 1500, Response.json(day('main')))),
  ),
  'second',
);
spare = day('old', 3600000);
assert.equal(await board(down), 503);
spare = { games: 'not a scoreboard' };
assert.equal(await board(down), 503);

// A finished game's plays come from the second server too, even when the first says 404, and
// are then kept: the same request a day later asks nobody.
const team = (id) => ({ id: 'nba:' + id, abbreviation: 'AAA', name: 'Team ' + id });
const plays = (complete) => ({
  ...JSON.parse(JSON.stringify(samplePlays)),
  complete,
  home: team(1),
  away: team(2),
  provenance: {
    ...samplePlays.provenance,
    retrievedAt: new Date(Date.now() - 3600000).toISOString(),
  },
});
const pbp = 'league/games/nba%3A0022609999/play-by-play';
const unreachable = async () =>
  Response.json({ error: { code: 'X', message: 'x', status: 404 } }, { status: 404 });
local.clear();
spare = plays(false);
assert.equal((await read(pbp, scores(unreachable))).status, 404);
await finish();
spare = plays(true);
assert.equal((await read(pbp, scores(unreachable))).status, 200);
await finish();
const kept = local.get(origin + '/api/' + pbp);
assert.equal(kept.headers.get('x-final-game'), '1');
kept.headers.set('x-nba-asof', new Date(Date.now() - 86400000).toISOString());
hosts.length = 0;
assert.equal((await read(pbp, scores(unreachable))).status, 200);
assert.deepEqual(hosts, []);

hosts.length = 0;
local.clear();
await read('current/overview', scores(down));
await finish();
assert.deepEqual(hosts, []);

// One region's good answer is the next region's fallback, without a write for every visit.
const kv = new Map();
let puts = 0;
const PUBLIC = {
  async getWithMetadata(key) {
    return kv.get(key) ?? { value: null, metadata: null };
  },
  async put(key, value, { metadata }) {
    puts++;
    kv.set(key, { value, metadata });
  },
};
const overview = (date) => ({
  recorded: true,
  replay: null,
  date,
  games: [],
  changes: [],
  moves: [],
  feeds: {
    report: { state: 'current', checkedAt: null, publishedAt: null },
    moves: { state: 'current', checkedAt: null, publishedAt: null },
  },
  servedAt: new Date().toISOString(),
});
const region = async (origin) => {
  local.clear();
  const r = await read('current/overview', {
    ...env,
    ...scores(origin),
    ORIGIN_KEY: '',
    PUBLIC,
  });
  await finish();
  return { saved: r.headers.get('x-nba-saved'), body: await r.json() };
};
const good = async () => Response.json(overview('2027-01-02'));
assert.equal((await region(good)).body.date, '2027-01-02');
await region(good);
assert.equal(puts, 1);
const elsewhere = await region(down);
assert.equal(elsewhere.saved, '1');
assert.equal(elsewhere.body.date, '2027-01-02');

// An address with nothing behind it is answered at once, without asking anyone.
local.clear();
const silent = async () => assert.fail('an unknown address must not reach the server');
for (const [path, code] of [
  ['teams/nba%3A1610699999', 'TEAM_NOT_FOUND'],
  ['players/99999999999', 'PLAYER_NOT_FOUND'],
  ['league/games/nba%3A0022699999', 'LEAGUE_GAME_UNKNOWN'],
]) {
  const r = await read(path, {
    ...env,
    ORIGIN_KEY: undefined,
    ...scores(silent),
  });
  assert.equal(r.status, 404, path);
  assert.equal((await r.json()).error.code, code);
}

// Files saved with the site stand in for the folder the real one is published with.
const files = (saved) => ({
  async fetch(request) {
    const body = saved[new URL(request.url).pathname];
    return body ? Response.json(body) : new Response('', { status: 404 });
  },
});
const never = () => new Promise(() => {});

// One player's news is shown from the saved copy straight away, and the page asks again.
local.clear();
let began = Date.now();
const news = await read('current/players/201939', {
  ...env,
  ORIGIN_KEY: undefined,
  ...scores(never),
  ASSETS: files({
    '/edge-data/current/players-shards/19.json': { 201939: { playerId: '201939' } },
  }),
});
assert.equal((await news.json()).playerId, '201939');
assert.equal(news.headers.get('x-nba-refresh'), '1');
assert.ok(Date.now() - began < 200, 'the saved copy must not wait for the server');
tasks.length = 0;

// The saved home snapshot lists the games still to come, not the ones since played.
const hour = 3600000;
const soon = (id, at) => ({
  id,
  status: 'scheduled',
  startTimeUtc: new Date(Date.now() + at).toISOString(),
});
const month = new Date().toISOString().slice(0, 7);
local.clear();
const snap = await read('league/snapshot', {
  ...env,
  ORIGIN_KEY: '',
  ASSETS: files({
    '/edge-data/league/snapshot.json': { upcoming: [soon('gone', -5 * hour)] },
    [`/score-days/${month}.json`]: {
      a: { games: [soon('later', 2 * hour), soon('gone', -5 * hour)] },
      b: { games: [soon('next', hour)] },
    },
  }),
});
assert.deepEqual(
  (await snap.json()).upcoming.map((g) => g.id),
  ['next', 'later'],
);

// A forecast on hold reopens its last finished revision from its stored parts.
const rev = 'a'.repeat(20);
const meta = { snapshot: rev, generated: '2027-01-01T00:00:00.000Z', warnings: [] };
const store = (key, value) =>
  kv.set(key, {
    value: new TextEncoder().encode(JSON.stringify(value)).buffer,
    metadata: { at: Date.now(), rev: value.snapshot },
  });
store('predictions/context/' + rev, {
  ...meta,
  cutoff: meta.generated,
  through: '2026-12-31',
  records: { 1: { w: 2, l: 1 }, 2: { w: 1, l: 2 } },
  schedule: [{}, {}],
});
store('predictions/status', { ...meta, snapshot: 'b'.repeat(20), coherent: rev });
local.clear();
const held = await read('predictions/status?snapshot=' + rev, {
  ...env,
  ORIGIN_KEY: undefined,
  ...scores(never),
  PUBLIC,
});
const heldBody = await held.json();
assert.equal(held.status, 200);
assert.equal(heldBody.snapshot, rev);
assert.equal(heldBody.available, true);
assert.deepEqual(heldBody.warnings, ['Historical revision']);
assert.equal(heldBody.reconciliation.accepted, 3);
assert.equal(heldBody.reconciliation.future, 2);

console.log(
  'Edge recovery, saved timestamp, cache lifetime, refresh lock, missing origin and private binding checks passed',
);
