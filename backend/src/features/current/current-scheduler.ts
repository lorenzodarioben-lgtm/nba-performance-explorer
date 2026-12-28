// Decides when each source is worth asking again. A half-minute tick looks at what is due and
// runs one step at a time, so refreshes never overlap and a computer that wakes from sleep simply
// finds everything due. How often depends on the games: reports and starting groups are followed
// closely on game days, near tip-off most of all, and hardly at all in the summer.
import { easternWall } from './eastern-time.js';
import type { CurrentStore } from './current-store.js';
import {
  FEED_OF,
  type CurrentSync,
  type SyncResult,
  type SyncTask,
} from './current-sync.js';
import type { PhotoStore } from './photos.js';
import { RefreshLockedError, withRefreshLock } from '../league/league-refresh-lock.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
type Job = SyncTask | 'photos';
const JOBS: readonly Job[] = [
  'schedule',
  'moves',
  'rosters',
  'injuries',
  'lineups',
  'team',
  'photos',
];
const PHOTOS_AT_ONCE = 10;

/** Times until tip-off of the games that are near, in milliseconds; negative once begun. */
export function tipsNear(store: CurrentStore, now: number) {
  const out: number[] = [];
  for (const g of store.schedule.values()) {
    if (g.st !== 'scheduled') continue;
    const tip = Date.parse(g.tip ?? `${g.date}T23:59:00-05:00`);
    if (tip - now < 48 * HOUR && now - tip < 4 * HOUR) out.push(tip - now);
  }
  return out;
}

/** The normal pause after a good answer, given how close the games are. */
export function pauseFor(job: Job, tips: readonly number[], now: number): number {
  const within = (from: number, to: number) => tips.some((t) => t >= from && t <= to);
  const hour = Number(easternWall(now).slice(11, 13));
  const awake = hour >= 8;
  switch (job) {
    case 'schedule':
      return within(-4 * HOUR, 3 * HOUR)
        ? 10 * MINUTE
        : tips.length
          ? 30 * MINUTE
          : process.env.NBA_5D === '1'
            ? HOUR
            : 3 * HOUR;
    case 'moves':
      return awake ? 20 * MINUTE : HOUR;
    case 'rosters':
      return awake ? 30 * MINUTE : 2 * HOUR;
    case 'team':
      // Thirty teams in about a day.
      return 45 * MINUTE;
    case 'injuries': {
      if (!within(-HOUR, 34 * HOUR)) return 3 * HOUR;
      // Reports are published on the quarter hour and reach the site about a minute later.
      const quarter = 15 * MINUTE;
      return quarter - (now % quarter) + 75_000;
    }
    case 'lineups':
      return within(-10 * MINUTE, 90 * MINUTE)
        ? 3 * MINUTE
        : within(-3 * HOUR, 12 * HOUR)
          ? 20 * MINUTE
          : 2 * HOUR;
    case 'photos':
      return MINUTE;
  }
}

/** After failures: longer each time, never longer than an hour, and never in step. */
export const retryAfter = (failures: number, random = Math.random()) =>
  Math.min(HOUR, MINUTE * 2 ** Math.min(failures, 6)) * (0.8 + random * 0.4);

export interface SchedulerOptions {
  dir: string;
  store: CurrentStore;
  sync: CurrentSync;
  photos: PhotoStore;
  /** True while something heavier runs; steps that can wait then do. */
  busy?: () => boolean;
  now?: () => number;
  log?: (line: string) => void;
}

export class CurrentScheduler {
  private readonly due = new Map<Job, number>();
  private readonly failures = new Map<Job, number>();
  private readonly skipPhoto = new Map<number, number>();
  private running = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly options: SchedulerOptions) {
    // What another run checked moments ago need not be asked for again at start-up.
    const now = this.now();
    for (const job of JOBS) {
      if (job === 'photos' || job === 'team') {
        this.due.set(job, now + (job === 'team' ? 10 * MINUTE : 0));
        continue;
      }
      const checked = options.store.feed(FEED_OF[job]).checkedAt;
      const at = checked ? Date.parse(checked) : 0;
      const initial =
        job === 'schedule' && process.env.NBA_5D === '1'
          ? 10 * MINUTE
          : pauseFor(job, tipsNear(options.store, at), at);
      this.due.set(job, at + initial);
    }
  }
  private now() {
    return this.options.now?.() ?? Date.now();
  }

  start() {
    this.timer = setInterval(() => void this.tick(), 30_000);
    this.timer.unref();
    setTimeout(() => void this.tick(), 1500).unref();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
  /** When each step runs next (for tests and diagnosis). */
  dueAt(job: Job) {
    return this.due.get(job)!;
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const job of JOBS) {
        if (this.due.get(job)! > this.now()) continue;
        if (this.options.busy?.() && ['rosters', 'team', 'photos'].includes(job))
          continue;
        try {
          await withRefreshLock(this.options.dir, () => this.step(job), 10 * MINUTE);
        } catch (error) {
          if (error instanceof RefreshLockedError) return;
          this.failed(job, error instanceof Error ? error.message : 'Unknown failure.');
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async step(job: Job) {
    if (job === 'photos') return this.photos();
    const { store, sync } = this.options;
    const result: SyncResult = await sync.run(job);
    if (!result.ok) return this.failed(job, result.note ?? '');
    this.failures.delete(job);
    const now = this.now();
    this.due.set(
      job,
      now + pauseFor(job, tipsNear(store, now), now) + Math.random() * 20_000,
    );
    // A follow-up runs in a moment, but not again and again for the same unanswered question.
    if (result.then && (result.changed || job !== 'injuries'))
      this.due.set(result.then, Math.min(this.due.get(result.then)!, now + 2 * MINUTE));
    if (result.changed)
      this.options.log?.(
        `Current ${job}: ${result.changed} changed${result.note ? ` (${result.note})` : ''}`,
      );
  }
  private failed(job: Job, reason: string) {
    const failures = (this.failures.get(job) ?? 0) + 1;
    this.failures.set(job, failures);
    if (job === 'photos')
      this.options.store.setFeed('photos', {
        failedAt: new Date(this.now()).toISOString(),
        failure: reason.slice(0, 160),
        failures,
      });
    this.due.set(job, this.now() + retryAfter(failures));
    if (failures === 1 || failures % 10 === 0)
      this.options.log?.(`Current ${job} not updated: ${reason}`);
  }

  private async photos() {
    const { store, photos } = this.options;
    const now = this.now();
    const order = photoOrder(store, now);
    let changed = 0;
    let looked = 0;
    let failed = 0;
    for (; looked < PHOTOS_AT_ONCE; looked++) {
      const id = photos.due(
        order.ids.filter((x) => (this.skipPhoto.get(x) ?? 0) < now),
        order.moved,
      );
      if (id === null) break;
      try {
        if (await photos.refresh(id)) changed++;
      } catch (error) {
        // One bad file waits its turn again; several in a row mean the source is down.
        this.skipPhoto.set(id, now + 6 * HOUR);
        if (++failed === 3) throw error;
      }
    }
    this.failures.delete('photos');
    store.setFeed('photos', {
      checkedAt: new Date(this.now()).toISOString(),
      failure: null,
      failures: 0,
      ...(changed ? { changedAt: new Date(this.now()).toISOString() } : {}),
    });
    // Half a minute between small batches at first; then an hourly look for what is due.
    this.due.set('photos', this.now() + (looked === PHOTOS_AT_ONCE ? 25_000 : HOUR));
  }
}

/** Rostered players, those in the next games first; and who has moved in the last month. */
export function photoOrder(store: CurrentStore, now: number) {
  const soon = new Set<number>();
  for (const g of store.schedule.values()) {
    const tip = g.tip ? Date.parse(g.tip) : Number.NaN;
    if (tip > now - 4 * HOUR && tip < now + 48 * HOUR) soon.add(g.home).add(g.away);
  }
  const since = new Date(now - 30 * 24 * HOUR).toISOString().slice(0, 10);
  const moved = new Set<number>();
  const ids: number[] = [];
  const later: number[] = [];
  for (const m of store.members.values()) {
    if (m.date && m.date >= since) moved.add(m.id);
    if (m.team) (soon.has(m.team) ? ids : later).push(m.id);
  }
  // The faces most likely to be looked for come first.
  const points = (id: number) => store.profiles.get(id)?.points ?? 0;
  const order = (list: number[]) => list.sort((a, b) => points(b) - points(a));
  return { ids: [...order(ids), ...order(later)], moved };
}
