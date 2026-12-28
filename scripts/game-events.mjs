import { gzipSync } from 'node:zlib';
import { shotColumns } from '../backend/dist/features/event-archive/shot-row.js';

const pack = (value) =>
  gzipSync(JSON.stringify(value), { level: 2 }).toString('base64');

// Group by game number to stay within the static asset budget. Compress each
// play log separately so a game page need only inflate its own events.
export async function writeGameEvents(events, games, season, writeJson) {
  const table = events.shots(season);
  const buckets = new Map();
  const known = new Set(
    [...games.seasonDates(season).values()].flat().map((g) => g.id.slice(4)),
  );
  const byGame = [];
  for (const [id] of table.header.games) {
    const key = id.slice(0, 5) + '_' + Math.floor(Number(id.slice(5)) / 25);
    if (!buckets.has(key)) buckets.set(key, {});
    buckets.get(key)[id] = { rows: [] };
    byGame.push(buckets.get(key)[id].rows);
  }
  for (let i = 0; i < table.count; i++) {
    const rows = byGame[table.game[i]];
    for (const column of shotColumns) rows.push(table[column][i]);
  }
  for (const [key, bucket] of buckets) {
    for (const [id, entry] of Object.entries(bucket)) {
      if (known.has(id) && events.hasPlays(id)) {
        entry.plays = pack(await games.playByPlay('nba:' + id));
      }
    }
    writeJson('league/events/' + key + '.json', bucket);
  }
}
