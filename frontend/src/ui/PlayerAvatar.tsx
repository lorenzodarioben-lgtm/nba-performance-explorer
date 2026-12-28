import { useState } from 'react';
import { useCurrentPhotos } from '../features/current/current-updates';
import { playerFace } from '../features/players/current-image';
import { initials } from './initials';

/**
 * A compact round face for lists and tables, keyed by NBA person id. Players without a verified
 * photo show their initials, never another player's face. Decorative: the name is printed beside it.
 */
export function PlayerAvatar({
  playerId,
  name,
  size = 32,
  className = '',
}: {
  playerId: string;
  name: string;
  size?: number;
  className?: string;
}) {
  const face = playerFace(playerId, useCurrentPhotos());
  const [failed, setFailed] = useState<string | null>(null);
  const box = { width: size, height: size };
  return face && face.src !== failed ? (
    <img
      className={`pavatar ${face.cutout ? 'pavatar--cutout' : ''} ${className}`}
      src={face.src}
      width={size}
      height={size}
      style={box}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailed(face.src)}
      data-player-photo={playerId}
    />
  ) : (
    <span
      className={`pavatar pavatar--initials ${className}`}
      style={{ ...box, fontSize: Math.max(9, Math.round(size * 0.36)) }}
      aria-hidden="true"
      data-player-photo="none"
    >
      {initials(name)}
    </span>
  );
}
