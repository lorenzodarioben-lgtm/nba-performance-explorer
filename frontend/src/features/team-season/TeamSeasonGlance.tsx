import { useQuery } from '@tanstack/react-query';
import { LeagueTeamSeasonResponseSchema } from '@nba-performance-explorer/contracts';

import { fetchLeague, seasonDisplay } from '../league/league-api';
import { signed } from './team-season-format';

/**
 * A team hub's one-line summary of the season in view (the newest when none is chosen), from the
 * same cached query as the season room, so both always show the same season. Renders nothing until
 * the data is there, and nothing if it never arrives.
 */
export function TeamSeasonGlance({ team, season }: { team: string; season?: string }) {
  const query = useQuery({
    queryKey: ['league', 'team-season', team, season ?? 'latest'],
    queryFn: ({ signal }) =>
      fetchLeague(
        `/api/league/team-season?${new URLSearchParams({ team, ...(season ? { season } : {}) })}`,
        signal,
        LeagueTeamSeasonResponseSchema.parse,
      ),
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });
  const data = query.data;
  if (!data) return null;
  const by = Object.fromEntries(data.splits.map((s) => [s.key, s]));
  const all = by.all!;
  return (
    <dl className="glance" aria-label={`${seasonDisplay(data.season)} at a glance`}>
      {season ? null : (
        <div>
          <dt>Season</dt>
          <dd>{seasonDisplay(data.season)}</dd>
        </div>
      )}
      <div>
        <dt>Record</dt>
        <dd>
          {all.wins}–{all.losses}
        </dd>
      </div>
      <div>
        <dt>Margin</dt>
        <dd>{signed(all.marginPerGame, 1)}</dd>
      </div>
      {by.home && by.away ? (
        <div>
          <dt>Home · Away</dt>
          <dd>
            {by.home.wins}–{by.home.losses} · {by.away.wins}–{by.away.losses}
          </dd>
        </div>
      ) : null}
      {data.longestWinStreak ? (
        <div>
          <dt>Best streak</dt>
          <dd>{data.longestWinStreak.length} W</dd>
        </div>
      ) : null}
    </dl>
  );
}
