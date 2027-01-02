import { expect, it } from 'vitest';

import { statLabel, statValue } from './statLabel';

it('turns data keys into plain names', () => {
  expect(statLabel('pointsPerGame')).toBe('Points per game');
  expect(statLabel('threesMade')).toBe('3-pointers made');
  expect(statLabel('plusMinus')).toBe('Plus/minus');
  expect(statLabel('points')).toBe('Points');
});

it('keeps whole counts whole', () => {
  expect(statValue(27068)).toBe('27,068');
  expect(statValue(24.5)).toBe('24.50');
});
