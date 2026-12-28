import type { LeagueGameSummary } from '@nba-performance-explorer/contracts';

type Game = Pick<LeagueGameSummary, 'status' | 'startTimeUtc' | 'source'>;

// The source owns state transitions. Timers only decide when to look again.
export function gameRefresh(games: readonly Game[], today = false, now = Date.now()) {
  let interval = today ? 300_000 : Infinity;
  for (const g of games) {
    if (g.source === 'archive') continue;
    if (g.status === 'live') return 30_000;
    const delta = Date.parse(g.startTimeUtc ?? '') - now;
    if (g.status === 'scheduled') {
      if (!Number.isFinite(delta)) interval = Math.min(interval, 300_000);
      else if (delta >= -6 * 3600_000)
        interval = Math.min(interval, Math.max(30_000, delta - 15 * 60_000), 900_000);
    } else if (g.status === 'final' && delta >= -6 * 3600_000)
      interval = Math.min(interval, 120_000);
  }
  return Number.isFinite(interval) ? interval : false;
}
