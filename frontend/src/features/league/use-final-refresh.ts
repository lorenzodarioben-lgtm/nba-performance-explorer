import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  LeagueSeasonsResponseSchema,
  type LeagueGameSummary,
} from '@nba-performance-explorer/contracts';
import { fetchLeague } from './league-api';

const LEAGUE_VIEWS = [
  'standings',
  'snapshot',
  'games',
  'calendar',
  'leaders',
  'team',
  'pbp',
  'seasons',
  'movement',
  'distribution',
  'team-rankings',
  'player',
  'eras',
  'records',
  'honours',
  'lineups',
  'standings-race',
  'bracket',
  'series',
  'team-season',
  'status',
] as const;

export function useFinalRefresh(games: readonly LeagueGameSummary[]) {
  const client = useQueryClient();
  const previous = useRef(new Set<string>());
  useEffect(() => {
    const ended = games.filter(
      (g) => g.status === 'final' && previous.current.has(g.id),
    );
    previous.current = new Set(
      games
        .filter((g) => g.status === 'live' || g.status === 'scheduled')
        .map((g) => g.id),
    );
    if (!ended.length) return;
    for (const view of LEAGUE_VIEWS) {
      void client.invalidateQueries({ queryKey: ['league', view] });
    }
    for (const g of ended) {
      void client.invalidateQueries({ queryKey: ['league', 'game', g.id] });
      void client.invalidateQueries({ queryKey: ['league', 'pbp', g.id] });
    }
  }, [games, client]);
}

/**
 * Watches the server's active league archive generation (via the lightweight /api/league/seasons
 * endpoint) so already-open browser tabs automatically pick up newly promoted refresh snapshots
 * without a manual reload or rebuild.
 */
export function useArchiveGenerationRefresh(intervalMs = 60_000) {
  const client = useQueryClient();
  const fingerprint = useRef<string | null>(null);
  useEffect(() => {
    if (import.meta.env.MODE === 'test') return;
    let active = true;
    const check = async () => {
      if (!active || document.visibilityState === 'hidden') return;
      try {
        // Share the request with mounted season pickers, including the initial navigation.
        const data = await client.fetchQuery({
          queryKey: ['league', 'seasons'],
          queryFn: ({ signal }) =>
            fetchLeague(
              '/api/league/seasons',
              signal,
              LeagueSeasonsResponseSchema.parse,
            ),
          staleTime: Math.min(5000, intervalMs / 2),
          retry: false,
        });
        if (!active) return;
        const latest = data.seasons.at(-1);
        const next = [
          data.provenance.retrievedAt ?? '',
          latest?.season ?? '',
          latest?.regularSeasonGames ?? 0,
          latest?.playoffGames ?? 0,
          latest?.lastDate ?? '',
        ].join('|');
        if (fingerprint.current !== null && fingerprint.current !== next) {
          void client.invalidateQueries({
            queryKey: ['league'],
            predicate: (query) => query.queryKey[1] !== 'seasons',
          });
        }
        fingerprint.current = next;
      } catch {
        // Offline or server restarting: keep current cached view and retry next tick.
      }
    };
    void check();
    const timer = window.setInterval(() => {
      void check();
    }, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [client, intervalMs]);
}
