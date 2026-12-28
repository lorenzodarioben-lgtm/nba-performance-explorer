// One serial, fresh, season-only pull. Only the small active pointer is replaced.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NbaLiveClient } from '../features/league/league-live.js';
import {
  RefreshLockedError,
  withRefreshLock,
} from '../features/league/league-refresh-lock.js';
import { readSlots } from '../features/league/league-refresh-slots.js';

const root = resolve(process.env.NBA_REFRESH_DIR || 'test-results/league-refresh');
mkdirSync(root, { recursive: true });

try {
  await withRefreshLock(root, async () => {
    const feed = await new NbaLiveClient().schedule();
    const season = (feed.value as { leagueSchedule?: { seasonYear?: string } })
      .leagueSchedule?.seasonYear;
    if (!season || !/^\d{4}-\d{2}$/.test(season))
      throw Error('Unknown schedule season');
    const dir = mkdtempSync(join(root, 'season-'));
    const cache = join(dir, 'raw');
    const run = (script: string, ...args: string[]) =>
      execFileSync(
        process.execPath,
        [
          '--max-old-space-size=128',
          fileURLToPath(new URL(script, import.meta.url)),
          ...args,
          '--cache',
          cache,
          '--write',
          '--output',
          dir,
        ],
        { stdio: 'inherit', timeout: 600000, windowsHide: true },
      );
    let accepted = false;
    try {
      // Games whose feeds disagreed last time are compared again, however old they are now.
      const last = readSlots(root)
        .map((slot) => join(root, slot))
        .find((path) => existsSync(join(path, `${season}.summary.json.gz`)));
      run(
        'build-league-archive.js',
        '--seasons',
        season,
        ...(last ? ['--prior', last] : []),
      );
      run('build-league-extras.js', '--rosters', '--from', season, '--to', season);
      rmSync(cache, { recursive: true, force: true });
      // Shots, plays and lineups follow the results. If NBA.com will not give them now, the
      // results still update and the shots already held stay as they were.
      const events = join(dir, 'events');
      const prior = readSlots(root)
        .map((slot) => join(root, slot, 'events'))
        .find((path) => existsSync(path));
      try {
        execFileSync(
          process.execPath,
          [
            '--max-old-space-size=128',
            fileURLToPath(new URL('refresh-events.js', import.meta.url)),
            '--slot',
            dir,
            ...(prior ? ['--prior', prior] : []),
          ],
          { stdio: 'inherit', timeout: 600000, windowsHide: true },
        );
      } catch (error) {
        console.warn(
          'Shots, plays and lineups were not updated:',
          error instanceof Error ? error.message.split('\n')[0] : '',
        );
        rmSync(events, { recursive: true, force: true });
        if (prior) cpSync(prior, events, { recursive: true });
      }
      // Loaded only now: the archive code would otherwise sit in memory while the builders run.
      const { buildPlayerSliceIndex, cleanupOrphanSlots, promote } =
        await import('../features/league/league-refresh.js');
      buildPlayerSliceIndex(dir, season);
      promote(root, basename(dir));
      accepted = true;
      console.log('Promoted', season, basename(dir));
      cleanupOrphanSlots(root, 0);
    } finally {
      if (!accepted) rmSync(dir, { recursive: true, force: true });
    }
  });
} catch (err) {
  if (err instanceof RefreshLockedError) {
    console.log('Skipped refresh:', err.message);
    process.exit(0);
  }
  // The server shows this reason; an exit code alone explains nothing.
  const reason = err instanceof Error ? err.message.split('\n')[0]! : 'Unknown error';
  if (process.send) await new Promise((done) => process.send!({ reason }, done));
  throw err;
}
