import { it, expect } from 'vitest';
import { gameRefresh } from './game-refresh';
it('wakes before tipoff, follows delays and overtime, then bounds corrections', () => {
  const game = {
    source: 'schedule' as const,
    status: 'scheduled' as const,
    startTimeUtc: '2026-10-20T23:30:00Z',
  };
  const tip = Date.parse(game.startTimeUtc);
  expect(gameRefresh([game], false, tip - 3600000)).toBe(900000);
  expect(gameRefresh([game], false, tip - 600000)).toBe(30000);
  expect(gameRefresh([game], false, tip + 600000)).toBe(30000);
  expect(gameRefresh([{ ...game, status: 'live' }], false, tip + 14400000)).toBe(30000);
  expect(gameRefresh([{ ...game, status: 'final' }], false, tip + 14400000)).toBe(
    120000,
  );
  expect(gameRefresh([{ ...game, status: 'final' }], false, tip + 86400000)).toBe(
    false,
  );
  expect(gameRefresh([{ ...game, status: 'postponed' }], false, tip)).toBe(false);
  expect(gameRefresh([], true, tip)).toBe(300000);
});
