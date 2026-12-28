import { describe, it, expect, vi } from 'vitest';
import { pct, read, url } from './forecast';
import { seats } from './seats';
import { matchesRecipe } from './recipe';

describe('forecast display', () => {
  it('keeps the original date and revision only for an explicitly saved report', async () => {
    const report = {
      snapshot: 'a'.repeat(20),
      generated: '2026-12-27T12:00:00Z',
      performance: {},
    };
    const load = (path: string) =>
      read(path, 'b'.repeat(20), new AbortController().signal);
    const fetcher = vi.spyOn(globalThis, 'fetch');
    try {
      fetcher.mockImplementation(async () =>
        Response.json(report, { headers: { 'x-nba-saved': '1' } }),
      );
      await expect(load('performance')).resolves.toEqual(report);
      await expect(load('season')).rejects.toThrow('revision changed');
      fetcher.mockResolvedValueOnce(Response.json(report));
      await expect(load('performance')).rejects.toThrow('revision changed');
    } finally {
      fetcher.mockRestore();
    }
  });
  it('uses fractions and keeps small nonzero frequencies visible', () => {
    expect(pct(0.0823)).toBe('8.23%');
    expect(pct(0.0001)).toBe('0.01%');
    expect(pct(0.99999)).toBe('>99.99%');
  });
  it('has a unique location for every sample, including smaller snapshots', () => {
    for (const n of [64, 512, 10000]) {
      const points = seats(n);
      expect(points.length).toBe(n);
      expect(
        new Set(points.map((p) => [p.x.toFixed(3), p.y.toFixed(3)].join(','))).size,
      ).toBe(n);
      expect(points.every((p) => Math.abs(p.x) < 500 && Math.abs(p.y) < 330)).toBe(
        true,
      );
    }
  });
  it('retains team, revision and leading zeroes', () => {
    const link = url('games', 'LAL', 'abc', { game: '0022600012' });
    expect(link).toBe('/predictions/games?team=LAL&snapshot=abc&game=0022600012');
  });
  it('refuses a late result for an old base, cutoff or changed recipe', () => {
    const request = {
      snapshot: 'r',
      effective: 't',
      kind: 'streak',
      team: 'CLE',
      games: 5,
    };
    const result = { snapshot: 'r', cutoff: 't', request };
    expect(matchesRecipe(result, request)).toBe(true);
    for (const edit of [
      { snapshot: 's' },
      { effective: 'u' },
      { team: 'LAL' },
      { games: 6 },
    ])
      expect(matchesRecipe(result, { ...request, ...edit })).toBe(false);
  });
});
