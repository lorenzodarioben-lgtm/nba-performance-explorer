import { GameForecast } from '../predictions/Entry';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useParams } from 'react-router';
import {
  ArchiveGameIdSchema,
  LeagueGameIdSchema,
  type LeagueGameDetailResponse,
} from '@nba-performance-explorer/contracts';
import { ResearchShell } from '../research/ResearchShell';
import { SaveResearchButton } from '../my-nba/SaveResearchButton';
import { GamesArchivePage } from '../wiki-archive/GamesArchivePage';
import { SeriesContext } from '../playoffs/SeriesContext';
import { LeagueGameDetail } from './LeagueGameDetail';
import { longDate } from './game-format';

/**
 * /games/:gameId. Recorded 2024 playoff games keep their Wikipedia film-room page, with NBA.com's
 * box score and play-by-play added below; every other NBA game uses the NBA.com page.
 */
export function GameRoute() {
  const { gameId = '' } = useParams();
  if (ArchiveGameIdSchema.safeParse(gameId).success)
    return (
      <>
        <GamesArchivePage />
        <div className="fr wrap">
          <LeagueGameDetail gameId={gameId} withHero={false} />
        </div>
      </>
    );
  return <LeagueGamePage gameId={gameId} />;
}

function LeagueGamePage({ gameId }: { gameId: string }) {
  const valid = LeagueGameIdSchema.safeParse(gameId).success;
  // Reads what LeagueGameDetail below has loaded, so the page is titled by its matchup.
  const game = useQuery<LeagueGameDetailResponse>({
    queryKey: ['league', 'game', gameId],
    enabled: false,
  }).data?.game;
  const title = game
    ? `${game.away.team.abbreviation} ${game.neutralSite ? 'vs' : 'at'} ${game.home.team.abbreviation}`
    : 'Game';
  // The league gave this game a new ID: the old link moves on to it.
  if (game && game.id !== gameId) return <Navigate to={`/games/${game.id}`} replace />;
  return (
    <ResearchShell title={title}>
      <p>
        <Link to="/games">Scoreboard</Link>
        {game && /^nba:002/.test(gameId) && <GameForecast id={gameId} />}
      </p>
      {valid ? (
        <>
          {/^nba:004\d{7}$/.test(gameId) ? <SeriesContext gameId={gameId} /> : null}
          <LeagueGameDetail gameId={gameId} />
          <SaveResearchButton
            kind="analysis"
            label={game ? `${title}, ${longDate(game.date)}` : `Game ${gameId}`}
            path={`/games/${gameId}`}
          />
        </>
      ) : (
        <p role="alert">
          That is not an NBA game ID. Game pages use IDs such as nba:0022400001.{' '}
          <Link to="/games">Open the scoreboard</Link>
        </p>
      )}
    </ResearchShell>
  );
}
