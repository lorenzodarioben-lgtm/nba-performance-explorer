// One season of play-by-play. Games are compressed in small blocks behind an index, so opening
// one game reads and expands about 15 KB rather than the season. Descriptions are stored as
// indices into the season's own word list, which reproduces NBA.com's text exactly.
import type { LeaguePlayEvent } from '@nba-performance-explorer/contracts';
import { ByteReader, ByteWriter, joinFile, pack, unpack } from './codec.js';

export interface PlayRow {
  period: number;
  /** Seconds left in the period, to a hundredth. */
  remaining: number;
  side: 'home' | 'away' | null;
  playerId: string | null;
  player: string | null;
  type: LeaguePlayEvent['type'];
  description: string;
  score: [number, number] | null;
}
export interface PlayHeader {
  season: string;
  words: string[];
  players: [string, string][];
  /** Block offset from the start of the body, compressed size, and the games it holds. */
  blocks: [number, number, string[]][];
}
export const PLAY_MAGIC = 'NPB1';
const TYPES: LeaguePlayEvent['type'][] = [
  'made-shot',
  'missed-shot',
  'free-throw',
  'rebound',
  'turnover',
  'steal',
  'block',
  'foul',
  'violation',
  'substitution',
  'timeout',
  'jump-ball',
  'period',
  'game',
  'other',
];
const GAMES_PER_BLOCK = 16;
// The player is already stored with each play, so their surname inside the text becomes a mark.
const STREAMS = [0, 1, 2, 3] as const;
const NAME_MARK = '\u0001';
const surname = (player: string | null) => player?.replace(/^\S+\s+/, '') ?? '';
function shorten(r: PlayRow) {
  const name = surname(r.player);
  return name && r.description.includes(name)
    ? r.description.replace(name, () => NAME_MARK)
    : r.description;
}

/** Four streams (shape and clock, player, score, words): like values sit together and pack better. */
function encodeGame(
  rows: readonly PlayRow[],
  word: ReadonlyMap<string, number>,
  player: ReadonlyMap<string, number>,
) {
  const shape = new ByteWriter(),
    who = new ByteWriter(),
    points = new ByteWriter(),
    text = new ByteWriter();
  shape.uint(rows.length);
  let period = 0,
    clock = 0,
    home = 0,
    away = 0;
  for (const r of rows) {
    const type = TYPES.indexOf(r.type);
    if (type < 0) throw new Error(`Unknown play type ${r.type}.`);
    const side = r.side === 'home' ? 1 : r.side === 'away' ? 2 : 0;
    shape.byte(
      type | (side << 4) | (r.score ? 64 : 0) | (r.period !== period ? 128 : 0),
    );
    const at = Math.round(r.remaining * 100);
    if (r.period !== period) {
      shape.uint(r.period);
      shape.uint(at);
    } else shape.int(clock - at);
    who.uint(
      r.playerId === null ? 0 : player.get(`${r.playerId}|${r.player ?? ''}`)! + 1,
    );
    if (r.score) {
      points.int(r.score[0] - home);
      points.int(r.score[1] - away);
      [home, away] = r.score;
    }
    const words = shorten(r).split(' ');
    text.uint(words.length);
    for (const t of words) text.uint(word.get(t)!);
    period = r.period;
    clock = at;
  }
  return [shape, who, points, text].map((w) => w.finish());
}

export function encodePlays(
  season: string,
  games: ReadonlyMap<string, PlayRow[]>,
  quality?: number,
) {
  const words = new Map<string, number>();
  const players = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const rows of games.values())
    for (const r of rows) {
      for (const t of shorten(r).split(' ')) bump(words, t);
      if (r.playerId !== null) bump(players, `${r.playerId}|${r.player ?? ''}`);
    }
  const ranked = (m: Map<string, number>) =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .map(([k]) => k);
  const wordList = ranked(words);
  const playerList = ranked(players);
  const wordIndex = new Map(wordList.map((v, i) => [v, i]));
  const playerIndex = new Map(playerList.map((v, i) => [v, i]));
  const ids = [...games.keys()].sort();
  const blocks: PlayHeader['blocks'] = [];
  const parts: Buffer[] = [];
  let offset = 0;
  for (let i = 0; i < ids.length; i += GAMES_PER_BLOCK) {
    const list = ids.slice(i, i + GAMES_PER_BLOCK);
    const lead = new ByteWriter();
    const streams = list.map((id) =>
      encodeGame(games.get(id)!, wordIndex, playerIndex),
    );
    // Lengths first, then every game's first stream, every game's second stream, and so on.
    const bodies = STREAMS.flatMap((k) => streams.map((s) => s[k]!));
    for (const b of bodies) lead.uint(b.length);
    const block = pack(Buffer.concat([lead.finish(), ...bodies]), quality);
    blocks.push([offset, block.length, list]);
    parts.push(block);
    offset += block.length;
  }
  const header: PlayHeader = {
    season,
    words: wordList,
    players: playerList.map((k) => {
      const cut = k.indexOf('|');
      return [k.slice(0, cut), k.slice(cut + 1)];
    }),
    blocks,
  };
  return joinFile(PLAY_MAGIC, header, Buffer.concat(parts), quality);
}

export function decodeGame(
  header: PlayHeader,
  block: Uint8Array,
  position: number,
  gamesInBlock: number,
): PlayRow[] {
  const raw = unpack(block, 16 << 20);
  const lead = new ByteReader(raw);
  const sizes = STREAMS.map(() =>
    Array.from({ length: gamesInBlock }, () => lead.uint()),
  );
  let at = raw.length - sizes.flat().reduce((a, b) => a + b, 0);
  const [r, who, points, text] = sizes.map((list) => {
    let start = at;
    for (let i = 0; i < position; i++) start += list[i]!;
    at += list.reduce((a, b) => a + b, 0);
    return new ByteReader(raw.subarray(start, start + list[position]!));
  }) as [ByteReader, ByteReader, ByteReader, ByteReader];
  const rows: PlayRow[] = [];
  const count = r.uint();
  let period = 0,
    clock = 0,
    home = 0,
    away = 0;
  for (let i = 0; i < count; i++) {
    const head = r.byte();
    if (head & 128) {
      period = r.uint();
      clock = r.uint();
    } else clock -= r.int();
    const p = who.uint();
    const person = p === 0 ? null : header.players[p - 1]!;
    let score: [number, number] | null = null;
    if (head & 64) {
      home += points.int();
      away += points.int();
      score = [home, away];
    }
    const n = text.uint();
    const words: string[] = [];
    for (let k = 0; k < n; k++) words.push(header.words[text.uint()]!);
    const player = person ? person[1] || null : null;
    const side = (head >> 4) & 3;
    rows.push({
      period,
      remaining: clock / 100,
      side: side === 1 ? 'home' : side === 2 ? 'away' : null,
      playerId: person ? person[0] : null,
      player,
      type: TYPES[head & 15]!,
      description: words.join(' ').replace(NAME_MARK, () => surname(player)),
      score,
    });
  }
  if (![r, who, points, text].every((s) => s.done))
    throw new Error('Play-by-play record does not match its length.');
  return rows;
}
