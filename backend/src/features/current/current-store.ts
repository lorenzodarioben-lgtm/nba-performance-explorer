// What this app has seen of rosters, reports, starting groups and the schedule, kept as
// append-only journals: a line is written only when something changed, and no line is ever
// rewritten. A question about an earlier time is answered from the lines held by then, so a later
// update cannot alter it. One process writes at a time (see withRefreshLock); any may read.
import {
  appendFileSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type {
  AvailabilityStatus,
  ListedStatus,
  RosterMove,
} from '@nba-performance-explorer/contracts';

/** Present on facts fetched after the event for an earlier publication time. */
interface Seen {
  /** When the app first held the fact (ISO, UTC). */
  at: string;
  /** Fetched while catching up, so it is history rather than news. */
  late?: true;
}
export interface MemberLine extends Seen {
  t: 'member';
  id: number;
  name: string;
  /** Null: on no team. */
  team: number | null;
  jersey: string | null;
  pos: string | null;
  two: boolean;
  src: 'nba-player-index' | 'nba-transactions';
  /** The transaction that explains the change, when one does. */
  move?: string;
  /** The league's date for that transaction. */
  date?: string;
}
export interface MoveLine extends Seen {
  t: 'move';
  id: string;
  date: string;
  type: RosterMove['type'];
  lines: string[];
  players: {
    id: number;
    name: string;
    from: number | null;
    to: number | null;
    two?: boolean;
  }[];
  teams: number[];
}
/** The roster feed contradicts what is kept; `seen` is the team it gives. */
export interface HoldLine extends Seen {
  t: 'hold';
  id: number;
  seen: number | null;
  /** False once the disagreement is over. */
  on: boolean;
}
export type RosterLine = MemberLine | MoveLine | HoldLine;

export interface ScheduleLine extends Seen {
  id: string;
  date: string;
  tip: string | null;
  st: 'scheduled' | 'postponed' | 'canceled' | 'withdrawn';
  home: number;
  away: number;
  /** The game this one replaced, when the league gave the new date a new ID. */
  was?: string;
}
export interface ReportLine extends Seen {
  rev: string;
  pub: string;
  sha: string;
  rows: number;
  unmatched: number;
}
export type GameLine =
  | (Seen & {
      t: 'report';
      pub: string;
      rev: string;
      /** The game date the report gives: a rescheduled game starts again. */
      day: string;
      team: number;
      st: 'submitted' | 'pending';
      unmatched: number;
    })
  | (Seen & {
      t: 'avail';
      pub: string;
      rev: string;
      day: string;
      team: number;
      id: number;
      name: string;
      st: ListedStatus;
      why: string | null;
    })
  | (Seen & {
      t: 'lineup';
      /** The feed's own stamp for the entry. */
      pub: string | null;
      day: string;
      team: number;
      st: 'projected' | 'confirmed';
      five: { id: number; name: string; spot: string }[];
      off: { id: number; name: string }[];
    });
export type AvailLine = Extract<GameLine, { t: 'avail' }>;
export type LineupLine = Extract<GameLine, { t: 'lineup' }>;
export type TeamReportLine = Extract<GameLine, { t: 'report' }>;

export const FEEDS = [
  'injuries',
  'lineups',
  'transactions',
  'rosters',
  'schedule',
  'photos',
] as const;
export type FeedId = (typeof FEEDS)[number];
export interface FeedState {
  /** The last valid answer, changed or not. */
  checkedAt: string | null;
  /** The last answer that changed something. */
  changedAt: string | null;
  publishedAt: string | null;
  failedAt: string | null;
  failure: string | null;
  failures: number;
  etag: string | null;
  /** Small feed-specific memory, such as recent roster fingerprints. */
  note?: Record<string, unknown>;
}
const EMPTY_FEED: FeedState = {
  checkedAt: null,
  changedAt: null,
  publishedAt: null,
  failedAt: null,
  failure: null,
  failures: 0,
  etag: null,
};
interface StateFile {
  version: 1;
  season: string | null;
  replay: string | null;
  feeds: Partial<Record<FeedId, FeedState>>;
}
/** The league's player list as last received: biographical fields that need no history. */
export interface ListedProfile {
  id: number;
  name: string;
  first: string;
  last: string;
  height: string | null;
  weight: string | null;
  country: string | null;
  draft: [number, number, number] | null;
  fromYear: string | null;
  /** Season points per game: used only to order names by how much a change matters. */
  points: number;
}

function endsWithNewline(path: string) {
  if (!existsSync(path)) return true;
  const fd = openSync(path, 'r');
  try {
    const size = statSync(path).size;
    const last = Buffer.alloc(1);
    return !size || (readSync(fd, last, 0, 1, size - 1) === 1 && last[0] === 10);
  } finally {
    closeSync(fd);
  }
}

/** One append-only file, read incrementally. */
class Journal<T> {
  private offset = 0;
  constructor(
    readonly path: string,
    private readonly take: (line: T) => void,
    private readonly reset: () => void,
  ) {}

  /** Reads what was added since the last look; a shorter file means it was replaced. */
  sync() {
    let size: number;
    try {
      size = statSync(this.path).size;
    } catch {
      if (this.offset) this.reset();
      this.offset = 0;
      return false;
    }
    if (size === this.offset) return false;
    if (size < this.offset) {
      this.reset();
      this.offset = 0;
    }
    const fd = openSync(this.path, 'r');
    try {
      const bytes = Buffer.alloc(size - this.offset);
      const got = readSync(fd, bytes, 0, bytes.length, this.offset);
      const end = bytes.subarray(0, got).lastIndexOf(10) + 1;
      if (!end) return false;
      for (const text of bytes.subarray(0, end).toString('utf8').split('\n')) {
        if (!text) continue;
        try {
          this.take(JSON.parse(text) as T);
        } catch {
          // One damaged line must not hide the rest.
        }
      }
      this.offset += end;
      return true;
    } finally {
      closeSync(fd);
    }
  }

  append(lines: readonly T[]) {
    if (!lines.length) return;
    // A write cut short by a crash leaves half a line; drop it before adding more.
    if (!endsWithNewline(this.path)) {
      const bytes = readFileSync(this.path);
      truncateSync(this.path, bytes.lastIndexOf(10) + 1);
    }
    appendFileSync(this.path, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
    const fd = openSync(this.path, 'r+');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    this.sync();
  }
}

export function writeAtomic(path: string, data: string | Uint8Array) {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

const GAME_ID = /^00[1-6]\d{7}$/;
const SEASON = /^\d{4}-\d{2}$/;
const MAX_GAMES_IN_MEMORY = 40;

export class CurrentStore {
  readonly members = new Map<number, MemberLine>();
  readonly moves = new Map<string, MoveLine>();
  readonly holds = new Map<number, HoldLine>();
  readonly schedule = new Map<string, ScheduleLine>();
  private readonly scheduleLines = new Map<string, ScheduleLine[]>();
  /** Old game ID to the one that replaced it. */
  readonly replaced = new Map<string, string>();
  readonly profiles = new Map<number, ListedProfile>();
  readonly reports = new Map<string, ReportLine>();
  latestReport: ReportLine | null = null;
  state: StateFile = { version: 1, season: null, replay: null, feeds: {} };
  /** Rise whenever something a page shows has changed. */
  readonly versions = { games: 0, rosters: 0 };

  private readonly rosterJournal: Journal<RosterLine>;
  private readonly reportJournal: Journal<ReportLine>;
  private scheduleJournal: Journal<ScheduleLine> | null = null;
  private scheduleSeason: string | null = null;
  private readonly games = new Map<
    string,
    { journal: Journal<GameLine>; lines: GameLine[] }
  >();
  private stamps: Record<string, number> = {};

  constructor(readonly dir: string) {
    mkdirSync(join(dir, 'games'), { recursive: true });
    this.rosterJournal = new Journal<RosterLine>(
      join(dir, 'roster.jsonl'),
      (l) => {
        if (l.t === 'member') this.members.set(l.id, l);
        else if (l.t === 'move') this.moves.set(l.id, l);
        else if (l.on) this.holds.set(l.id, l);
        else this.holds.delete(l.id);
      },
      () => {
        this.members.clear();
        this.moves.clear();
        this.holds.clear();
      },
    );
    this.reportJournal = new Journal<ReportLine>(
      join(dir, 'reports.jsonl'),
      (l) => {
        this.reports.set(l.rev, l);
        if (!this.latestReport || l.pub >= this.latestReport.pub) this.latestReport = l;
      },
      () => {
        this.reports.clear();
        this.latestReport = null;
      },
    );
    this.sync();
  }

  private changed(file: string) {
    let stamp = 0;
    try {
      const s = statSync(join(this.dir, file));
      stamp = s.mtimeMs + s.size;
    } catch {
      // Not written yet.
    }
    if (this.stamps[file] === stamp) return false;
    this.stamps[file] = stamp;
    return stamp > 0;
  }

  /** Takes in anything another process has written. */
  sync() {
    if (this.changed('state.json')) {
      try {
        const next = JSON.parse(
          readFileSync(join(this.dir, 'state.json'), 'utf8'),
        ) as StateFile;
        if (next.version === 1) this.state = next;
      } catch {
        // Keep the last good state.
      }
    }
    if (this.changed('players.json')) {
      try {
        const list = JSON.parse(
          readFileSync(join(this.dir, 'players.json'), 'utf8'),
        ) as ListedProfile[];
        this.profiles.clear();
        for (const p of list) this.profiles.set(p.id, p);
      } catch {
        // Keep the last good list.
      }
    }
    if (this.state.season !== this.scheduleSeason) this.openSchedule(this.state.season);
    if (this.rosterJournal.sync()) this.versions.rosters++;
    if (this.reportJournal.sync()) this.versions.games++;
    if (this.scheduleJournal?.sync()) this.versions.games++;
  }

  private openSchedule(season: string | null) {
    const reset = () => {
      this.schedule.clear();
      this.scheduleLines.clear();
      this.replaced.clear();
    };
    reset();
    this.scheduleSeason = season;
    this.scheduleJournal =
      season && SEASON.test(season)
        ? new Journal<ScheduleLine>(
            join(this.dir, `schedule-${season}.jsonl`),
            (l) => {
              this.schedule.set(l.id, l);
              const lines = this.scheduleLines.get(l.id);
              if (lines) lines.push(l);
              else this.scheduleLines.set(l.id, [l]);
              if (l.was) this.replaced.set(l.was, l.id);
            },
            reset,
          )
        : null;
    this.versions.games++;
  }

  /** Each season has its own schedule file, so a new season never touches the last one. */
  startSeason(season: string) {
    if (!SEASON.test(season)) throw new Error('Invalid season.');
    this.writeState({ season });
    this.openSchedule(season);
    this.scheduleJournal!.sync();
  }

  writeState(patch: Partial<StateFile>) {
    this.state = { ...this.state, ...patch };
    writeAtomic(join(this.dir, 'state.json'), JSON.stringify(this.state));
    this.changed('state.json');
  }

  feed(id: FeedId): FeedState {
    return this.state.feeds[id] ?? EMPTY_FEED;
  }
  setFeed(id: FeedId, patch: Partial<FeedState>) {
    this.writeState({
      feeds: { ...this.state.feeds, [id]: { ...this.feed(id), ...patch } },
    });
  }

  writeProfiles(list: ListedProfile[]) {
    const text = JSON.stringify(list);
    const path = join(this.dir, 'players.json');
    if (existsSync(path) && readFileSync(path, 'utf8') === text) return;
    writeAtomic(path, text);
    this.sync();
  }

  appendRoster(lines: readonly RosterLine[]) {
    if (!lines.length) return;
    this.rosterJournal.append(lines);
    this.versions.rosters++;
  }
  appendSchedule(lines: readonly ScheduleLine[]) {
    if (!lines.length) return;
    if (!this.scheduleJournal) throw new Error('No season is open.');
    this.scheduleJournal.append(lines);
    this.versions.games++;
  }
  appendReport(line: ReportLine) {
    this.reportJournal.append([line]);
  }
  appendGame(gameId: string, lines: readonly GameLine[]) {
    if (!lines.length) return;
    this.openGame(gameId).journal.append(lines);
    this.versions.games++;
  }

  private openGame(gameId: string) {
    if (!GAME_ID.test(gameId)) throw new Error('Invalid game ID.');
    let game = this.games.get(gameId);
    if (game) this.games.delete(gameId);
    else {
      const lines: GameLine[] = [];
      game = {
        lines,
        journal: new Journal<GameLine>(
          join(this.dir, 'games', `${gameId}.jsonl`),
          (l) => lines.push(l),
          () => (lines.length = 0),
        ),
      };
    }
    this.games.set(gameId, game);
    while (this.games.size > MAX_GAMES_IN_MEMORY)
      this.games.delete(this.games.keys().next().value!);
    return game;
  }

  /** Everything recorded for a game, oldest first. */
  gameLines(gameId: string): readonly GameLine[] {
    const game = this.openGame(gameId);
    if (game.journal.sync()) this.versions.games++;
    return game.lines;
  }

  /** The schedule's own history for one season, for questions about an earlier time. */
  scheduleHistory(gameId: string): readonly ScheduleLine[] {
    const season = seasonOfGameId(gameId);
    if (season === this.scheduleSeason) return this.scheduleLines.get(gameId) ?? [];
    const path = join(this.dir, `schedule-${season}.jsonl`);
    if (!existsSync(path)) return [];
    const lines: ScheduleLine[] = [];
    for (const text of readFileSync(path, 'utf8').split('\n')) {
      if (!text.includes(`"${gameId}"`)) continue;
      try {
        const line = JSON.parse(text) as ScheduleLine;
        if (line.id === gameId) lines.push(line);
      } catch {
        // A damaged or unfinished line.
      }
    }
    return lines;
  }

  /** Every roster line ever written, oldest first. */
  rosterHistory(): RosterLine[] {
    const path = join(this.dir, 'roster.jsonl');
    if (!existsSync(path)) return [];
    return readFileSync(path, 'utf8')
      .split('\n')
      .flatMap((text) => {
        try {
          return text ? [JSON.parse(text) as RosterLine] : [];
        } catch {
          return [];
        }
      });
  }

  /** The players on a team now. */
  roster(teamId: number) {
    return [...this.members.values()].filter((m) => m.team === teamId);
  }
}

/** The season in an NBA game ID: 0022600010 is 2026-27. */
export function seasonOfGameId(gameId: string) {
  const yy = Number(gameId.slice(3, 5));
  const start = yy >= 46 ? 1900 + yy : 2000 + yy;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export const isDoubt = (s: ListedStatus): s is AvailabilityStatus =>
  s === 'out' || s === 'doubtful' || s === 'questionable';
