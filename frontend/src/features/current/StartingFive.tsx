import { useState } from 'react';
import { Link } from 'react-router';
import type { CurrentStarter } from '@nba-performance-explorer/contracts';
import { initials } from '../../ui/initials';
import { playerPortrait } from '../players/current-image';
import { surname } from './current-format';
import { useCurrentPhotos } from './current-updates';
import { StatusMark } from './StatusMark';

export function Portrait({ playerId, name }: { playerId: string; name: string }) {
  const face = playerPortrait(playerId, useCurrentPhotos());
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className="five__photo" aria-hidden="true">
      {face && face.src !== failed ? (
        <img
          src={face.src}
          width={260}
          height={190}
          alt=""
          decoding="async"
          draggable={false}
          onError={() => setFailed(face.src)}
        />
      ) : (
        <b>{initials(name)}</b>
      )}
    </span>
  );
}

/** Five portraits on one line, at every width; the frame is there before the picture is. */
export function StartingFive({
  players,
  label,
}: {
  players: readonly CurrentStarter[];
  label: string;
}) {
  return (
    <ul className="five" aria-label={label}>
      {players.map(({ player, spot, doubt }) => (
        <li key={player.playerId} className={doubt ? `is-${doubt}` : undefined}>
          <Link to={`/players/${player.playerId}`} aria-label={player.name}>
            <Portrait playerId={player.playerId} name={player.name} />
            <span className="five__spot">{spot}</span>
            <span className="five__name">{surname(player.name)}</span>
          </Link>
          {doubt ? <StatusMark status={doubt} /> : null}
        </li>
      ))}
    </ul>
  );
}
