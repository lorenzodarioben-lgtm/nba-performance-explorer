// Decides whether one game's reconstructed lineup stints can be trusted.
import type { Stint } from './stint-table.js';

export interface StintBoxLine {
  playerId: number;
  teamIsHome: boolean;
  minutes: number | null;
}
/** Official minutes are whole numbers; a larger gap than this is a different lineup. */
export const MINUTE_TOLERANCE = 3;

/** Null when the game passes; otherwise the first reason it does not. */
export function stintProblem(
  stints: readonly Stint[],
  box: readonly StintBoxLine[],
  final: readonly [number, number],
): string | null {
  if (!stints.length) return 'No lineup record';
  const rows = [...stints].sort((a, b) => a.start - b.start || a.tenths - b.tenths);
  let at = 0,
    home = 0,
    away = 0;
  const played = new Map<number, number>();
  const side = new Map(box.map((l) => [l.playerId, l.teamIsHome]));
  for (const s of rows) {
    if (new Set(s.home).size !== 5 || new Set(s.away).size !== 5)
      return 'A stint does not have five players a side';
    if (s.start !== at) return 'Lineup times overlap or leave a gap';
    at += s.tenths;
    home += s.homePoints;
    away += s.awayPoints;
    for (const [five, isHome] of [
      [s.home, true],
      [s.away, false],
    ] as const)
      for (const id of five) {
        if (side.get(id) !== isHome)
          return 'A lineup names a player not in the box score';
        played.set(id, (played.get(id) ?? 0) + s.tenths);
      }
  }
  const overtime = at / 10 - 2880;
  if (overtime < 0 || overtime % 300 !== 0) return 'Lineup time does not fill the game';
  if (home !== final[0] || away !== final[1])
    return 'Lineup points do not add up to the final score';
  // Official minutes are only a fair test when the box's own minutes fill the game.
  const expected = 5 * (at / 600);
  for (const isHome of [true, false]) {
    const lines = box.filter((l) => l.teamIsHome === isHome);
    const sum = lines.reduce((a, l) => a + (l.minutes ?? 0), 0);
    if (Math.abs(sum - expected) > 6) continue;
    for (const l of lines) {
      if (l.minutes === null) continue;
      if (Math.abs((played.get(l.playerId) ?? 0) / 600 - l.minutes) > MINUTE_TOLERANCE)
        return 'Lineup minutes disagree with the box score';
    }
  }
  return null;
}
