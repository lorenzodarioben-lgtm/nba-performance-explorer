// Runs after compilation and source-data copying, before Render starts the HTTP process.
// The existing calculations and contract validators remain the authority for every result.
import { gzipSync } from 'node:zlib';
import type {
  PlayerSeasonSlice,
  PlayerGameLine,
} from '../features/league/league-archive.js';
import { createHash } from 'node:crypto';
import { deepStrictEqual } from 'node:assert';
import { writeFileSync, openSync, closeSync, writeSync } from 'node:fs';
import { LeagueService } from '../features/league/league-service.js';
import { LeagueHonours } from '../features/league/league-honours.js';
import { LeagueRecords } from '../features/league/league-records.js';
import {
  DerivedLeagueSchema,
  derivedInputFingerprint,
  derivedRecordQueries,
  loadDerivedLeagueCache,
} from '../features/league/league-derived-cache.js';

const service = new LeagueService();
const honours = new LeagueHonours(service);
const records = new LeagueRecords(service);
await honours.warm();
await records.warm('regular-season');
await records.warm('playoffs');
const data = DerivedLeagueSchema.parse({
  version: 1,
  inputFingerprint: derivedInputFingerprint(),
  honours: honours.honours(),
  records: derivedRecordQueries.map((query) => records.records(query)),
});
const bytes = Buffer.from(JSON.stringify(data));
const target = new URL(
  '../features/league/data/derived-research.json',
  import.meta.url,
);
writeFileSync(target, bytes);
writeFileSync(
  new URL(`${target.href}.sha256`),
  createHash('sha256').update(bytes).digest('hex') + '\n',
);
// Verify the serialized artifact against the original calculators before the build can pass.
const loaded = loadDerivedLeagueCache(target);
if (!loaded) throw new Error('Built league research artifact is missing.');
const withoutServedAt = <T extends { provenance: { servedAt: string } }>(
  result: T,
) => ({
  ...result,
  provenance: { ...result.provenance, servedAt: null },
});
deepStrictEqual(withoutServedAt(loaded.honours()), withoutServedAt(data.honours));
for (const query of derivedRecordQueries)
  deepStrictEqual(
    withoutServedAt(loaded.records(query)),
    withoutServedAt(records.records(query)),
  );
console.log(
  `Built validated league research: ${data.honours.champions.length} champions, ${data.records.length} record queries, ${bytes.length} bytes.`,
);

// Precompute player records and verify a range per season against the original rows.
const archive = service.archive;
for (const entry of archive.index.seasons) {
  const season = entry.season;
  const scopes = archive.seasonGames(season).scopes;
  const file = new URL(
    `../features/league/data/${season}.${entry.gamesSha256}.players`,
    import.meta.url,
  );
  const offsets: Record<string, [number, number, string]> = {};
  const group = (lines: PlayerGameLine[]) => {
    const out = new Map<number, PlayerGameLine[]>();
    for (const l of lines) {
      if (!out.has(l.playerId)) out.set(l.playerId, []);
      out.get(l.playerId)!.push(l);
    }
    return out;
  };
  const reg = group(archive.playerLines(season, 'regular-season'));
  const po = group(archive.playerLines(season, 'playoffs'));
  let start = 0;
  const fd = openSync(file, 'w');
  let first: PlayerSeasonSlice | undefined;
  const players = archive.summary(season).players;
  try {
    for (const { playerId } of players) {
      const rows = reg.get(playerId) ?? [],
        post = po.get(playerId) ?? [];
      const teams = new Set([...rows, ...post].map((l) => l.teamId));
      const slice = {
        reg: rows,
        po: post,
        games: scopes['regular-season'].games.filter(
          (g) => teams.has(g[2]) || teams.has(g[3]),
        ),
        postGames: (scopes.playoffs?.games ?? []).filter(
          (g) => teams.has(g[2]) || teams.has(g[3]),
        ),
      };
      first ??= slice;
      const b = gzipSync(JSON.stringify(slice), { level: 2 });
      if (writeSync(fd, b) !== b.length) throw Error('Truncated player index');
      offsets[playerId] = [
        start,
        b.length,
        createHash('sha256').update(b).digest('hex'),
      ];
      start += b.length;
    }
  } finally {
    closeSync(fd);
  }
  writeFileSync(new URL(file.href + '.json'), JSON.stringify(offsets));
  if (first) deepStrictEqual(archive.playerSeason(season, players[0]!.playerId), first);
}
