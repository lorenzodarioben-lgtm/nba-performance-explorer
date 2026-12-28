// Isolated dated revalidation. No production journal, clock or pointer writes.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { predictionRouter } from '../backend/build-5d/predictions.js';
import { CurrentStore } from '../backend/build-5d/features/current/current-store.js';
import { CurrentSync } from '../backend/build-5d/features/current/current-sync.js';
const D = 'ml/work/5d/',
  live = D + 'live/',
  root = fs.mkdtempSync(D + 'clock-') + '/';
const json = (p) => JSON.parse(fs.readFileSync(p));
const ptr = json(live + 'latest.json');
const first = ptr.history[0],
  initial = json(live + first + '/bundle.json');
fs.mkdirSync(root + first);
fs.copyFileSync(live + first + '/bundle.json', root + first + '/bundle.json');
const path = root + 'latest.json';
function pointer(checked) {
  fs.writeFileSync(
    path,
    JSON.stringify({
      snapshot: first,
      history: [first],
      hashes: { [first]: ptr.hashes[first] },
      checked,
    }),
  );
}
Object.assign(process.env, {
  NBA_5D: '1',
  NBA_SCENARIOS: 'true',
  NBA_PREDICTIONS_DIR: root,
  NBA_PREDICTIONS_PYTHON: 'disabled-in-isolation',
});
const real = Date.now;
const app = express().use(express.json()).use(predictionRouter());
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const api = 'http://127.0.0.1:' + server.address().port;
const results = [];
try {
  const check = async (clock, stale) => {
    Date.now = () => clock;
    const s = await (await fetch(api + '/status')).json();
    const view = await fetch(api + '/games/0022600012');
    assert.equal(view.status, 200);
    assert.equal(s.stale, stale);
    const row = {
      clock: new Date(clock).toISOString(),
      checked: s.scheduleChecked,
      stale,
      warnings: s.warnings,
      read: view.status,
    };
    if (stale) {
      const res = await fetch(api + '/scenarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          snapshot: first,
          effective: s.cutoff,
          kind: 'out',
          player: '203999',
          games: 10,
        }),
      });
      assert.equal(res.status, 409);
      row.newScenario = res.status;
    }
    results.push(row);
  };
  const old = initial.reconciliation.schedule.checkedAt;
  pointer(old);
  await check(Date.parse(initial.generated) + 1000, false);
  await check(Date.parse(old) + 7200001, true);
  const current = root + 'current';
  fs.mkdirSync(current);
  for (const f of ['state.json', 'schedule-2026-27.jsonl'])
    fs.copyFileSync(D + 'source/current/' + f, current + '/' + f);
  const store = new CurrentStore(current);
  store.sync();
  const feed = store.feed('schedule');
  const games = Array.from(store.schedule.values(), (g) => ({
    gameId: g.id,
    homeTeam: { teamId: g.home },
    awayTeam: { teamId: g.away },
    gameDateEst: g.date,
    gameDateTimeUTC: g.tip,
    gameStatusText: 'Scheduled',
    gameStatus: 1,
  }));
  const now = Date.parse(feed.checkedAt);
  const value = { leagueSchedule: { seasonYear: '2026-27', gameDates: [{ games }] } };
  const errors = [];
  for (const bad of [
    {},
    { leagueSchedule: { ...value.leagueSchedule, gameDates: [] } },
    { leagueSchedule: { ...value.leagueSchedule, seasonYear: '2027-28' } },
    value,
    {
      leagueSchedule: {
        ...value.leagueSchedule,
        gameDates: [{ games: games.slice(0, 100) }],
      },
    },
  ]) {
    const sync = new CurrentSync({
      store,
      now: () => now + 1,
      schedule: async () => ({
        value: bad,
        sourceUpdatedAt: bad === value ? old : feed.publishedAt,
      }),
    });
    const result = await sync.run('schedule');
    assert(!result.ok);
    assert.equal(store.feed('schedule').checkedAt, feed.checkedAt);
    errors.push(result.note);
  }
  // The two dated checks really occurred against the same unchanged schedule.
  assert.equal(feed.changedAt, initial.reconciliation.schedule.changedAt);
  pointer(feed.checkedAt);
  await check(now + 1000, false);
  fs.writeFileSync(D + 'recovery.json', JSON.stringify({ results, errors }, null, 2));
  console.log(results, errors);
} finally {
  Date.now = real;
  server.close();
}
