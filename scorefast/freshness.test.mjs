import assert from 'node:assert/strict';
import worker from './preview.mjs';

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
console.log(
  'Edge recovery, saved timestamp, cache lifetime, refresh lock, missing origin and private binding checks passed',
);
