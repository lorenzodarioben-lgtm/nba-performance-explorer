import { useSyncExternalStore } from 'react';

const watch = (changed: () => void) => {
  window.addEventListener('online', changed);
  window.addEventListener('offline', changed);
  return () => {
    window.removeEventListener('online', changed);
    window.removeEventListener('offline', changed);
  };
};

/**
 * Requests wait while the browser is offline and go out by themselves when it reconnects. Without
 * a word about it, a page would just seem to load forever or to show the wrong selection.
 */
export function OfflineNotice() {
  const online = useSyncExternalStore(
    watch,
    () => navigator.onLine,
    () => true,
  );
  if (online) return null;
  return (
    <p role="alert" className="notice notice--warn offline-notice">
      You are offline. What is on screen may not match your last choice; it will load
      when the connection is back.
    </p>
  );
}
