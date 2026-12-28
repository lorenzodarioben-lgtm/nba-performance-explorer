import { usePredictionSeason } from './usePredictionSeason';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router';

export function OutlookLink({
  season,
  team,
}: {
  season?: string | null;
  team?: string | null;
}) {
  const s = usePredictionSeason();
  if (!s?.available || !s.paths || (season && season !== s.season)) return null;
  return (
    <>
      {' · '}
      <Link to={'/predictions/season' + (team ? '?team=' + team : '')}>
        {team ? team + ' outlook' : 'Projected standings'}
      </Link>
    </>
  );
}
export function PlayerForecast({ player, team }: { player: string; team: string }) {
  const selected = new URLSearchParams(useLocation().search).get('season');
  const query = useQuery({
    queryKey: ['forecast-player', player],
    retry: false,
    staleTime: 60000,
    queryFn: async ({ signal }) => {
      const r = await fetch(
        '/api/predictions/context?player=' + encodeURIComponent(player),
        { signal },
      );
      if (!r.ok) throw Error();
      return r.json() as Promise<{
        season: string;
        snapshot: string;
        paths: number;
        player: { team: string } | null;
      }>;
    },
  });
  const data = query.data;
  if (
    !data?.paths ||
    team !== data.player?.team ||
    (selected && selected !== data.season)
  )
    return null;
  return (
    <Link
      className="link-arrow"
      to={
        '/predictions/what-if?' +
        new URLSearchParams({ player, team, kind: 'out', snapshot: data.snapshot })
      }
    >
      What if they miss time?
    </Link>
  );
}
export function GameForecast({ id }: { id: string }) {
  const q = useQuery({
    queryKey: ['forecast-link', id],
    retry: false,
    staleTime: 60000,
    queryFn: async ({ signal }) => {
      const r = await fetch(
        '/api/predictions/context?game=' + encodeURIComponent(id.slice(-10)),
        { signal },
      );
      if (!r.ok) throw Error();
      return r.json() as Promise<{ found: boolean; snapshot: string }>;
    },
  });
  return q.data?.found ? (
    <>
      {' · '}
      <Link
        to={'/predictions/games?game=' + id.slice(-10) + '&snapshot=' + q.data.snapshot}
      >
        Pregame forecast
      </Link>
    </>
  ) : null;
}
