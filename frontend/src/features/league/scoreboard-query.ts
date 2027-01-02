import {
  LeagueGamesResponseSchema,
  LeagueSnapshotResponseSchema,
} from '@nba-performance-explorer/contracts';
import { fetchLeague } from './league-api';

export const scoreboardQuery = (search: string) => ({
  queryKey: ['league', 'games', search] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    fetchLeague(
      '/api/league/games' + (search ? '?' + search : ''),
      signal,
      LeagueGamesResponseSchema.parse,
    ),
  retry: false,
  staleTime: 20_000,
});

export const snapshotQuery = {
  queryKey: ['league', 'snapshot'] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    fetchLeague('/api/league/snapshot', signal, LeagueSnapshotResponseSchema.parse),
  retry: false,
  staleTime: 60_000,
};
