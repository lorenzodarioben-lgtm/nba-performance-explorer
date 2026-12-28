// Field-goal attempts and free throws read out of a play-by-play feed.
import { clockSeconds } from '../league/league-pbp.js';
import type { PlayRow } from './play-file.js';
import type { RawShot } from './shot-reconcile.js';

const optional = (v: unknown) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Attempts in an NBA.com play-by-play feed (Stats v3 or the CDN), in the shot chart's terms. */
export function shotsFromPlays(
  gameId: string,
  actions: readonly Record<string, unknown>[],
): RawShot[] {
  return actions.flatMap((a) => {
    if (Number(a.isFieldGoal) !== 1) return [];
    const clock = clockSeconds(a.clock) ?? 0;
    const distance = /(\d+)' /.exec(String(a.description));
    return [
      {
        gameId,
        eventId: Number(a.actionNumber),
        playerId: Number(a.personId),
        teamId: Number(a.teamId),
        period: Number(a.period),
        clock: Math.floor(clock),
        made: a.shotResult === 'Made',
        three: a.actionType === '3pt' || /\b3PT\b/.test(String(a.description)),
        action: String(a.subType) || 'Jump Shot',
        zone: null,
        area: null,
        range: null,
        distance: distance ? Number(distance[1]) : null,
        x: optional(a.xLegacy),
        y: optional(a.yLegacy),
      },
    ];
  });
}

/** Free throws made and attempted by player, from the plays. */
export function freeThrowsFromPlays(rows: readonly PlayRow[]) {
  const out = new Map<string, [made: number, attempted: number]>();
  for (const r of rows) {
    if (r.type !== 'free-throw' || r.playerId === null) continue;
    const t = out.get(r.playerId) ?? [0, 0];
    t[1]++;
    if (!/^\s*MISS/i.test(r.description)) t[0]++;
    out.set(r.playerId, t);
  }
  return out;
}
