// Keeps an open page in step with the server's current information. One small request asks
// whether anything changed; only then is anything loaded again, in place, so scroll position,
// focus and open panels stay as they are.
import { useEffect, useSyncExternalStore } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  CurrentPhotosResponseSchema,
  CurrentVersionResponseSchema,
  type CurrentPhotosResponse,
  type CurrentVersionResponse,
} from '@nba-performance-explorer/contracts';
import { fetchLeague } from '../league/league-api';

type Photos = CurrentPhotosResponse['photos'];
interface CurrentState {
  /** Whether the server keeps current information; unknown until it has answered once. */
  on: boolean;
  photos: Photos;
}
let state: CurrentState = { on: false, photos: {} };
const listeners = new Set<() => void>();
export function setCurrentState(patch: Partial<CurrentState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useCurrentOn = () => useSyncExternalStore(subscribe, () => state.on);
export const useCurrentPhotos = () =>
  useSyncExternalStore(subscribe, () => state.photos);

let held: CurrentVersionResponse | null = null;

// Only acknowledge a photo revision once its request succeeds.
let loadedPhotos: string | undefined;

// One check at a time, whichever mount started it. Coming back online or into view during a
// check is remembered, so the answer is never older than that moment.
let asking = false;
let again = false;

async function check(client: QueryClient) {
  const signal = AbortSignal.timeout(10_000);
  const next = await fetchLeague(
    '/api/current/version',
    signal,
    CurrentVersionResponseSchema.parse,
  );
  const before = held;
  held = next;
  if (next.games === 'off') {
    loadedPhotos = undefined;
    if (state.on) setCurrentState({ on: false });
    return;
  }
  if (!state.on) setCurrentState({ on: true });
  if (before && (before.games !== next.games || before.rosters !== next.rosters))
    void client.invalidateQueries({ queryKey: ['current'] });
  if (before && before.rosters !== next.rosters) {
    // Teams and new names show in search and on profiles; season statistics are untouched.
    void client.invalidateQueries({ queryKey: ['players', 'profile'] });
    void client.invalidateQueries({ queryKey: ['players', 'search'] });
  }
  if (loadedPhotos !== next.photos) {
    const { photos } = await fetchLeague(
      '/api/current/photos',
      signal,
      CurrentPhotosResponseSchema.parse,
    );
    if (held !== next) return;
    loadedPhotos = next.photos;
    setCurrentState({ photos });
  }
}

/** Mounted once for the whole app. */
export function useCurrentUpdates(intervalMs = 25_000) {
  const client = useQueryClient();
  useEffect(() => {
    if (import.meta.env.MODE === 'test') return;
    const ask = async () => {
      if (asking || document.visibilityState === 'hidden') return;
      asking = true;
      try {
        await check(client);
      } catch {
        // Offline or restarting: what is on the page stays, with its own time beside it.
      } finally {
        asking = false;
      }
      if (again) {
        again = false;
        void ask();
      }
    };
    void ask();
    const timer = window.setInterval(() => void ask(), intervalMs);
    const onWake = () => {
      again = asking;
      void ask();
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('online', onWake);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('online', onWake);
    };
  }, [client, intervalMs]);
}
