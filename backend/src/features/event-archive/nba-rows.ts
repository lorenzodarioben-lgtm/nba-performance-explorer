// NBA.com's shot-chart answers in this archive's terms, shared by the builder and the refresh.
import type { RawShot } from './shot-reconcile.js';
import type { Stint } from './stint-table.js';

const optional = (v: unknown) =>
  v === '' || v === null || v === undefined ? null : Number(v);

/** One row of a shot chart, from NBA.com or a compiled copy of it. */
export function shotFrom(
  r: Record<string, unknown>,
): RawShot & { date: string; name: string } {
  return {
    // Compiled copies drop a game ID's leading zeros.
    gameId: String(r.GAME_ID).padStart(10, '0'),
    eventId: Number(r.GAME_EVENT_ID),
    playerId: Number(r.PLAYER_ID),
    teamId: Number(r.TEAM_ID),
    period: Number(r.PERIOD),
    clock: Number(r.MINUTES_REMAINING) * 60 + Number(r.SECONDS_REMAINING),
    made: Number(r.SHOT_MADE_FLAG) === 1,
    three: String(r.SHOT_TYPE).startsWith('3'),
    action: String(r.ACTION_TYPE),
    zone: String(r.SHOT_ZONE_BASIC) || null,
    area: String(r.SHOT_ZONE_AREA) || null,
    range: String(r.SHOT_ZONE_RANGE) || null,
    distance: optional(r.SHOT_DISTANCE),
    x: optional(r.LOC_X),
    y: optional(r.LOC_Y),
    date: String(r.GAME_DATE),
    name: String(r.PLAYER_NAME),
  };
}

export const shotParams = (season: string, type: string, gameId = '') => ({
  AheadBehind: '',
  ClutchTime: '',
  ContextFilter: '',
  ContextMeasure: 'FGA',
  DateFrom: '',
  DateTo: '',
  EndPeriod: '10',
  EndRange: '28800',
  GameID: gameId,
  GameSegment: '',
  LastNGames: '0',
  LeagueID: '00',
  Location: '',
  Month: '0',
  OpponentTeamID: '0',
  Outcome: '',
  Period: '0',
  PlayerID: '0',
  PlayerPosition: '',
  PointDiff: '',
  Position: '',
  RangeType: '0',
  RookieYear: '',
  Season: season,
  SeasonSegment: '',
  SeasonType: type,
  StartPeriod: '1',
  StartRange: '0',
  TeamID: '0',
  VsConference: '',
  VsDivision: '',
});

/** One named result set as objects. */
export function resultSet(json: unknown, name: string): Record<string, unknown>[] {
  const set = (
    json as { resultSets?: { name: string; headers: string[]; rowSet: unknown[][] }[] }
  ).resultSets?.find((s) => s.name === name);
  if (!set) throw new Error(`NBA.com answered without ${name}.`);
  return set.rowSet.map((r) =>
    Object.fromEntries(set.headers.map((h, i) => [h, r[i]])),
  );
}

/** A zero-length stint with no points or possessions says nothing. */
export const informative = (s: Stint) =>
  Boolean(
    s.tenths || s.homePoints || s.awayPoints || s.homePossessions || s.awayPossessions,
  );
