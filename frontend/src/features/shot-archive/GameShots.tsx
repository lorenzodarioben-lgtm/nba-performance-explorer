import { useState } from 'react';
import { Link } from 'react-router';
import type { LeagueGameDetailResponse } from '@nba-performance-explorer/contracts';
import { Slate } from '../../ui/Slate';
import { ShotChartCard, useShots } from './ShotChartCard';

/** Every shot of one game, on the game page: both teams, one team or one player. */
export function GameShots({
  game,
  season,
}: {
  game: LeagueGameDetailResponse['game'];
  season: string;
}) {
  const [team, setTeam] = useState('');
  const [player, setPlayer] = useState('');
  const live = game.status === 'live';
  const base = { season, scope: game.type, game: game.id };
  // The unfiltered game names everyone who shot; the chart below reuses it when nothing is chosen.
  const all = useShots({ minAttempts: '1', ...base, pageSize: '200', page: '1' }, live);
  const rest = useShots(
    (all.data?.filteredAttempts ?? 0) > 200
      ? { minAttempts: '1', ...base, pageSize: '200', page: '2' }
      : null,
    live,
  );
  const shooters = new Map<string, { name: string; team: string; n: number }>();
  for (const s of [...(all.data?.shots ?? []), ...(rest.data?.shots ?? [])]) {
    const row = shooters.get(s.playerId) ?? {
      name: s.playerName,
      team: s.team.id,
      n: 0,
    };
    row.n++;
    shooters.set(s.playerId, row);
  }
  const names = [...shooters]
    .filter(([, p]) => !team || p.team === team)
    .sort((a, b) => b[1].n - a[1].n || a[1].name.localeCompare(b[1].name));
  const chosen = player ? shooters.get(player) : undefined;
  return (
    <section className="pmod" aria-labelledby="game-shots">
      <Slate
        id="game-shots"
        title="Shot chart"
        tapes={[
          { code: 'NBA.com', source: 'Shots', variant: live ? 'queried' : 'archive' },
        ]}
      />
      <div className="pbp-filters">
        <label>
          Shots by
          <select
            value={team}
            onChange={(e) => {
              setTeam(e.target.value);
              if (e.target.value && chosen && chosen.team !== e.target.value)
                setPlayer('');
            }}
          >
            <option value="">Both teams</option>
            {[game.away.team, game.home.team].map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Shooter
          <select value={player} onChange={(e) => setPlayer(e.target.value)}>
            <option value="">Everyone</option>
            {names.map(([id, p]) => (
              <option key={id} value={id}>
                {p.name} ({p.n})
              </option>
            ))}
          </select>
        </label>
      </div>
      <ShotChartCard
        params={{ ...base, team: team || undefined, players: player || undefined }}
        live={live}
      />
      <p>
        <Link to={`/games/shooting?game=${game.id}`}>
          Shooting table for every player
        </Link>
      </p>
    </section>
  );
}
