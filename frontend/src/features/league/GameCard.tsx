import { Link } from 'react-router';
import type { LeagueGameSummary } from '@nba-performance-explorer/contracts';
import { TeamLogo } from '../../ui/TeamLogo';
import { seasonOfDate } from '../teams/teamLogos';
import { longDate, statusLine } from './game-format';

export function GameCard({
  game: g,
  showDate = false,
  news = null,
}: {
  game: LeagueGameSummary;
  showDate?: boolean;
  /** Notable absences and doubts, before tip-off. */
  news?: string | null;
}) {
  const scored = g.home.score !== null && g.away.score !== null;
  const awayWon = scored && g.status === 'final' && g.away.score! > g.home.score!;
  const homeWon = scored && g.status === 'final' && g.home.score! > g.away.score!;
  const season = seasonOfDate(g.date);
  const side = (s: LeagueGameSummary['home'], won: boolean) => (
    <span className={`scorecard__team scorecard__team--logo ${won ? 'is-won' : ''}`}>
      <TeamLogo team={s.team} season={season} size={22} />
      <b>{s.team.abbreviation}</b>
      <span>{s.team.name}</span>
      {s.score === null && s.record ? (
        <small className="scorecard__record">{s.record}</small>
      ) : (
        <em>{s.score ?? ''}</em>
      )}
    </span>
  );
  return (
    <Link
      to={`/games/${g.id}`}
      className={`scorecard scorecard--${g.status}`}
      aria-label={`${g.away.team.name}${scored ? ` ${g.away.score}` : ''} at ${g.home.team.name}${scored ? ` ${g.home.score}` : ''}, ${statusLine(g)}${showDate ? `, ${longDate(g.date)}` : ''}${news ? `. ${news}` : ''}`}
    >
      <span className="scorecard__status">
        {statusLine(g)}
        <span>
          {showDate
            ? longDate(g.date)
            : (g.label ?? (g.neutralSite ? 'Neutral site' : ''))}
        </span>
      </span>
      {side(g.away, awayWon)}
      {side(g.home, homeWon)}
      {news && g.status === 'scheduled' ? (
        <small className="scorecard__note">{news}</small>
      ) : null}
      {g.note && g.status !== 'final' ? (
        <small className="scorecard__note">{g.note}</small>
      ) : null}
    </Link>
  );
}
