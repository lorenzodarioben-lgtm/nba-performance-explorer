import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import {
  ShotDirectorySchema,
  ShotPlayerSeasonsSchema,
  ShotResponseSchema,
  type ShotResponse,
} from '@nba-performance-explorer/contracts';
import { fetchLeague, LeagueApiError, retryUnanswered } from '../league/league-api';
import { LoadingLine } from '../../ui/DataState';
import { marksOf, periodLabel, ShotCourt } from './ShotCourt';

const percent = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1)}%`);

/** The studio address for a selection; every chart in the app links to exactly what it shows. */
export const studioPath = (params: Record<string, string | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  return `/lab/shots?${p}`;
};

export function useShots(
  params: Record<string, string | undefined> | null,
  live = false,
) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v) p.set(k, v);
  const text = p.toString();
  return useQuery({
    queryKey: ['research', 'shot-events', text],
    queryFn: ({ signal }) =>
      fetchLeague(`/api/shots?${text}`, signal, ShotResponseSchema.parse),
    enabled: params !== null,
    // A game read live can take NBA.com a while; the next try finds it ready.
    retry: retryUnanswered,
    staleTime: live ? 20_000 : 3600_000,
    refetchInterval: live ? 30_000 : false,
    refetchOnWindowFocus: live,
  });
}

/** Players, teams and shot descriptions of one season, with games once a player or team narrows it. */
export function useShotDirectory(
  season: string,
  scope: string,
  narrow: { player?: string | undefined; team?: string | undefined } = {},
  enabled = true,
) {
  const p = new URLSearchParams({ season, scope });
  if (narrow.player) p.set('player', narrow.player);
  if (narrow.team) p.set('team', narrow.team);
  return useQuery({
    queryKey: ['research', 'shot-directory', p.toString()],
    queryFn: ({ signal }) =>
      fetchLeague(`/api/shots/directory?${p}`, signal, ShotDirectorySchema.parse),
    enabled,
    retry: false,
    staleTime: 3600_000,
    refetchOnWindowFocus: false,
  });
}

/** Seasons and competitions in which a player has recorded shots, newest first. */
export function useShotSeasons(playerId: string) {
  return useQuery({
    queryKey: ['research', 'shot-seasons', playerId],
    queryFn: ({ signal }) =>
      fetchLeague(
        `/api/shots/players/${encodeURIComponent(playerId)}`,
        signal,
        ShotPlayerSeasonsSchema.parse,
      ),
    retry: false,
    staleTime: 3600_000,
    refetchOnWindowFocus: false,
  });
}

/** One court with its headline numbers. The same component draws every chart outside the studio. */
export function ShotChartFigure({
  group,
  label,
}: {
  group: ShotResponse['groups'][number];
  label: string;
}) {
  const [active, setActive] = useState<string | null>(null);
  const marks = useMemo(() => marksOf(group), [group]);
  const shot = marks.find((m) => m.id === active);
  const twos =
    group.attempts - group.distances.reduce((a, d) => a + d.threePointAttempts, 0);
  const max = Math.max(1, ...group.cells.map((c) => c.attempts));
  return (
    <figure className="shotcard">
      <ShotCourt
        view="dots"
        group={group}
        marks={marks}
        maxDensity={max}
        activeShot={active}
        onActiveShot={setActive}
        svgRef={null}
        title={label}
      />
      <figcaption>
        <b>
          {label}: {group.makes} of {group.attempts}
        </b>{' '}
        ({percent(group.fgPercentage)}), {twos} twos and {group.attempts - twos} threes
        attempted.
        {group.rim.attempts
          ? ` ${group.rim.attempts} at the rim have no measured spot.`
          : ''}
        {group.missingCoordinates
          ? ` ${group.missingCoordinates} have no recorded spot and are not drawn.`
          : ''}
        <span className="shotcard__read" aria-live="polite">
          {shot
            ? `${shot.made ? 'Made' : 'Missed'} ${shot.three ? 'three' : 'two'} from ${shot.feet} ft, ${periodLabel(shot.period)} ${shot.clock}`
            : 'White circles are makes, red crosses are misses.'}
        </span>
      </figcaption>
    </figure>
  );
}

/** A loading, empty, failed or finished chart for one selection, with its studio link. */
export function ShotChartCard({
  params,
  label,
  live = false,
}: {
  params: Record<string, string | undefined>;
  label?: string;
  live?: boolean;
}) {
  const query = useShots({ minAttempts: '1', ...params }, live);
  if (query.isPending) return <LoadingLine>Loading shots…</LoadingLine>;
  if (query.isError)
    return (
      <div role="status">
        <p>
          {query.error instanceof LeagueApiError && query.error.status === 404
            ? query.error.message
            : 'NBA.com’s shot locations are taking longer than usual to arrive.'}
        </p>
        {query.error instanceof LeagueApiError && query.error.status === 404 ? null : (
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => void query.refetch()}
          >
            Try again
          </button>
        )}
      </div>
    );
  return (
    <>
      <div className="shotcards" data-courts={query.data.groups.length}>
        {query.data.groups.map((g) => (
          <ShotChartFigure
            key={`${g.playerId}:${g.season}`}
            group={g}
            label={label ?? g.label}
          />
        ))}
      </div>
      <p>
        <Link to={studioPath(params)} className="link-arrow">
          Open in Shot Studio
        </Link>
      </p>
    </>
  );
}
