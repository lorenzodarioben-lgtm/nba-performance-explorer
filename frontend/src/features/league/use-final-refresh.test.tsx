import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { LeagueGameSummary } from '@nba-performance-explorer/contracts';
import { useFinalRefresh } from './use-final-refresh';

function makeGame(status: LeagueGameSummary['status']): LeagueGameSummary {
  return {
    id: 'nba:0022600420',
    date: '2026-12-22',
    startTimeUtc: '2026-12-23T00:00:00Z',
    startTimeTbd: false,
    status,
    statusText: status === 'live' ? 'Q4 0:12' : 'Final',
    type: 'regular-season',
    label: null,
    period: status === 'live' ? 4 : status === 'final' ? 4 : null,
    clock: status === 'live' ? '0:12' : null,
    neutralSite: false,
    overtimePeriods: 0,
    away: {
      team: { id: 'nba:1610612738', abbreviation: 'BOS', name: 'Boston Celtics' },
      score: 108,
      record: '20-8',
    },
    home: {
      team: { id: 'nba:1610612752', abbreviation: 'NYK', name: 'New York Knicks' },
      score: 105,
      record: '18-10',
    },
    note: null,
    source: 'scoreboard',
  };
}

function Harness({ games }: { games: readonly LeagueGameSummary[] }) {
  useFinalRefresh(games);
  return null;
}

describe('useFinalRefresh', () => {
  it('invalidates standings, race, bracket, film room, leaders, records and play-by-play when a game turns final', () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <Harness games={[makeGame('live')]} />
      </QueryClientProvider>,
    );
    expect(spy).not.toHaveBeenCalled();

    rerender(
      <QueryClientProvider client={client}>
        <Harness games={[makeGame('final')]} />
      </QueryClientProvider>,
    );

    const keys = spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
    expect(keys).toContain(JSON.stringify(['league', 'standings']));
    expect(keys).toContain(JSON.stringify(['league', 'standings-race']));
    expect(keys).toContain(JSON.stringify(['league', 'bracket']));
    expect(keys).toContain(JSON.stringify(['league', 'series']));
    expect(keys).toContain(JSON.stringify(['league', 'team-season']));
    expect(keys).toContain(JSON.stringify(['league', 'leaders']));
    expect(keys).toContain(JSON.stringify(['league', 'records']));
    expect(keys).toContain(JSON.stringify(['league', 'pbp', 'nba:0022600420']));
    expect(keys).toContain(JSON.stringify(['league', 'game', 'nba:0022600420']));
  });
});
