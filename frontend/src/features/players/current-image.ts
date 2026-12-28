import type { CurrentPhotosResponse } from '@nba-performance-explorer/contracts';
import { createApiUrl } from '../../shared/api/createApiUrl';
import { useCurrentPhotos } from '../current/current-updates';
import { getPlayerImage, type PlayerImage } from './playerImages';

type Photos = CurrentPhotosResponse['photos'];
/** The day the bundled portraits were taken from NBA.com. */
const BUNDLED = '2026-10-17';

/** The league's newer portrait, when the server holds one that beats the bundled picture. */
function newer(playerId: string, photos: Photos) {
  const photo = Object.hasOwn(photos, playerId) ? photos[playerId] : undefined;
  if (!photo) return null;
  const bundled = getPlayerImage(playerId);
  return !bundled?.thumb || (photo.modified ?? '') > BUNDLED ? photo : null;
}
const url = (playerId: string, v: string, large = false) =>
  createApiUrl(`/api/current/photos/${playerId}${large ? '/large' : ''}?v=${v}`);

/** A small face for lists. `cutout` marks a full portrait rather than a square face crop. */
export function playerFace(playerId: string, photos: Photos) {
  const photo = newer(playerId, photos);
  if (photo) return { src: url(playerId, photo.v), cutout: true };
  const thumb = getPlayerImage(playerId)?.thumb;
  return thumb ? { src: thumb, cutout: false } : null;
}
/** The portrait cut-out for a starting group: always a headshot, never a game photograph. */
export function playerPortrait(playerId: string, photos: Photos) {
  const photo = Object.hasOwn(photos, playerId) ? photos[playerId] : undefined;
  if (photo) return { src: url(playerId, photo.v), cutout: true };
  return playerFace(playerId, photos);
}

/** Game photography stays; a bundled headshot gives way to a newer one, and gaps are filled. */
export function currentPlayerImage(
  playerId: string,
  photos: Photos,
): PlayerImage | undefined {
  const bundled = getPlayerImage(playerId);
  if (bundled?.kind === 'action') return bundled;
  const photo = bundled ? newer(playerId, photos) : photos[playerId];
  if (!photo) return bundled;
  const src = url(playerId, photo.v, true);
  return {
    name: bundled?.name ?? '',
    group: 'current',
    kind: 'headshot',
    src,
    srcSet: `${url(playerId, photo.v)} 260w, ${src} 1040w`,
    width: 1040,
    height: 760,
    objectPosition: 'center top',
    alt: bundled?.alt ?? 'NBA.com headshot',
  };
}
export const useCurrentPlayerImage = (playerId: string) =>
  currentPlayerImage(playerId, useCurrentPhotos());
