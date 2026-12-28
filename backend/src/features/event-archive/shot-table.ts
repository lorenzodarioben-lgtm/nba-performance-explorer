// One season of field-goal attempts as typed columns. A full season is about 220,000 attempts
// and 4 MB in memory, so any filter is a single scan and nothing is expanded into objects until
// a page of rows is needed.
import { ByteReader, ByteWriter, joinFile, pack, splitFile, unpack } from './codec.js';

import {
  POSITION,
  shotRow,
  type ShotHeader,
  type ShotGame,
  type ShotRow,
} from './shot-row.js';
export {
  POSITION,
  SHOT_ZONES,
  type ShotHeader,
  type ShotGame,
  type ShotRow,
  type ShotZone,
} from './shot-row.js';

const MAGIC = 'NSH1';
const NO_DISTANCE = 255;
const NO_COORDINATE = -32768;

export function encodeShots(
  season: string,
  games: readonly ShotGame[],
  names: ReadonlyMap<number, string>,
  rows: readonly ShotRow[],
  quality?: number,
) {
  const gameIndex = new Map(games.map((g, i) => [g.id, i]));
  const sorted = [...rows].sort(
    (a, b) =>
      gameIndex.get(a.gameId)! - gameIndex.get(b.gameId)! || a.eventId - b.eventId,
  );
  const tally = new Map<number, number>();
  for (const r of sorted) tally.set(r.playerId, (tally.get(r.playerId) ?? 0) + 1);
  const players = [...tally.keys()].sort((a, b) => a - b);
  const playerIndex = new Map(players.map((id, i) => [id, i]));
  const table = <T>(values: T[], key: (v: T) => string) => {
    const seen = new Map<string, { value: T; n: number }>();
    for (const value of values) {
      const k = key(value);
      const hit = seen.get(k);
      if (hit) hit.n++;
      else seen.set(k, { value, n: 1 });
    }
    const list = [...seen.entries()].sort(
      (a, b) => b[1].n - a[1].n || (a[0] < b[0] ? -1 : 1),
    );
    return {
      list: list.map(([, v]) => v.value),
      index: new Map(list.map(([k], i) => [k, i])),
    };
  };
  const actions = table(
    sorted.map((r) => r.action),
    (a) => a,
  );
  const placeKey = (p: ShotHeader['places'][number]) => p.join('|');
  const placeOf = (r: ShotRow): ShotHeader['places'][number] => [
    r.zone,
    r.area,
    r.range,
  ];
  const places = table(sorted.map(placeOf), placeKey);
  if (actions.list.length > 255 || places.list.length > 255)
    throw new Error('Too many distinct shot labels for one season.');
  const columns = Array.from({ length: 9 }, () => new ByteWriter());
  const [cGame, cEvent, cPlayer, cClock, cAction, cPlace, cX, cY, cFlags] = columns as [
    ByteWriter,
    ByteWriter,
    ByteWriter,
    ByteWriter,
    ByteWriter,
    ByteWriter,
    ByteWriter,
    ByteWriter,
    ByteWriter,
  ];
  const cDistance = new ByteWriter();
  let game = 0,
    event = 0,
    period = 0,
    clock = 0;
  for (const r of sorted) {
    const g = gameIndex.get(r.gameId);
    if (g === undefined) throw new Error(`Shot in unknown game ${r.gameId}.`);
    if (g !== game) {
      event = 0;
      period = 0;
      clock = 0;
    }
    cGame.uint(g - game);
    cEvent.uint(r.eventId - event);
    cPlayer.uint(playerIndex.get(r.playerId)!);
    // The clock column carries the period change and the time run off since the last attempt.
    cClock.int(r.period - period);
    cClock.int(period === r.period ? clock - r.clock : r.clock);
    cAction.byte(actions.index.get(r.action)!);
    cPlace.byte(places.index.get(placeKey(placeOf(r)))!);
    cFlags.byte(
      (r.made ? 1 : 0) |
        (r.three ? 2 : 0) |
        (r.teamIsHome ? 4 : 0) |
        (r.position << 3) |
        (r.recovered ? 32 : 0),
    );
    if (r.x !== null && r.y !== null) {
      cX.int(r.x);
      cY.int(r.y);
    }
    // Distance follows from the coordinates, so only exceptions are written.
    const derived =
      r.x !== null && r.y !== null ? Math.floor(Math.hypot(r.x, r.y) / 10) : null;
    if (derived === null) cDistance.byte(r.distance ?? NO_DISTANCE);
    else if (derived !== r.distance)
      throw new Error(
        `Distance ${r.distance} does not follow from ${r.x},${r.y} (${r.gameId}).`,
      );
    game = g;
    event = r.eventId;
    period = r.period;
    clock = r.clock;
  }
  const parts = [...columns, cDistance].map((c) => c.finish());
  const body = new ByteWriter();
  for (const p of parts) body.uint(p.length);
  const header: ShotHeader = {
    season,
    games: games.map((g) => [g.id, g.date, g.homeId, g.awayId]),
    players: players.map((id) => [id, names.get(id) ?? `Player ${id}`]),
    actions: actions.list,
    places: places.list,
    count: sorted.length,
  };
  return joinFile(
    MAGIC,
    header,
    pack(Buffer.concat([body.finish(), ...parts]), quality),
    quality,
  );
}

export class ShotTable {
  readonly header: ShotHeader;
  readonly count: number;
  readonly game: Uint16Array;
  readonly event: Uint16Array;
  readonly player: Uint16Array;
  readonly period: Uint8Array;
  readonly clock: Uint16Array;
  readonly action: Uint8Array;
  readonly place: Uint8Array;
  readonly flags: Uint8Array;
  readonly distance: Uint8Array;
  readonly x: Int16Array;
  readonly y: Int16Array;
  private readonly gameIndex: Map<string, number>;
  private readonly playerIndex: Map<number, number>;

  constructor(bytes: Uint8Array) {
    const { header, body } = splitFile(MAGIC, bytes);
    this.header = header as ShotHeader;
    const n = (this.count = this.header.count);
    const raw = unpack(body);
    const sizes = new ByteReader(raw);
    const lengths = Array.from({ length: 10 }, () => sizes.uint());
    let at = raw.length - lengths.reduce((a, b) => a + b, 0);
    const read = lengths.map((size) => {
      const part = new ByteReader(raw.subarray(at, at + size));
      at += size;
      return part;
    });
    const [rGame, rEvent, rPlayer, rClock, rAction, rPlace, rX, rY, rFlags, rDistance] =
      read as [
        ByteReader,
        ByteReader,
        ByteReader,
        ByteReader,
        ByteReader,
        ByteReader,
        ByteReader,
        ByteReader,
        ByteReader,
        ByteReader,
      ];
    this.game = new Uint16Array(n);
    this.event = new Uint16Array(n);
    this.player = new Uint16Array(n);
    this.period = new Uint8Array(n);
    this.clock = new Uint16Array(n);
    this.action = new Uint8Array(n);
    this.place = new Uint8Array(n);
    this.flags = new Uint8Array(n);
    this.distance = new Uint8Array(n);
    this.x = new Int16Array(n);
    this.y = new Int16Array(n);
    let game = 0,
      event = 0,
      period = 0,
      clock = 0;
    for (let i = 0; i < n; i++) {
      const step = rGame.uint();
      if (step) {
        game += step;
        event = 0;
        period = 0;
        clock = 0;
      }
      event += rEvent.uint();
      const dp = rClock.int();
      const dc = rClock.int();
      clock = dp === 0 && period !== 0 ? clock - dc : dc;
      period += dp;
      const flags = rFlags.byte();
      this.game[i] = game;
      this.event[i] = event;
      this.player[i] = rPlayer.uint();
      this.period[i] = period;
      this.clock[i] = clock;
      this.action[i] = rAction.byte();
      this.place[i] = rPlace.byte();
      this.flags[i] = flags;
      if (((flags >> 3) & 3) === POSITION.unknown) {
        this.x[i] = NO_COORDINATE;
        this.y[i] = NO_COORDINATE;
        this.distance[i] = rDistance.byte();
      } else {
        const x = rX.int(),
          y = rY.int();
        this.x[i] = x;
        this.y[i] = y;
        this.distance[i] = Math.floor(Math.hypot(x, y) / 10);
      }
    }
    if (!read.every((r) => r.done))
      throw new Error('Shot columns do not match the recorded attempt count.');
    this.gameIndex = new Map(this.header.games.map((g, i) => [g[0], i]));
    this.playerIndex = new Map(this.header.players.map((p, i) => [p[0], i]));
  }

  gameAt(id: string) {
    return this.gameIndex.get(id);
  }
  playerAt(id: number) {
    return this.playerIndex.get(id);
  }
  position(i: number) {
    return (this.flags[i]! >> 3) & 3;
  }
  row(i: number): ShotRow {
    return shotRow(this, i);
  }
}
