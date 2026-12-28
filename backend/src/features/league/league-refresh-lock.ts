// The refresh lock, kept apart from the archive code so the waiting refresh worker stays small.
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

export class RefreshLockedError extends Error {
  constructor(message = 'Another season refresh is already in progress.') {
    super(message);
    this.name = 'RefreshLockedError';
  }
}

/** Whether the process that wrote a lock is still running; unknown owners count as running. */
function lockOwnerAlive(lockPath: string) {
  let pid: unknown;
  try {
    pid = (JSON.parse(readFileSync(lockPath, 'utf8')) as { pid?: unknown }).pid;
  } catch {
    return true;
  }
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Acquires an exclusive lockfile in root so overlapping refresh workers never race. A lock whose
 * process has gone is taken over at once; otherwise only after staleMs, which must exceed the
 * longest run (two builder steps of up to ten minutes each).
 */
export async function withRefreshLock<T>(
  root: string,
  fn: () => Promise<T> | T,
  staleMs = 45 * 60_000,
): Promise<T> {
  const lockPath = join(root, 'refresh.lock');
  const token = `${process.pid}-${randomUUID()}`;
  const tryAcquire = () => {
    const fd = openSync(lockPath, 'wx');
    try {
      writeFileSync(
        fd,
        JSON.stringify({
          pid: process.pid,
          token,
          startedAt: new Date().toISOString(),
        }),
      );
    } finally {
      closeSync(fd);
    }
  };
  try {
    tryAcquire();
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'EEXIST') throw err;
    let stale: boolean;
    try {
      const age = Date.now() - statSync(lockPath).mtimeMs;
      stale = age > staleMs || !lockOwnerAlive(lockPath);
    } catch {
      stale = true;
    }
    if (!stale) throw new RefreshLockedError();
    try {
      unlinkSync(lockPath);
    } catch {
      // Lost race to clean up stale lock.
    }
    try {
      tryAcquire();
    } catch {
      throw new RefreshLockedError();
    }
  }
  try {
    return await fn();
  } finally {
    try {
      // Never remove a lock another worker has since taken over.
      const held = JSON.parse(readFileSync(lockPath, 'utf8')) as { token?: string };
      if (held.token === token) unlinkSync(lockPath);
    } catch {
      // Ignore cleanup race.
    }
  }
}
