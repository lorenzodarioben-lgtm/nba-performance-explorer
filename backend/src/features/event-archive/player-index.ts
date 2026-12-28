// Which seasons each player has recorded shots in, so a player page can link to a chart that
// exists without opening thirty season files.
import { pack, unpack } from './codec.js';
import { EVENT_SCOPES, scopeOfGame } from './event-manifest.js';
import type { ShotTable } from './shot-table.js';

/** Player ID → [season start year, competition number, attempts]. */
export type PlayerIndex = Record<string, [number, number, number][]>;

export function indexPlayers(tables: Iterable<ShotTable>): PlayerIndex {
  const out: PlayerIndex = {};
  for (const t of tables) {
    const year = Number(t.header.season.slice(0, 4));
    const scopes = t.header.games.map((g) => EVENT_SCOPES.indexOf(scopeOfGame(g[0])!));
    const counts = new Uint32Array(t.header.players.length * EVENT_SCOPES.length);
    for (let i = 0; i < t.count; i++)
      counts[t.player[i]! * EVENT_SCOPES.length + scopes[t.game[i]!]!]!++;
    t.header.players.forEach(([id], p) => {
      for (let s = 0; s < EVENT_SCOPES.length; s++) {
        const n = counts[p * EVENT_SCOPES.length + s]!;
        if (n) (out[id] ??= []).push([year, s, n]);
      }
    });
  }
  return out;
}
export const packPlayerIndex = (index: PlayerIndex) =>
  pack(Buffer.from(JSON.stringify(index)));
export const readPlayerIndex = (bytes: Uint8Array) =>
  JSON.parse(unpack(bytes).toString('utf8')) as PlayerIndex;
