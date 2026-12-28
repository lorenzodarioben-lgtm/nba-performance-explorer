import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { LeagueBracketResponseSchema } from '@nba-performance-explorer/contracts';

import { fetchLeague } from '../league/league-api';
import { ROUND_NAMES, seriesForGame } from './bracket-layout';

function seasonOfPlayoffGame(gameId: string): string | null {
  const m = /^nba:004(\d{2})\d{5}$/.exec(gameId);
  if (!m) return null;
  const yy = Number(m[1]);
  const start = yy >= 46 ? 1900 + yy : 2000 + yy;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/**
 * Where any archived playoff game (1983-84..current) sits in its series: round, game number,
 * series score after it, every other game of the series, and link to its Series Film Room.
 */
export function SeriesContext({ gameId }: { gameId: string }) {
  const season = seasonOfPlayoffGame(gameId);
  const bracket = useQuery({
    queryKey: ['league', 'bracket', season],
    queryFn: ({ signal }) =>
      fetchLeague(
        `/api/league/bracket?season=${season}`,
        signal,
        LeagueBracketResponseSchema.parse,
      ),
    enabled: season !== null,
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });
  const series = bracket.data ? seriesForGame(bracket.data.series, gameId) : null;
  if (!series) return null;
  const entry = series.games.find((g) => g.game.id === gameId)!;
  const [a, b] = series.teams;
  const [wa, wb] = entry.after;
  const state =
    wa === wb
      ? `Series tied ${wa}–${wb}`
      : `${wa > wb ? a.abbreviation : b.abbreviation} leads ${Math.max(wa, wb)}–${Math.min(wa, wb)}`;
  const clinched = series.winner && Math.max(wa, wb) === series.winsToAdvance;
  return (
    <section className="seriesctx" aria-label="This game in its series">
      <span className="seriesctx__round">
        {series.round ? ROUND_NAMES[series.round] : 'Playoff series'} · Game{' '}
        {entry.number}
      </span>
      <b className="seriesctx__state">
        {clinched
          ? `${series.winner!.abbreviation} wins the series ${Math.max(wa, wb)}–${Math.min(wa, wb)}`
          : state}
      </b>
      <ol className="seriesctx__games">
        {series.games.map((g) => (
          <li key={g.game.id}>
            <Link
              to={`/games/${g.game.id}`}
              aria-current={g.game.id === gameId ? 'page' : undefined}
              className={g.winner.id === a.id ? 'is-a' : 'is-b'}
              aria-label={`Game ${g.number}: ${g.winner.abbreviation} won ${Math.max(g.game.homeScore, g.game.awayScore)}–${Math.min(g.game.homeScore, g.game.awayScore)}`}
            >
              G{g.number}
              <span aria-hidden="true">{g.winner.abbreviation}</span>
            </Link>
          </li>
        ))}
      </ol>
      <Link
        to={`/games/series/${series.id}?game=${entry.number}`}
        className="seriesctx__go"
      >
        Open the series film room
      </Link>
    </section>
  );
}
