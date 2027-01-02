import { scoreboardQuery, snapshotQuery } from './features/league/scoreboard-query';
import { QueryClient } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppRoot } from './AppRoot';
import './styles.css';

// Enable the JS-gated motion system (scroll reveals, hero load animation). Set before first render
// so the pre-reveal hidden states apply on the first paint. A no-JS or reduced-motion visitor never
// receives these classes, so the final layout is always shown statically.
document.documentElement.classList.add('js');

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 30 * 60_000,
      refetchOnWindowFocus: false,
    },
  },
});

// A direct scoreboard visit can start both validated requests during chunk loading.
// Dated and filtered links use their own archive and month selection logic.
if (location.pathname === '/games' && !location.search) {
  void queryClient.prefetchQuery(scoreboardQuery(''));
  void queryClient.prefetchQuery(snapshotQuery);
}

// Only the hosted preview sends these events. Reuse the normal validated
// query functions so a background refresh preserves focus and current data.
if (import.meta.env.MODE === 'preview6c') {
  window.addEventListener('nba:refresh', (event) => {
    const url = new URL((event as CustomEvent<string>).detail, location.origin);
    const keyMap: Record<string, readonly unknown[]> = {
      '/api/shots': ['research', 'shot-events', url.searchParams.toString()],
      '/api/league/games': ['league', 'games', url.searchParams.toString()],
      '/api/league/snapshot': ['league', 'snapshot'],
      '/api/league/calendar': ['league', 'calendar', url.searchParams.get('month')],
      '/api/league/honours': ['league', 'honours'],
      '/api/league/eras': ['league', 'eras'],
      '/api/league/records': ['league', 'records', url.searchParams.toString()],
      '/api/league/leaders': ['league', 'leaders', url.searchParams.toString()],
      '/api/league/team-rankings': [
        'league',
        'team-rankings',
        url.searchParams.toString(),
      ],
      '/api/league/bracket': [
        'league',
        'bracket',
        url.searchParams.get('season') ?? 'latest',
      ],
      '/api/league/standings-race': [
        'league',
        'standings-race',
        url.searchParams.get('season') ?? 'latest',
      ],
      '/api/league/team-season': [
        'league',
        'team-season',
        url.searchParams.get('team'),
        url.searchParams.get('season') ?? 'latest',
      ],
      '/api/current/overview': ['current', 'overview'],
      '/api/league/standings': ['league', 'standings', url.searchParams.get('season')],
      '/api/league/standings/current': ['league', 'standings', 'current'],
    };
    const one =
      /^\/api\/(league|current)\/(games|players|teams)\/([^/]+)(\/play-by-play)?$/.exec(
        url.pathname,
      );
    if (one && !(one[1] === 'league' && one[2] === 'teams')) {
      const [, area, kind, id, plays] = one;
      void queryClient.refetchQueries(
        {
          queryKey: [area, plays ? 'pbp' : kind!.slice(0, -1), decodeURIComponent(id!)],
          type: 'active',
        },
        { cancelRefetch: false },
      );
      return;
    }
    const teamMatch = /^\/api\/league\/teams\/(.+)$/.exec(url.pathname);
    const key = teamMatch
      ? [
          'league',
          'team',
          decodeURIComponent(teamMatch[1]!),
          url.searchParams.get('season'),
        ]
      : keyMap[url.pathname];
    if (key) {
      void queryClient.refetchQueries(
        { queryKey: key, exact: true, type: 'active' },
        { cancelRefetch: false },
      );
    }
  });
}

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Root element was not found.');
}

createRoot(rootElement).render(
  <StrictMode>
    <AppRoot queryClient={queryClient} />
  </StrictMode>,
);
