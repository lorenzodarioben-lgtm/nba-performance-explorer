// Reads the committed event archive: every field-goal attempt, play and lineup stint since
// 1996-97. Shots and stints load a season at a time and only the most recent few stay in memory;
// play-by-play is read one 16-game block at a time, so opening a game never expands a season.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, readSync } from 'node:fs';
import { HEADER_PREFIX, headerLength, unpack } from './codec.js';
import {
  EVENT_SCOPES,
  EventManifestSchema,
  scopeOfGame,
  type EventManifest,
  type EventScope,
  type EventSeason,
} from './event-manifest.js';
import { readPlayerIndex, type PlayerIndex } from './player-index.js';
import { decodeGame, PLAY_MAGIC, type PlayHeader, type PlayRow } from './play-file.js';
import { ShotTable } from './shot-table.js';
import { StintTable } from './stint-table.js';

/**
 * Second IDs NBA.com's 1996-97 plays give two players, without a name, in the 15 games where
 * their own ID is missing. The box score and the shot chart both credit the ID on the right.
 */
const SECOND_IDS: Record<string, readonly [id: string, name: string]> = {
  '471': ['1489', 'L. Simmons'],
  '775': ['511', 'M. Booker'],
};
const SHOT_SEASONS = 3;
const STINT_SEASONS = 2;
const PLAY_HEADERS = 4;

/** A small most-recently-used cache. */
class Recent<T> {
  private readonly held = new Map<string, T>();
  constructor(private readonly limit: number) {}
  get(key: string, load: () => T) {
    const hit = this.held.get(key);
    if (hit !== undefined) {
      this.held.delete(key);
      this.held.set(key, hit);
      return hit;
    }
    const value = load();
    this.held.set(key, value);
    while (this.held.size > this.limit)
      this.held.delete(this.held.keys().next().value!);
    return value;
  }
}

interface PlaySeason {
  header: PlayHeader;
  bodyStart: number;
  /** Game → block number and place inside it. */
  games: Map<string, [number, number]>;
}

export class EventArchive {
  readonly manifest: EventManifest;
  private readonly entries: Map<string, EventSeason>;
  /** What this folder's own files hold, before any update replaced a season. */
  private readonly own: Map<string, EventSeason>;
  private readonly shotTables = new Recent<ShotTable>(SHOT_SEASONS);
  private readonly stintTables = new Recent<StintTable>(STINT_SEASONS);
  private readonly playSeasons = new Recent<PlaySeason>(PLAY_HEADERS);

  /** `update` holds a refreshed active season that replaces the committed one. */
  constructor(
    private readonly dir: URL = new URL('./data/', import.meta.url),
    private readonly update?: EventArchive,
  ) {
    const manifest = EventManifestSchema.parse(
      JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')),
    );
    this.own = new Map(manifest.seasons.map((s) => [s.season, s]));
    if (update) {
      const newer = new Set(update.manifest.seasons.map((s) => s.season));
      manifest.seasons = [
        ...manifest.seasons.filter((s) => !newer.has(s.season)),
        ...update.manifest.seasons,
      ].sort((a, b) => a.season.localeCompare(b.season));
    }
    this.manifest = manifest;
    this.entries = new Map(manifest.seasons.map((s) => [s.season, s]));
  }

  static exists(dir: URL) {
    return existsSync(new URL('index.json', dir));
  }

  get seasons() {
    return this.manifest.seasons.map((s) => s.season);
  }
  entry(season: string) {
    return this.entries.get(season);
  }
  scopes(season: string): EventScope[] {
    const e = this.entries.get(season);
    return EVENT_SCOPES.filter((s) => (e?.shotCoverage[s]?.withShots ?? 0) > 0);
  }
  /** The season of an NBA.com game ID, when the archive has that season. */
  seasonOfGame(gameId: string) {
    if (!scopeOfGame(gameId)) return null;
    const yy = Number(gameId.slice(3, 5));
    const start = yy >= 46 ? 1900 + yy : 2000 + yy;
    const season = `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
    return this.entries.has(season) ? season : null;
  }

  private require(season: string) {
    const e = this.entries.get(season);
    if (!e) throw new Error(`Season ${season} is not in the event archive.`);
    return e;
  }
  private whole(name: string, expected: string) {
    const bytes = readFileSync(new URL(name, this.dir));
    if (createHash('sha256').update(bytes).digest('hex') !== expected)
      throw new Error(`Event archive file ${name} does not match its recorded digest.`);
    return bytes;
  }

  private players: PlayerIndex | undefined;
  /** Seasons and competitions a player shot in, newest first. */
  playerSeasons(
    playerId: string,
  ): { season: string; scope: EventScope; attempts: number }[] {
    if (!this.players) {
      const file = this.manifest.players;
      this.players = file
        ? readPlayerIndex(this.whole('players.index', file.sha256))
        : {};
    }
    const updated = this.update?.manifest.seasons.map((s) => s.season) ?? [];
    const own = (this.players[playerId] ?? [])
      .map(([year, scope, attempts]) => ({
        season: `${year}-${String((year + 1) % 100).padStart(2, '0')}`,
        scope: EVENT_SCOPES[scope]!,
        attempts,
      }))
      .filter((s) => !updated.includes(s.season));
    return [...own, ...(this.update?.playerSeasons(playerId) ?? [])].sort(
      (a, b) =>
        b.season.localeCompare(a.season) ||
        EVENT_SCOPES.indexOf(a.scope) - EVENT_SCOPES.indexOf(b.scope),
    );
  }

  shots(season: string): ShotTable {
    if (this.update?.entry(season)) return this.update.shots(season);
    const e = this.require(season);
    return this.shotTables.get(
      season,
      () => new ShotTable(this.whole(`${season}.shots`, e.shots.sha256)),
    );
  }

  stints(season: string): StintTable | null {
    if (this.update?.entry(season)) return this.update.stints(season);
    const file = this.require(season).stints;
    if (!file) return null;
    return this.stintTables.get(
      season,
      () => new StintTable(this.whole(`${season}.stints`, file.sha256)),
    );
  }

  private playSeason(season: string): PlaySeason {
    return this.playSeasons.get(season, () => {
      // The digest covers the whole file, so the file is read once here; only its index is kept.
      const bytes = this.whole(`${season}.plays`, this.own.get(season)!.plays.sha256);
      const size = headerLength(PLAY_MAGIC, bytes);
      const bodyStart = HEADER_PREFIX + size;
      const header = JSON.parse(
        unpack(bytes.subarray(HEADER_PREFIX, bodyStart)).toString('utf8'),
      ) as PlayHeader;
      const games = new Map<string, [number, number]>();
      header.blocks.forEach(([, , ids], b) =>
        ids.forEach((id, i) => games.set(id, [b, i])),
      );
      return { header, bodyStart, games };
    });
  }

  /** Whether a game has plays, without expanding them. */
  hasPlays(gameId: string): boolean {
    const season = this.seasonOfGame(gameId);
    if (!season) return false;
    if (this.update?.hasPlays(gameId)) return true;
    return this.own.has(season) && this.playSeason(season).games.has(gameId);
  }

  /** One game's plays in order, or null when the archive has none for it. */
  plays(gameId: string): PlayRow[] | null {
    const season = this.seasonOfGame(gameId);
    if (!season) return null;
    // An update carries plays only for games finished since the committed copy.
    const newer = this.update?.plays(gameId);
    if (newer) return newer;
    if (!this.own.has(season)) return null;
    const s = this.playSeason(season);
    const at = s.games.get(gameId);
    if (!at) return null;
    const [offset, size, ids] = s.header.blocks[at[0]]!;
    const block = Buffer.alloc(size);
    const fd = openSync(new URL(`${season}.plays`, this.dir), 'r');
    try {
      if (readSync(fd, block, 0, size, s.bodyStart + offset) !== size)
        throw new Error(`Event archive file ${season}.plays is truncated.`);
    } finally {
      closeSync(fd);
    }
    const rows = decodeGame(s.header, block, at[1], ids.length);
    if (season === '1996-97')
      for (const r of rows) {
        const own =
          r.player === null && r.playerId ? SECOND_IDS[r.playerId] : undefined;
        if (own) [r.playerId, r.player] = own;
      }
    return rows;
  }
}
