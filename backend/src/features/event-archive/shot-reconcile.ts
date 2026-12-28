// Turns raw NBA.com shot rows into archive rows and proves them against the box scores.
import { POSITION, SHOT_ZONES, type ShotRow, type ShotZone } from './shot-table.js';

/** A field-goal attempt as the shot chart or the play-by-play reports it. */
export interface RawShot {
  gameId: string;
  eventId: number;
  playerId: number;
  teamId: number;
  period: number;
  clock: number;
  made: boolean;
  three: boolean;
  action: string;
  zone: string | null;
  area: string | null;
  range: string | null;
  distance: number | null;
  x: number | null;
  y: number | null;
}
/** Makes, attempts, made threes, attempted threes. */
export type Tally = [number, number, number, number];
export interface BoxShooting {
  playerId: number;
  tally: Tally;
  freeThrows: number | null;
  points: number | null;
}

const RIM_ACTION = /layup|dunk|tip|putback|finger roll/i;
/** A shot type is recorded by convention at 0,0 when at least this share sits exactly there. */
const CONVENTION_SHARE = 0.05;

export function rimConvention(shots: readonly RawShot[]) {
  const seen = new Map<string, [number, number]>();
  for (const s of shots) {
    const row = seen.get(s.action) ?? [0, 0];
    row[1]++;
    if (s.x === 0 && s.y === 0) row[0]++;
    seen.set(s.action, row);
  }
  return new Set(
    [...seen]
      .filter(
        ([action, [zero, all]]) =>
          RIM_ACTION.test(action) && zero > 0 && zero / all >= CONVENTION_SHARE,
      )
      .map(([action]) => action),
  );
}

const zoneOf = (value: string | null): ShotZone | null =>
  SHOT_ZONES.find((z) => z === value) ?? null;

/** Applies the position rules. `measured` is the play-by-play distance, where one exists. */
export function placeShot(
  s: RawShot,
  teamIsHome: boolean,
  convention: ReadonlySet<string>,
  recovered: boolean,
  measured: number | null,
): ShotRow {
  const base = {
    gameId: s.gameId,
    eventId: s.eventId,
    playerId: s.playerId,
    teamIsHome,
    period: s.period,
    clock: s.clock,
    made: s.made,
    three: s.three,
    action: s.action,
    recovered,
  };
  const atOrigin = s.x === 0 && s.y === 0;
  // A jump shot or hook "from 0,0" has no recorded spot: it must never be drawn at the rim.
  const lost =
    s.x === null ||
    s.y === null ||
    (atOrigin && (!RIM_ACTION.test(s.action) || s.three));
  if (lost)
    return {
      ...base,
      zone: null,
      area: null,
      range: null,
      distance: measured !== null && measured > 0 ? measured : null,
      x: null,
      y: null,
      position: POSITION.unknown,
    };
  return {
    ...base,
    zone: zoneOf(s.zone),
    area: s.area,
    range: s.range,
    distance: Math.floor(Math.hypot(s.x!, s.y!) / 10),
    x: s.x,
    y: s.y,
    position: atOrigin && convention.has(s.action) ? POSITION.rim : POSITION.located,
  };
}

export function tally(shots: readonly RawShot[]) {
  const out = new Map<number, Tally>();
  for (const s of shots) {
    const t = out.get(s.playerId) ?? [0, 0, 0, 0];
    if (s.made) t[0]++;
    t[1]++;
    if (s.three) {
      if (s.made) t[2]++;
      t[3]++;
    }
    out.set(s.playerId, t);
  }
  return out;
}

/** Players whose shots differ from their box line, worst first; empty means full agreement. */
export function differences(shots: readonly RawShot[], box: readonly BoxShooting[]) {
  const counted = tally(shots);
  const out: { playerId: number; box: Tally; shots: Tally }[] = [];
  for (const line of box) {
    const got = counted.get(line.playerId) ?? [0, 0, 0, 0];
    counted.delete(line.playerId);
    if (line.tally.some((v, i) => v !== got[i]))
      out.push({ playerId: line.playerId, box: line.tally, shots: got });
  }
  for (const [playerId, got] of counted)
    out.push({ playerId, box: [0, 0, 0, 0], shots: got });
  return out;
}

export interface ReconciledGame {
  shots: { shot: RawShot; recovered: boolean }[];
  status: 'matched' | 'corrected' | 'disputed';
  detail: string | null;
}
/**
 * The shot chart is used as it stands when it equals the box score. Otherwise the game's
 * play-by-play, which records every attempt, is tried: if that equals the box score, attempts
 * the chart missed or misattributed are taken from it. If neither agrees the chart is kept
 * untouched and the game is marked, so no attempt is ever invented to balance a total.
 */
export function reconcileGame(
  chart: readonly RawShot[],
  plays: readonly RawShot[],
  box: readonly BoxShooting[],
  zoneAt: (x: number, y: number, three: boolean) => RawShot | undefined,
): ReconciledGame {
  const keep = (status: ReconciledGame['status'], detail: string | null) => ({
    shots: chart.map((shot) => ({ shot, recovered: false })),
    status,
    detail,
  });
  const wrong = differences(chart, box);
  if (!wrong.length) return keep('matched', null);
  if (plays.length && !differences(plays, box).length) {
    const known = new Map(chart.map((s) => [s.eventId, s]));
    return {
      status: 'corrected',
      detail: null,
      shots: plays.map((p) => {
        const c = known.get(p.eventId);
        if (c && c.playerId === p.playerId && c.made === p.made && c.three === p.three)
          return { shot: c, recovered: false };
        const like =
          p.x !== null && p.y !== null ? zoneAt(p.x, p.y, p.three) : undefined;
        return {
          recovered: true,
          shot: {
            ...p,
            zone: like?.zone ?? null,
            area: like?.area ?? null,
            range: like?.range ?? null,
          },
        };
      }),
    };
  }
  return keep(
    'disputed',
    wrong
      .slice(0, 4)
      .map((d) => `${d.playerId}: box ${d.box.join('/')}, shots ${d.shots.join('/')}`)
      .join('; ')
      .slice(0, 400),
  );
}
