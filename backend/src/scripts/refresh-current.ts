// Brings rosters, moves, injury reports, starting groups and the schedule up to date once, using
// the same steps and lock as the running server. Safe to run while the server is up: it shows
// what was written, and the server picks it up by itself.
//   npm run refresh:current -- [--dir <folder>] [--only schedule,moves,rosters,team,injuries,lineups]
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createSourceFetch } from '../features/current/current-http.js';
import { currentDirectory } from '../features/current/current-dir.js';
import { CurrentStore } from '../features/current/current-store.js';
import {
  CurrentSync,
  FEED_OF,
  type SyncResult,
  type SyncTask,
} from '../features/current/current-sync.js';
import { NbaLiveClient } from '../features/league/league-live.js';
import {
  RefreshLockedError,
  withRefreshLock,
} from '../features/league/league-refresh-lock.js';

const { values } = parseArgs({
  options: { dir: { type: 'string' }, only: { type: 'string' } },
});
const dir = values.dir ? resolve(values.dir) : currentDirectory();
if (!dir) {
  console.error(
    'Give a folder: --dir <folder>, or set NBA_CURRENT_DIR or NBA_REFRESH_DIR.',
  );
  process.exit(2);
}
const only = values.only?.split(',').map((t) => t.trim());
const unknown = only?.find((t) => !(t in FEED_OF));
if (unknown) {
  console.error(`Unknown step: ${unknown}. Use ${Object.keys(FEED_OF).join(', ')}.`);
  process.exit(2);
}
mkdirSync(dir, { recursive: true });

const show = (r: SyncResult) =>
  console.log(
    `${r.ok ? 'ok    ' : 'failed'} ${r.task.padEnd(9)} ${r.ok ? `${r.changed} changed` : 'kept what was there'}${r.note ? ` (${r.note})` : ''}`,
  );
// The server holds the lock only for the seconds one step takes.
for (let attempt = 0; ; attempt++)
  try {
    const results = await withRefreshLock(
      dir,
      async () => {
        const store = new CurrentStore(dir);
        if (store.state.replay)
          throw new Error('This folder holds a replay, not current information.');
        const live = new NbaLiveClient({ timeoutMs: 30_000 });
        const sync = new CurrentSync({
          store,
          fetch: createSourceFetch(),
          schedule: () => live.freshSchedule(),
        });
        if (!only) return sync.all(show);
        const out: SyncResult[] = [];
        for (const task of only as SyncTask[]) {
          out.push(await sync.run(task));
          show(out.at(-1)!);
        }
        return out;
      },
      10 * 60_000,
    );
    process.exitCode = results.every((r) => r.ok) ? 0 : 1;
    break;
  } catch (error) {
    if (!(error instanceof RefreshLockedError)) throw error;
    if (attempt === 20) {
      console.error('Another update is still running; nothing was changed.');
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
