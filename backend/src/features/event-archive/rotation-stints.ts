// Lineup stints worked out from two official NBA.com records of one game: its rotation (when
// each player came on and went off, to a tenth of a second) and its play-by-play (points and
// possessions). Used for play-in games, for games the published stints lack, and for new games
// before those stints are published.
import type { PlayRow } from './play-file.js';
import type { Stint } from './stint-table.js';

export interface RotationSpell {
  playerId: number;
  teamIsHome: boolean;
  /** Tenths of a second from the opening tip. */
  on: number;
  off: number;
}
export function readRotation(json: unknown): RotationSpell[] {
  const sets =
    (
      json as {
        resultSets?: { name: string; headers: string[]; rowSet: unknown[][] }[];
      }
    ).resultSets ?? [];
  return sets.flatMap((s) => {
    const at = (h: string) => s.headers.indexOf(h);
    const [who, on, off] = [at('PERSON_ID'), at('IN_TIME_REAL'), at('OUT_TIME_REAL')];
    if ([who, on, off].includes(-1)) throw new Error('Unexpected rotation columns.');
    return s.rowSet.map((r) => ({
      playerId: Number(r[who]),
      teamIsHome: s.name === 'HomeTeam',
      on: Math.round(Number(r[on])),
      off: Math.round(Number(r[off])),
    }));
  });
}

const periodStart = (period: number) =>
  period <= 4 ? (period - 1) * 7200 : 28800 + (period - 5) * 3000;
export const periodEnd = (period: number) => periodStart(period + 1);
export const elapsedTenths = (r: PlayRow) =>
  Math.round(periodEnd(r.period) - r.remaining * 10);

/**
 * When each possession ends and whose it was. A possession ends with a made shot, the last free
 * throw going in, a defensive rebound, a turnover, or the end of a period after an attempt.
 */
export function possessionEnds(rows: readonly PlayRow[]) {
  const ends: { index: number; home: boolean }[] = [];
  let last: { home: boolean; index: number } | null = null;
  rows.forEach((r, i) => {
    const home = r.side === 'home';
    if (r.type === 'period') {
      // The side that still has the ball when time runs out has used a possession too, unless
      // the one before it ended in the last couple of seconds.
      const before = ends.at(-1);
      if (r.remaining === 0 && before && rows[before.index]!.period === r.period) {
        if (last) ends.push({ index: i, home: last.home });
        else if (rows[before.index]!.remaining > 2)
          ends.push({ index: i, home: !before.home });
      }
      last = null;
      return;
    }
    if (r.side === null) return;
    const text = r.description;
    if (r.type === 'made-shot') {
      // An and-one keeps the possession open until its free throw.
      const andOne = rows
        .slice(i + 1, i + 12)
        .some(
          (x) =>
            x.period === r.period &&
            x.remaining === r.remaining &&
            x.type === 'free-throw' &&
            x.side === r.side &&
            /1 of 1/.test(x.description) &&
            !/technical|flagrant|clear path/i.test(x.description),
        );
      last = null;
      if (!andOne) ends.push({ index: i, home });
    } else if (r.type === 'missed-shot') last = { home, index: i };
    else if (r.type === 'free-throw') {
      if (/technical|flagrant|clear path/i.test(text)) return;
      const m = /(\d) of (\d)/.exec(text);
      if (!m || m[1] !== m[2]) return;
      if (/miss/i.test(text)) last = { home, index: i };
      else {
        last = null;
        ends.push({ index: i, home });
      }
    } else if (r.type === 'rebound') {
      if (last && last.home !== home) {
        ends.push({ index: i, home: last.home });
        last = null;
      }
    } else if (r.type === 'turnover') {
      last = null;
      ends.push({ index: i, home });
    }
  });
  return ends;
}

/** Stints from the rotation, with points and possessions from the plays; null if they disagree. */
export function stintsFromRotation(
  gameId: string,
  spells: readonly RotationSpell[],
  rows: readonly PlayRow[],
): Stint[] | null {
  if (!spells.length || !rows.length) return null;
  const end = Math.max(...spells.map((s) => s.off));
  const periods = Math.max(...rows.map((r) => r.period));
  if (end !== periodEnd(periods)) return null;
  // Every change of players, and every period break, starts a new stint.
  const cuts = [
    ...new Set([
      ...spells.flatMap((s) => [s.on, s.off]),
      ...Array.from({ length: periods + 1 }, (_, i) => periodStart(i + 1)),
    ]),
  ].sort((a, b) => a - b);
  const stints: Stint[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const from = cuts[i]!,
      to = cuts[i + 1]!;
    const five = (home: boolean) =>
      spells
        .filter((s) => s.teamIsHome === home && s.on <= from && s.off >= to)
        .map((s) => s.playerId)
        .sort((a, b) => a - b);
    let period = 1;
    while (periodEnd(period) <= from) period++;
    stints.push({
      gameId,
      period,
      start: from,
      tenths: to - from,
      home: five(true),
      away: five(false),
      homePoints: 0,
      awayPoints: 0,
      homePossessions: 0,
      awayPossessions: 0,
    });
  }
  // Play clocks before 2008 are whole seconds while rotations carry tenths, so an event belongs
  // to the stint its players were in: the acting player decides at a boundary.
  const stintAt = (r: PlayRow) => {
    const t = elapsedTenths(r);
    const near = stints.filter(
      (s) => s.period === r.period && s.start - 10 <= t && t <= s.start + s.tenths + 10,
    );
    const inside = near.filter((s) => s.start <= t && t <= s.start + s.tenths);
    const id = Number(r.playerId);
    const has = (s: Stint) => (r.side === 'home' ? s.home : s.away).includes(id);
    // Free throws are shot with the clock stopped: the players on the floor at the foul count,
    // which is the earlier stint when a change happened at that moment.
    return inside.find(has) ?? near.find(has) ?? inside[0] ?? near[0] ?? null;
  };
  let home = 0,
    away = 0;
  const ends = new Map(possessionEnds(rows).map((e) => [e.index, e.home]));
  for (const [i, r] of rows.entries()) {
    const ended = ends.get(i);
    if (r.score === null && ended === undefined) continue;
    const s = stintAt(r);
    if (!s) return null;
    if (r.score) {
      s.homePoints += r.score[0] - home;
      s.awayPoints += r.score[1] - away;
      [home, away] = r.score;
    }
    if (ended === true) s.homePossessions++;
    else if (ended === false) s.awayPossessions++;
  }
  return stints.some((s) => s.homePoints < 0 || s.awayPoints < 0) ? null : stints;
}
