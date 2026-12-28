import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
const api = 'http://127.0.0.1:5317/api/predictions';
async function read(route, status = 200, body) {
  const res = await fetch(
    api + route,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {},
  );
  assert.equal(res.status, status);
  return res.json();
}
const s = await read('/status');
assert.equal(s.paths, 10000);
const req = {
  snapshot: s.snapshot,
  effective: s.cutoff,
  kind: 'streak',
  team: 'CLE',
  games: 5,
};
await read('/scenarios', 400, { ...req, games: 100000 });
await read('/scenarios', 409, { ...req, snapshot: '0'.repeat(20) });
await read('/teams/ZZZ', 404);
const job = await read('/scenarios', 202, req);
assert.equal((await read('/scenarios', 202, req)).id, job.id);
const times = {};
for (const route of [
  '/status',
  '/season',
  '/teams/CLE',
  '/games/0022600012',
  '/slate?date=2026-12-25',
  '/postseason?team=CLE',
  '/performance',
]) {
  const rows = [];
  for (let i = 0; i <= 20; i++) {
    const start = performance.now();
    const data = await read(route);
    const ms = performance.now() - start;
    assert.equal(data.snapshot, s.snapshot);
    if (i) rows.push(ms);
  }
  rows.sort((a, b) => a - b);
  times[route] = { median: rows[10], p95: rows[18] };
}
console.log(times);
writeFileSync('ml/work/5b/latency.json', JSON.stringify(times));
