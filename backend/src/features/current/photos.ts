// The league's own player portraits, kept on disk by content. A new file is only used once it
// has proved to be a whole picture of the right size that is not the league's grey silhouette;
// until then the picture already held stays in use.
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import { URLS } from './nba-feeds.js';
import { SourceError, type SourceFetch } from './current-http.js';
import { writeAtomic } from './current-store.js';

const DAY = 24 * 3600_000;
type Size = 'small' | 'large';
const SHAPE: Record<Size, readonly [width: number, height: number]> = {
  small: [260, 190],
  large: [1040, 760],
};
/** The silhouette served for an ID without a portrait, as of December 2026. */
const SILHOUETTES = [
  'b3ebe78bfd1cecb8880e51e6a48c9093c5cfb7065f981826d12fb4c01a1b0965',
  'e366885fc4212e3a4100f49ed48ad866fd05b32e2d25898c2c24205e789e2632',
];
const MAX_LARGE_FILES = 150;
/** Missing portraits are asked for again after one, three, then every seven days. */
const RETRY_DAYS = [1, 3, 7];

interface PhotoEntry {
  /** Content version of the picture in use; null while there is none. */
  v: string | null;
  modified: string | null;
  etag: string | null;
  checkedAt: string;
  /** Checks in a row that found no picture. */
  misses: number;
}
interface PhotoIndex {
  version: 1;
  silhouettes: string[];
  probedAt: string | null;
  photos: Record<string, PhotoEntry>;
}

const sha = (body: Uint8Array) => createHash('sha256').update(body).digest('hex');

/** Whether a file is a complete PNG of the expected size. */
export function isPortrait(body: Buffer, size: Size) {
  const [width, height] = SHAPE[size];
  return (
    body.length > 1500 &&
    body.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
    body.readUInt32BE(16) === width &&
    body.readUInt32BE(20) === height &&
    body.subarray(-8, -4).toString('latin1') === 'IEND'
  );
}

export class PhotoStore {
  private readonly dir: string;
  private index: PhotoIndex = {
    version: 1,
    silhouettes: [],
    probedAt: null,
    photos: {},
  };
  private stamp = 0;
  private readonly loading = new Map<string, Promise<string | null>>();
  private queue: Promise<unknown> = Promise.resolve();
  private waiting = 0;

  constructor(
    root: string,
    private readonly fetch: SourceFetch,
    private readonly now: () => number = Date.now,
  ) {
    this.dir = join(root, 'photos');
    mkdirSync(join(this.dir, 'large'), { recursive: true });
    this.sync();
  }

  sync() {
    try {
      const path = join(this.dir, 'index.json');
      const { mtimeMs } = statSync(path);
      if (mtimeMs === this.stamp) return;
      const next = JSON.parse(readFileSync(path, 'utf8')) as PhotoIndex;
      if (next.version === 1) this.index = next;
      this.stamp = mtimeMs;
    } catch {
      // Nothing kept yet, or a file being replaced: the last good index stands.
    }
  }
  private save() {
    const path = join(this.dir, 'index.json');
    writeAtomic(path, JSON.stringify(this.index));
    this.stamp = statSync(path).mtimeMs;
  }

  /** Changes when any picture does. */
  version() {
    this.sync();
    let n = 0;
    let latest = '';
    for (const p of Object.values(this.index.photos))
      if (p.v) {
        n++;
        const key = `${p.modified ?? ''}${p.v}`;
        if (key > latest) latest = key;
      }
    return `${n}-${sha(Buffer.from(latest)).slice(0, 8)}`;
  }

  /** Pictures in use, by player. */
  all(): Record<string, { v: string; modified: string | null }> {
    this.sync();
    return Object.fromEntries(
      Object.entries(this.index.photos).flatMap(([id, p]) =>
        p.v ? [[id, { v: p.v, modified: p.modified }]] : [],
      ),
    );
  }

  small(playerId: number) {
    this.sync();
    const v = this.index.photos[playerId]?.v;
    const path = v ? join(this.dir, `${playerId}-${v}.png`) : null;
    return path && existsSync(path) ? { path, v: v! } : null;
  }

  /**
   * The first of these players whose portrait is due a look. `moved` marks players who changed
   * teams lately: the league replaces those portraits within days.
   */
  due(playerIds: readonly number[], moved: ReadonlySet<number>) {
    const now = this.now();
    return (
      playerIds.find((id) => {
        const p = this.index.photos[id];
        if (!p) return true;
        const days = !p.v
          ? (RETRY_DAYS[Math.min(p.misses, RETRY_DAYS.length) - 1] ?? 1)
          : moved.has(id)
            ? 1
            : 14;
        return now - Date.parse(p.checkedAt) >= days * DAY;
      }) ?? null
    );
  }

  /** Learns what the league serves for an ID with no portrait, in case it was redrawn. */
  private async learnSilhouette() {
    const { probedAt } = this.index;
    if (probedAt && this.now() - Date.parse(probedAt) < 7 * DAY) return;
    this.index.probedAt = new Date(this.now()).toISOString();
    try {
      const got = await this.fetch(URLS.portrait(1, 'small'), PNG(200_000));
      if (got.body) {
        const s = sha(got.body);
        if (!this.index.silhouettes.includes(s))
          this.index.silhouettes = [...this.index.silhouettes, s].slice(-6);
      }
    } catch (error) {
      if (!(error instanceof SourceError && error.absent)) this.index.probedAt = null;
    }
  }
  private isSilhouette(body: Buffer) {
    const s = sha(body);
    return SILHOUETTES.includes(s) || this.index.silhouettes.includes(s);
  }

  /** Looks at one player's portrait; true when a new picture came into use. */
  async refresh(playerId: number): Promise<boolean> {
    this.sync();
    await this.learnSilhouette();
    const old = this.index.photos[playerId];
    const checkedAt = new Date(this.now()).toISOString();
    let got;
    try {
      got = await this.fetch(URLS.portrait(playerId, 'small'), {
        ...PNG(200_000),
        etag: old?.etag,
      });
    } catch (error) {
      if (!(error instanceof SourceError && error.absent)) throw error;
      got = null;
    }
    const usable = got?.body && !this.isSilhouette(got.body) ? got.body : null;
    if (got?.body && !isPortrait(got.body, 'small'))
      throw new SourceError('Sent a damaged or unexpected picture.');
    if (got && !got.body) {
      // Unchanged, whichever answer that was: a portrait, or still none.
      this.index.photos[playerId] = {
        ...old!,
        checkedAt,
        misses: old!.v ? 0 : old!.misses + 1,
      };
      this.save();
      return false;
    }
    if (!usable) {
      // A portrait taken away does not take the held one off the page.
      this.index.photos[playerId] = {
        v: old?.v ?? null,
        modified: old?.modified ?? null,
        etag: got?.etag ?? null,
        checkedAt,
        misses: (old?.misses ?? 0) + 1,
      };
      this.save();
      return false;
    }
    const v = sha(usable).slice(0, 12);
    writeAtomic(join(this.dir, `${playerId}-${v}.png`), usable);
    this.index.photos[playerId] = {
      v,
      modified: got!.lastModified,
      etag: got!.etag,
      checkedAt,
      misses: 0,
    };
    this.save();
    if (old?.v && old.v !== v) this.remove(join(this.dir, `${playerId}-${old.v}.png`));
    return old?.v !== v;
  }

  /**
   * The large portrait, fetched when a page first asks for it. Named after the small one's
   * version, so a new portrait is fetched afresh. Requests wait their turn; a long line is
   * refused rather than held in memory.
   */
  async large(playerId: number): Promise<{ path: string; v: string } | null> {
    const small = this.small(playerId);
    if (!small) return null;
    const path = join(this.dir, 'large', `${playerId}-${small.v}.png`);
    if (existsSync(path)) return { path, v: small.v };
    let pending = this.loading.get(path);
    if (!pending) {
      if (this.waiting >= 12) return null;
      this.waiting++;
      pending = this.queue
        .then(async () => {
          const got = await this.fetch(URLS.portrait(playerId, 'large'), {
            ...PNG(1_500_000),
            timeoutMs: 8000,
          });
          if (
            !got.body ||
            !isPortrait(got.body, 'large') ||
            this.isSilhouette(got.body)
          )
            return null;
          writeAtomic(path, got.body);
          this.trimLarge(playerId, path);
          return path;
        })
        .catch(() => null)
        .finally(() => {
          this.waiting--;
          this.loading.delete(path);
        });
      this.queue = pending;
      this.loading.set(path, pending);
    }
    const file = await pending;
    return file ? { path: file, v: small.v } : null;
  }

  private trimLarge(playerId: number, keep: string) {
    const dir = join(this.dir, 'large');
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.png'))
      .map((f) => ({ path: join(dir, f), id: Number(f.split('-')[0]) }));
    for (const f of files)
      if (f.id === playerId && f.path !== keep) this.remove(f.path);
    if (files.length > MAX_LARGE_FILES)
      files
        .filter((f) => f.path !== keep)
        .map((f) => ({
          ...f,
          at: statSync(f.path, { throwIfNoEntry: false })?.mtimeMs ?? 0,
        }))
        .sort((a, b) => a.at - b.at)
        .slice(0, files.length - MAX_LARGE_FILES)
        .forEach((f) => this.remove(f.path));
  }
  private remove(path: string) {
    try {
      unlinkSync(path);
    } catch {
      // In use or already gone; it is only a stale copy.
    }
  }
}

const PNG = (maxBytes: number) => ({ types: /image\/png|octet-stream/i, maxBytes });
