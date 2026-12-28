import assert from 'node:assert/strict';
import { EventArchive } from '../backend/dist/features/event-archive/event-archive.js';
import { LeagueArchive } from '../backend/dist/features/league/league-archive.js';
import { ShotArchiveProvider } from '../backend/dist/features/shot-archive/shot-provider.js';
import { ShotQuerySchema } from '@nba-performance-explorer/contracts';
import { writePlayerShots } from '../scripts/player-shots.mjs';
import { playerShots } from './player-shots.mjs';

const events = new EventArchive();
const league = new LeagueArchive();
await league.readSummaries();
const provider = new ShotArchiveProvider(events, league);
const files = new Map();
for (const season of ['2009-10', '2012-13', '2015-16', '2017-18', '2023-24']) {
  writePlayerShots(events, provider, season, (name, data) =>
    files.set('/edge-data/' + name, JSON.stringify(data)),
  );
}
const load = (path) => JSON.parse(files.get(path) ?? 'null');
for (const search of [
  'players=201939,201935',
  'players=201939,2544&region=-8,-6,8,8',
  'players=201939&season=2015-16&scope=regular-season&type=3PT',
  'season=2009-10&scope=regular-season&players=2544&vs=2544:2012-13:regular-season',
  'players=2544&scope=regular-season&season=2023-24&page=2&result=made',
]) {
  const params = new URLSearchParams(search);
  const actual = await playerShots(params, load);
  const expected = await provider.analyze(
    ShotQuerySchema.parse(Object.fromEntries(params)),
  );
  actual.provenance.servedAt = expected.provenance.servedAt;
  assert.deepEqual(actual, expected, search);
}
assert.equal(
  await playerShots(new URLSearchParams('players=2544&players=201939'), load),
  null,
);
console.log(
  'Shot comparisons, filters, paging and cross-season results match the API.',
);
