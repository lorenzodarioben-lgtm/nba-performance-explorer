// Adds up lineup stints for one team, season and competition: its five-man units, each player's
// on and off split, and the stints behind any one unit. Every number is a sum over stints that
// passed the archive's checks; nothing is estimated for a game that did not.
import { scopeOfGame, type EventScope } from './event-manifest.js';
import type { Stint, StintTable } from './stint-table.js';

export interface Totals {
  tenths: number;
  pointsFor: number;
  pointsAgainst: number;
  possessions: number;
  opponentPossessions: number;
}
const none = (): Totals => ({
  tenths: 0,
  pointsFor: 0,
  pointsAgainst: 0,
  possessions: 0,
  opponentPossessions: 0,
});
/** One stint from the team's side. */
export interface TeamStint extends Totals {
  gameId: string;
  period: number;
  start: number;
  five: number[];
  home: boolean;
}
function add(t: Totals, s: Totals) {
  t.tenths += s.tenths;
  t.pointsFor += s.pointsFor;
  t.pointsAgainst += s.pointsAgainst;
  t.possessions += s.possessions;
  t.opponentPossessions += s.opponentPossessions;
}
const one = (v: number) => Math.round(v * 10) / 10;
export function ratingsOf(t: Totals) {
  const off = t.possessions ? (100 * t.pointsFor) / t.possessions : null;
  const def = t.opponentPossessions
    ? (100 * t.pointsAgainst) / t.opponentPossessions
    : null;
  return {
    minutes: one(t.tenths / 600),
    possessions: t.possessions,
    offRating: off === null ? null : one(off),
    defRating: def === null ? null : one(def),
    netRating: off === null || def === null ? null : one(off - def),
  };
}
/** Possessions a side would have in 48 minutes at this rate. */
export const paceOf = (t: Totals) =>
  t.tenths
    ? one(((t.possessions + t.opponentPossessions) / 2) * (28800 / t.tenths))
    : null;

export function teamStints(
  table: StintTable,
  scope: EventScope,
  teamId: number,
): TeamStint[] {
  const side = new Map<string, boolean>();
  for (const [id, , homeId, awayId, excluded] of table.header.games)
    if (
      !excluded &&
      scopeOfGame(id) === scope &&
      (homeId === teamId || awayId === teamId)
    )
      side.set(id, homeId === teamId);
  return table.stints.flatMap((s: Stint) => {
    const home = side.get(s.gameId);
    if (home === undefined) return [];
    return [
      {
        gameId: s.gameId,
        period: s.period,
        start: s.start,
        tenths: s.tenths,
        home,
        five: home ? s.home : s.away,
        pointsFor: home ? s.homePoints : s.awayPoints,
        pointsAgainst: home ? s.awayPoints : s.homePoints,
        possessions: home ? s.homePossessions : s.awayPossessions,
        opponentPossessions: home ? s.awayPossessions : s.homePossessions,
      },
    ];
  });
}

export const unitKey = (ids: readonly (number | string)[]) =>
  ids
    .map(Number)
    .sort((a, b) => a - b)
    .join('-');

export function unitsOf(stints: readonly TeamStint[]) {
  const units = new Map<
    string,
    { five: number[]; games: Set<string>; total: Totals }
  >();
  for (const s of stints) {
    const key = unitKey(s.five);
    let u = units.get(key);
    if (!u) units.set(key, (u = { five: s.five, games: new Set(), total: none() }));
    u.games.add(s.gameId);
    add(u.total, s);
  }
  return units;
}

/**
 * Each player's team with them on the floor and off it. "Off" covers the team's games in which
 * they played, so a mid-season arrival is not compared with games before they joined.
 */
export function onOffOf(stints: readonly TeamStint[]) {
  const byGame = new Map<string, Totals>();
  const people = new Map<number, { games: Set<string>; on: Totals }>();
  for (const s of stints) {
    let g = byGame.get(s.gameId);
    if (!g) byGame.set(s.gameId, (g = none()));
    add(g, s);
    for (const id of s.five) {
      let p = people.get(id);
      if (!p) people.set(id, (p = { games: new Set(), on: none() }));
      p.games.add(s.gameId);
      add(p.on, s);
    }
  }
  return [...people].map(([playerId, { games, on }]) => {
    const all = none();
    for (const id of games) add(all, byGame.get(id)!);
    return {
      playerId,
      games: games.size,
      on,
      off: {
        tenths: all.tenths - on.tenths,
        pointsFor: all.pointsFor - on.pointsFor,
        pointsAgainst: all.pointsAgainst - on.pointsAgainst,
        possessions: all.possessions - on.possessions,
        opponentPossessions: all.opponentPossessions - on.opponentPossessions,
      },
    };
  });
}
