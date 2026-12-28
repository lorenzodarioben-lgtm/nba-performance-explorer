// Loads the committed NBA.com Stats league archive. Season summaries are small and are read on
// first use; game files (every box line) are read lazily and kept in a small LRU cache so a long
// running server never holds more than a few seasons of box lines in memory.
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, openSync, readSync, closeSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import {
  LeagueIndexSchema,
  LeagueSeasonGamesSchema,
  LeagueSeasonSummarySchema,
  value,
  type LeagueIndex,
  type LeagueScope,
  type LeagueSeasonGames,
  type LeagueSeasonSummary,
  type Line,
  type ScopeGames,
} from './league-data.js';

const GAMES_CACHE = 4;

export interface PlayerGameLine {
  gameId: string;
  date: string;
  playerId: number;
  teamId: number;
  opponentId: number;
  home: boolean;
  /** Played at a neutral site; home is NBA.com's designated home team. */
  neutral: boolean;
  won: boolean;
  line: Line;
}

export class LeagueArchive {
  readonly index: LeagueIndex;
  private readonly summaries: Map<string, LeagueSeasonSummary>;
  private readonly games: Map<string, LeagueSeasonGames>;

  constructor(
    private readonly dir: URL = new URL('./data/', import.meta.url),
    private readonly update?: LeagueArchive,
    /** An archive over the same folder whose already parsed seasons are used again. */
    parsed?: LeagueArchive,
  ) {
    const same = parsed?.dir.href === dir.href ? parsed : undefined;
    this.summaries = same?.summaries ?? new Map<string, LeagueSeasonSummary>();
    this.games = same?.games ?? new Map<string, LeagueSeasonGames>();
    this.index = LeagueIndexSchema.parse(
      JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')),
    );
    if (update) {
      const latest = update.index.seasons.at(-1)!;
      this.index.seasons = [
        ...this.index.seasons.filter((e) => e.season !== latest.season),
        latest,
      ];
    }
  }

  get seasons() {
    return this.index.seasons.map((s) => s.season);
  }

  has(season: string) {
    return this.index.seasons.some((s) => s.season === season);
  }

  private read(name: string, expected: string) {
    const bytes = readFileSync(new URL(name, this.dir));
    // The index pins each file's digest: a modified or truncated file fails loudly.
    if (createHash('sha256').update(bytes).digest('hex') !== expected)
      throw new Error(
        `League archive file ${name} does not match its recorded digest.`,
      );
    return JSON.parse(gunzipSync(bytes).toString('utf8')) as unknown;
  }

  summary(season: string): LeagueSeasonSummary {
    if (this.update?.has(season)) return this.update.summary(season);
    const hit = this.summaries.get(season);
    if (hit) return hit;
    const entry = this.index.seasons.find((s) => s.season === season);
    if (!entry) throw new Error(`Season ${season} is not in the league archive.`);
    const parsed = LeagueSeasonSummarySchema.parse(
      this.read(`${season}.summary.json.gz`, entry.summarySha256),
    );
    this.summaries.set(season, parsed);
    return parsed;
  }

  /** Reads every summary, letting other requests (health checks above all) run in between. */
  async readSummaries() {
    for (const season of this.seasons) {
      if (this.summaries.has(season)) continue;
      this.summary(season);
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  seasonGames(season: string): LeagueSeasonGames {
    if (this.update?.has(season)) return this.update.seasonGames(season);
    const hit = this.games.get(season);
    if (hit) {
      this.games.delete(season);
      this.games.set(season, hit);
      return hit;
    }
    const entry = this.index.seasons.find((s) => s.season === season);
    if (!entry) throw new Error(`Season ${season} is not in the league archive.`);
    const parsed = LeagueSeasonGamesSchema.parse(
      this.read(`${season}.games.json.gz`, entry.gamesSha256),
    );
    this.games.set(season, parsed);
    while (this.games.size > GAMES_CACHE)
      this.games.delete(this.games.keys().next().value!);
    return parsed;
  }

  // Independent records let long careers load without scanning entire seasons.
  private readonly ranges = new Map<string, Record<string, [number, number, string]>>();
  playerSeason(season: string, playerId: number): PlayerSeasonSlice {
    if (this.update?.has(season)) return this.update.playerSeason(season, playerId);
    const entry = this.index.seasons.find((e) => e.season === season);
    const file = new URL(`${season}.${entry?.gamesSha256}.players`, this.dir);
    const offsets = new URL(file.href + '.json');
    if (!this.ranges.has(season) && existsSync(offsets))
      this.ranges.set(season, JSON.parse(readFileSync(offsets, 'utf8')));
    const range = this.ranges.get(season)?.[String(playerId)];
    if (range) {
      const [start, size, digest] = range;
      const bytes = Buffer.alloc(size);
      const fd = openSync(file, 'r');
      try {
        if (
          readSync(fd, bytes, 0, size, start) !== size ||
          createHash('sha256').update(bytes).digest('hex') !== digest
        )
          throw Error('Invalid player season record');
        return JSON.parse(gunzipSync(bytes).toString('utf8')) as PlayerSeasonSlice;
      } finally {
        closeSync(fd);
      }
    }
    const scopes = this.seasonGames(season).scopes;
    return {
      reg: this.playerLines(season, 'regular-season', playerId),
      po: this.playerLines(season, 'playoffs', playerId),
      games: scopes['regular-season'].games,
      postGames: scopes.playoffs?.games ?? [],
    };
  }

  /** Every player's box line in a season scope, with the game's date, opponent and result. */
  playerLines(season: string, scope: LeagueScope, playerId?: number): PlayerGameLine[] {
    const data = this.seasonGames(season).scopes[scope];
    if (!data) return [];
    const games = new Map(data.games.map((g) => [g[0], g]));
    const rows =
      playerId === undefined
        ? data.playerLines
        : data.playerLines.filter((l) => l[1] === playerId);
    return rows.map((l) => {
      const g = games.get(l[0])!;
      const home = g[2] === l[2];
      return {
        gameId: l[0],
        date: g[1],
        playerId: l[1],
        teamId: l[2],
        opponentId: home ? g[3] : g[2],
        home,
        neutral: g[6] === 1,
        won: home ? g[4] > g[5] : g[5] > g[4],
        line: l.slice(3) as Line,
      };
    });
  }

  playerName(season: string, playerId: number) {
    return (
      this.summary(season).players.find((p) => p.playerId === playerId)?.name ?? null
    );
  }

  team(season: string, teamId: number) {
    return this.summary(season).teams.find((t) => t.teamId === teamId) ?? null;
  }

  /** The season containing a game ID (00 + type digit + 2-digit start year + 5-digit number). */
  seasonOfGame(gameId: string) {
    const yy = Number(gameId.slice(3, 5));
    const start = yy >= 46 ? 1900 + yy : 2000 + yy;
    const season = `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
    return this.has(season) ? season : null;
  }
}

export { value };

export interface PlayerSeasonSlice {
  reg: PlayerGameLine[];
  po: PlayerGameLine[];
  games: ScopeGames['games'];
  postGames: ScopeGames['games'];
}
