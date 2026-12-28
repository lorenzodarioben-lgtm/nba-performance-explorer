import { Link } from 'react-router';
import type { LeagueGameDetailResponse } from '@nba-performance-explorer/contracts';
import { TeamLogo } from '../../ui/TeamLogo';
import { PlayerAvatar } from '../../ui/PlayerAvatar';
import { useCurrentGame } from './current-queries';
import { MatchupSheet } from './MatchupSheet';
import { surname } from './current-format';

/** Before tip-off: the sheet, directly below the score line. */
export function GameNow({ gameId }: { gameId: string }) {
  const { data } = useCurrentGame(gameId);
  return data?.recorded ? <MatchupSheet data={data} /> : null;
}

/** Once a game has begun: what was known before it, folded away and never rewritten. */
export function PregameRecord({ gameId }: { gameId: string }) {
  const { data } = useCurrentGame(gameId);
  if (
    !data?.recorded ||
    !data.teams.some((t) => t.listed.length || t.starters.players.length)
  )
    return null;
  return (
    <details className="pregame">
      <summary>
        <span>Before tip-off</span>
        <small>Injury report and starters as they stood</small>
      </summary>
      <MatchupSheet data={data} />
    </details>
  );
}

type Box = NonNullable<LeagueGameDetailResponse['box']>;
/** Live only: the ten on the floor now, with the actual starters marked apart from them. */
export function OnTheFloor({ box }: { box: Box }) {
  const teams = box.teams
    .slice()
    .sort((a, b) => Number(a.home) - Number(b.home))
    .map((t) => ({ ...t, on: t.players.filter((p) => p.onCourt) }));
  if (teams.some((t) => t.on.length !== 5)) return null;
  return (
    <section className="floor" aria-label="On the floor">
      {teams.map((t) => (
        <div key={t.team.id}>
          <h3>
            <TeamLogo team={t.team} size={22} />
            {t.team.abbreviation} on the floor
          </h3>
          <ul>
            {t.on.map((p) => (
              <li key={p.playerId}>
                <PlayerAvatar playerId={p.playerId} name={p.name} size={36} />
                <span>
                  <Link to={`/players/${p.playerId}`} aria-label={p.name}>
                    {surname(p.name)}
                  </Link>
                  <small>
                    {p.stats.pts ?? 0} pts{p.starter ? ' · started' : ''}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
