// One season of lineup stints: each unbroken stretch with the same ten players on the floor.
import { ByteReader, ByteWriter, joinFile, pack, splitFile, unpack } from './codec.js';

export interface Stint {
  gameId: string;
  period: number;
  /** Tenths of a second from the opening tip. */
  start: number;
  tenths: number;
  /** Five player IDs a side, ascending. */
  home: number[];
  away: number[];
  homePoints: number;
  awayPoints: number;
  homePossessions: number;
  awayPossessions: number;
}
export interface StintGame {
  id: string;
  date: string;
  homeId: number;
  awayId: number;
  /** Null when every check passed; otherwise why the game's stints are left out. */
  excluded: string | null;
}
export interface StintHeader {
  season: string;
  games: [string, string, number, number, string | null][];
  players: [number, string][];
  count: number;
}
const MAGIC = 'NST1';

export function encodeStints(
  season: string,
  games: readonly StintGame[],
  names: ReadonlyMap<number, string>,
  stints: readonly Stint[],
  quality?: number,
) {
  const gameIndex = new Map(games.map((g, i) => [g.id, i]));
  const ids = [...new Set(stints.flatMap((s) => [...s.home, ...s.away]))].sort(
    (a, b) => a - b,
  );
  const player = new Map(ids.map((id, i) => [id, i]));
  const sorted = [...stints].sort(
    (a, b) => gameIndex.get(a.gameId)! - gameIndex.get(b.gameId)! || a.start - b.start,
  );
  const lineups = new Map<string, number>();
  const units = new ByteWriter();
  const unit = (five: number[]) => {
    const key = five.join(',');
    const hit = lineups.get(key);
    if (hit !== undefined) return hit;
    const next = lineups.size;
    lineups.set(key, next);
    for (const id of five) units.uint(player.get(id)!);
    return next;
  };
  const rows = new ByteWriter();
  let game = 0;
  for (const s of sorted) {
    const g = gameIndex.get(s.gameId)!;
    rows.uint(g - game);
    game = g;
    rows.uint(s.period);
    rows.uint(s.start);
    rows.uint(s.tenths);
    rows.uint(unit(s.home));
    rows.uint(unit(s.away));
    rows.uint(s.homePoints);
    rows.uint(s.awayPoints);
    rows.uint(s.homePossessions);
    rows.uint(s.awayPossessions);
  }
  const u = units.finish();
  const lead = new ByteWriter();
  lead.uint(lineups.size);
  lead.uint(u.length);
  const header: StintHeader = {
    season,
    games: games.map((g) => [g.id, g.date, g.homeId, g.awayId, g.excluded]),
    players: ids.map((id) => [id, names.get(id) ?? `Player ${id}`]),
    count: sorted.length,
  };
  return joinFile(
    MAGIC,
    header,
    pack(Buffer.concat([lead.finish(), u, rows.finish()]), quality),
    quality,
  );
}

export class StintTable {
  readonly header: StintHeader;
  readonly stints: Stint[] = [];
  constructor(bytes: Uint8Array) {
    const { header, body } = splitFile(MAGIC, bytes);
    this.header = header as StintHeader;
    const r = new ByteReader(unpack(body));
    const units = r.uint();
    r.uint();
    const fives: number[][] = [];
    for (let i = 0; i < units; i++)
      fives.push(Array.from({ length: 5 }, () => this.header.players[r.uint()]![0]));
    let game = 0;
    for (let i = 0; i < this.header.count; i++) {
      game += r.uint();
      this.stints.push({
        gameId: this.header.games[game]![0],
        period: r.uint(),
        start: r.uint(),
        tenths: r.uint(),
        home: fives[r.uint()]!,
        away: fives[r.uint()]!,
        homePoints: r.uint(),
        awayPoints: r.uint(),
        homePossessions: r.uint(),
        awayPossessions: r.uint(),
      });
    }
    if (!r.done) throw new Error('Stint rows do not match the recorded count.');
  }
}
