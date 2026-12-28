export const SHOT_ZONES = [
  'Restricted Area',
  'In The Paint (Non-RA)',
  'Mid-Range',
  'Left Corner 3',
  'Right Corner 3',
  'Above the Break 3',
  'Backcourt',
] as const;
export type ShotZone = (typeof SHOT_ZONES)[number];

/**
 * located: the source measured a spot.
 * rim: a layup, dunk or tip that this season's source records at exactly 0,0 as a convention, so
 *      it was at the basket but its exact spot is not known.
 * unknown: the attempt is real (it is in the box score) but no usable spot was recorded.
 */
export const POSITION = { located: 0, rim: 1, unknown: 2 } as const;

export interface ShotRow {
  gameId: string;
  eventId: number;
  playerId: number;
  teamIsHome: boolean;
  period: number;
  /** Seconds left in the period. */
  clock: number;
  made: boolean;
  three: boolean;
  action: string;
  zone: ShotZone | null;
  area: string | null;
  range: string | null;
  /** Whole feet from the source; null when neither shot chart nor play-by-play gives one. */
  distance: number | null;
  /** Tenths of a foot from the basket; null unless the spot is known or is the rim. */
  x: number | null;
  y: number | null;
  position: number;
  /** Added or corrected from NBA.com's play-by-play because the shot chart missed it. */
  recovered: boolean;
}
export interface ShotGame {
  id: string;
  date: string;
  homeId: number;
  awayId: number;
}
export interface ShotHeader {
  season: string;
  games: [string, string, number, number][];
  players: [number, string][];
  actions: string[];
  /** Distinct source zone / area / range combinations. */
  places: [ShotZone | null, string | null, string | null][];
  count: number;
}

const NO_DISTANCE = 255;
export const shotColumns = [
  'game',
  'event',
  'player',
  'period',
  'clock',
  'action',
  'place',
  'flags',
  'distance',
  'x',
  'y',
] as const;
type Columns = Record<(typeof shotColumns)[number], ArrayLike<number>> & {
  header: ShotHeader;
};

export function shotRow(table: Columns, i: number): ShotRow {
  const g = table.header.games[table.game[i]!]!;
  const [zone, area, range] = table.header.places[table.place[i]!]!;
  const flags = table.flags[i]!;
  const position = (flags >> 3) & 3;
  const known = position !== POSITION.unknown;
  const distance = table.distance[i]!;
  return {
    gameId: g[0],
    eventId: table.event[i]!,
    playerId: table.header.players[table.player[i]!]![0],
    teamIsHome: (flags & 4) !== 0,
    period: table.period[i]!,
    clock: table.clock[i]!,
    made: (flags & 1) !== 0,
    three: (flags & 2) !== 0,
    action: table.header.actions[table.action[i]!]!,
    zone,
    area,
    range,
    distance: known || distance !== NO_DISTANCE ? distance : null,
    x: known ? table.x[i]! : null,
    y: known ? table.y[i]! : null,
    position,
    recovered: (flags & 32) !== 0,
  };
}
