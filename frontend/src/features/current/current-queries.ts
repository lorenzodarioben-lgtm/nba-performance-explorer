import { useQuery } from '@tanstack/react-query';
import {
  CurrentGameResponseSchema,
  CurrentOverviewResponseSchema,
  CurrentPlayerResponseSchema,
  CurrentTeamResponseSchema,
} from '@nba-performance-explorer/contracts';
import { fetchLeague } from '../league/league-api';
import { useCurrentOn } from './current-updates';

// The version check refreshes these as soon as something changes. The slow interval only renews
// what depends on the clock, such as how old an answer is.
const useCurrent = <T>(
  key: string[],
  path: string,
  parse: (value: unknown) => T,
  enabled = true,
) => {
  const on = useCurrentOn();
  return useQuery({
    queryKey: ['current', ...key],
    queryFn: ({ signal }) => fetchLeague(`/api/current/${path}`, signal, parse),
    enabled: on && enabled,
    retry: 1,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: true,
  });
};

export const useCurrentGame = (gameId: string) =>
  useCurrent(
    ['game', gameId],
    `games/${encodeURIComponent(gameId)}`,
    CurrentGameResponseSchema.parse,
  );
export const useCurrentTeam = (teamId: string, enabled = true) =>
  useCurrent(
    ['team', teamId],
    `teams/${encodeURIComponent(teamId)}`,
    CurrentTeamResponseSchema.parse,
    enabled,
  );
export const useCurrentPlayer = (playerId: string) =>
  useCurrent(
    ['player', playerId],
    `players/${encodeURIComponent(playerId)}`,
    CurrentPlayerResponseSchema.parse,
  );
export const useCurrentOverview = () =>
  useCurrent(['overview'], 'overview', CurrentOverviewResponseSchema.parse);
