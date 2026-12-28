import { Link } from 'react-router';
import type { CurrentNextGame } from '@nba-performance-explorer/contracts';
import { TeamLogo } from '../../ui/TeamLogo';
import { longDate } from '../league/game-format';
import { localTime } from './current-format';

/** The next matchup as one link: both marks, the opponent and the tip-off in local time. */
export function NextGame({ game, teamId }: { game: CurrentNextGame; teamId: string }) {
  const home = game.home.id === teamId;
  const other = home ? game.away : game.home;
  return (
    <Link to={`/games/${game.gameId}`} className="nextgame">
      <TeamLogo team={other} size={40} />
      <span>
        <small>Next game</small>
        <b>
          {home ? 'vs' : 'at'} {other.name}
        </b>
      </span>
      <time dateTime={game.startTimeUtc ?? game.date}>
        {game.startTimeUtc ? localTime(game.startTimeUtc) : longDate(game.date)}
      </time>
    </Link>
  );
}
