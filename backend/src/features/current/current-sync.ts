// Fetches each source and hands it to ingestion. The server's scheduler and the on-demand command
// both run these same steps, under one lock, so there is never more than one writer. A source
// that fails keeps its last good data and does not stop the others.
import { createHash } from 'node:crypto';
import {
  JSON_REQUEST,
  readLineups,
  readMoves,
  readPlayerIndex,
  readTeamRoster,
  untilDate,
  URLS,
} from './nba-feeds.js';
import {
  parseInjuryReport,
  readReportIndex,
  reportFile,
  type ReportFile,
} from './injury-report.js';
import { SourceError, type SourceFetch } from './current-http.js';
import type { CurrentStore, FeedId } from './current-store.js';
import {
  ingestLineups,
  ingestMoves,
  ingestPlayers,
  ingestReport,
  ingestSchedule,
  readSchedule,
  ingestTeamRoster,
} from './ingest.js';
import { addDays, easternDate, easternWall } from './eastern-time.js';

const HOUR = 3600_000;
const PDF = { types: /pdf|octet-stream/i, maxBytes: 3_000_000 };
/** After an outage the day's reports are sampled: enough for the story, few enough to be quick. */
const CATCH_UP = 8;

export type SyncTask =
  | 'schedule'
  | 'moves'
  | 'rosters'
  | 'team'
  | 'injuries'
  | 'lineups';
export const FEED_OF: Record<SyncTask, FeedId> = {
  schedule: 'schedule',
  moves: 'transactions',
  rosters: 'rosters',
  team: 'rosters',
  injuries: 'injuries',
  lineups: 'lineups',
};
export interface SyncResult {
  task: SyncTask;
  ok: boolean;
  changed: number;
  note: string | null;
  /** Something found here that another step should look at soon. */
  then?: SyncTask;
}
export interface SyncOptions {
  store: CurrentStore;
  fetch: SourceFetch;
  /** The season schedule, through the client the rest of the app shares. */
  schedule: () => Promise<{ value: unknown; sourceUpdatedAt: string | null }>;
  now?: () => number;
}

export class CurrentSync {
  readonly store: CurrentStore;
  constructor(private readonly options: SyncOptions) {
    this.store = options.store;
  }
  private now() {
    return this.options.now?.() ?? Date.now();
  }

  async run(task: SyncTask): Promise<SyncResult> {
    const { store } = this;
    store.sync();
    const feed = FEED_OF[task];
    try {
      const done = await this[task]();
      const at = new Date(this.now()).toISOString();
      // One team's roster confirms part of the feed; only the full list renews its age.
      if (task !== 'team')
        store.setFeed(feed, {
          checkedAt: at,
          failure: null,
          failures: 0,
          ...(done.changed ? { changedAt: at } : {}),
          ...(done.publishedAt !== undefined ? { publishedAt: done.publishedAt } : {}),
          ...(done.etag !== undefined ? { etag: done.etag } : {}),
        });
      return {
        task,
        ok: true,
        changed: done.changed,
        note: done.note ?? null,
        ...(done.then ? { then: done.then } : {}),
      };
    } catch (error) {
      const failure =
        error instanceof Error && !/[\\/]|https?:|token|password/i.test(error.message)
          ? error.message.slice(0, 160)
          : 'Source update failed.';
      if (task !== 'team')
        store.setFeed(feed, {
          failedAt: new Date(this.now()).toISOString(),
          failure,
          failures: store.feed(feed).failures + 1,
        });
      return { task, ok: false, changed: 0, note: failure };
    }
  }

  /** Every step in the order they build on each other. */
  async all(report?: (result: SyncResult) => void): Promise<SyncResult[]> {
    const out: SyncResult[] = [];
    for (const task of [
      'schedule',
      'moves',
      'rosters',
      'injuries',
      'lineups',
    ] as const) {
      const result = await this.run(task);
      out.push(result);
      report?.(result);
    }
    return out;
  }

  private season() {
    const { season } = this.store.state;
    if (!season) throw new SourceError('The season is not known yet.');
    return season;
  }

  private async schedule(): Promise<Done> {
    const response = await this.options.schedule();
    const { value, sourceUpdatedAt } = response;
    if (process.env.NBA_5D === '1') {
      const { season, games } = readSchedule(value);
      const published = Date.parse(sourceUpdatedAt ?? '');
      const age = this.now() - published;
      const previous = Date.parse(this.store.feed('schedule').publishedAt ?? '');
      if (
        ('cached' in response && response.cached) ||
        !Number.isFinite(age) ||
        age < -60000 ||
        age >= 7200000 ||
        published < previous
      )
        throw new SourceError('Schedule publication is stale or unverified.');
      const regular = games.filter((g) => g.id.startsWith('002'));
      const active = regular.filter((g) => g.st === 'scheduled');
      const counts = new Map<number, number>();
      for (const g of active) {
        if (
          !g.tip ||
          g.home === g.away ||
          !Number.isFinite(Date.parse(g.date)) ||
          easternDate(Date.parse(g.tip)) !== g.date
        )
          throw new SourceError('Invalid regular fixture.');
        for (const t of [g.home, g.away]) counts.set(t, (counts.get(t) ?? 0) + 1);
      }
      if (
        season !== this.store.state.season ||
        regular.length < 1230 ||
        counts.size !== 30 ||
        [...counts.values()].some((n) => n > 82) ||
        regular.some((g) => g.home === g.away)
      )
        throw new SourceError('Unverified season or partial slate.');
    }
    return {
      changed: ingestSchedule(this.store, value, this.now()),
      publishedAt: sourceUpdatedAt,
    };
  }

  private async moves(): Promise<Done> {
    const feed = this.store.feed('transactions');
    const today = easternDate(this.now());
    // The first look goes back to the season's start; later ones only past the last check.
    const since = feed.checkedAt
      ? addDays(easternDate(Date.parse(feed.checkedAt)), -10)
      : `${this.season().slice(0, 4)}-10-01`;
    const got = await this.options.fetch(URLS.moves, {
      ...JSON_REQUEST,
      maxBytes: 12_000_000,
      etag: feed.etag,
      more: untilDate(since),
      timeoutMs: 30_000,
    });
    if (!got.body) return { changed: 0 };
    const moves = readMoves(got.body, since).filter((m) => m.date <= addDays(today, 1));
    const fresh = ingestMoves(this.store, moves, this.now());
    return {
      changed: fresh.length,
      publishedAt: got.lastModified,
      etag: got.etag,
      ...(fresh.length ? { then: 'rosters' as const } : {}),
    };
  }

  private async rosters(): Promise<Done> {
    const season = this.season();
    const got = await this.options.fetch(URLS.players(season), JSON_REQUEST);
    const players = readPlayerIndex(got.body!, season);
    const { changed, held } = ingestPlayers(this.store, players, this.now());
    return {
      changed,
      note: held ? `${held} held back until confirmed` : null,
      ...(held ? { then: 'team' as const } : {}),
    };
  }

  /** One team's own roster: a disputed team first, otherwise the one looked at longest ago. */
  private async team(): Promise<Done> {
    const { store } = this;
    const note = store.feed('rosters').note ?? {};
    const looked = (note.teams as Record<string, string> | undefined) ?? {};
    const teams = new Set<number>();
    for (const m of store.members.values()) if (m.team) teams.add(m.team);
    const last = (t: number) => looked[t] ?? '';
    const recently = new Date(this.now() - 2 * HOUR).toISOString();
    const disputed = [...store.holds.values()]
      .flatMap((h) => [h.seen, store.members.get(h.id)?.team ?? null])
      .filter((t): t is number => t !== null && last(t) < recently);
    const teamId = (disputed.length ? [...new Set(disputed)] : [...teams]).sort(
      (a, b) => last(a).localeCompare(last(b)),
    )[0];
    if (!teamId) return { changed: 0 };
    const got = await this.options.fetch(
      URLS.roster(this.season(), teamId),
      JSON_REQUEST,
    );
    const { changed, disputed: opened } = ingestTeamRoster(
      store,
      teamId,
      readTeamRoster(got.body!, teamId),
      this.now(),
    );
    store.setFeed('rosters', {
      note: {
        ...note,
        teams: { ...looked, [teamId]: new Date(this.now()).toISOString() },
      },
    });
    return { changed, ...(opened ? { then: 'rosters' as const } : {}) };
  }

  /** The report files that exist now: the league's list, or the name the next one must have. */
  private async reportFiles(): Promise<ReportFile[]> {
    try {
      const page = await this.options.fetch(URLS.reportIndex, {
        types: /html/i,
        maxBytes: 3_000_000,
      });
      const files = readReportIndex(page.body!.toString('utf8'));
      if (files.length) return files;
    } catch (error) {
      if (this.store.reports.size === 0) throw error;
    }
    // Reports come every quarter of an hour under a fixed name.
    const wall = easternWall(Math.floor(this.now() / (15 * 60_000)) * 15 * 60_000);
    const hour = Number(wall.slice(11, 13));
    const file = reportFile(
      `Injury-Report_${wall.slice(0, 10)}_${String(hour % 12 || 12).padStart(2, '0')}_${wall.slice(14, 16)}${hour < 12 ? 'AM' : 'PM'}`,
    );
    return file ? [file] : [];
  }

  private async injuries(): Promise<Done> {
    const { store } = this;
    if (!store.members.size || !store.schedule.size)
      throw new SourceError('Rosters and the schedule are needed first.');
    const now = this.now();
    const files = (await this.reportFiles()).filter(
      (f) => Date.parse(f.publishedAt) <= now + 5 * 60_000,
    );
    const newest = files.at(-1);
    if (!newest) throw new SourceError('Lists no reports.');
    const latest = store.latestReport?.pub ?? '';
    let fresh = files.filter(
      (f) => f.publishedAt > latest && !store.reports.has(f.revision),
    );
    if (fresh.length > CATCH_UP) {
      const step = (fresh.length - 1) / (CATCH_UP - 1);
      fresh = [
        ...new Set(Array.from({ length: CATCH_UP }, (_, i) => Math.round(i * step))),
      ].map((i) => fresh[i]!);
    }
    const feed = store.feed('injuries');
    const seen = feed.note as { rev?: string; etag?: string | null } | undefined;
    let changed = 0;
    let read = 0;
    let missed = 0;
    let etag: string | null = seen?.etag ?? null;
    const unmatched = new Set<string>();
    const unknown = new Set<string>();
    // With nothing new, the newest file is asked for again in case it was corrected.
    for (const file of fresh.length ? fresh : [newest]) {
      const again = !fresh.length;
      let got;
      try {
        got = await this.options.fetch(file.url, {
          ...PDF,
          etag: again && seen?.rev === file.revision ? seen.etag : null,
        });
      } catch (error) {
        // Not every quarter hour has a file; a real fault on the newest one is a failure.
        if (!(error instanceof SourceError && error.absent) && file === newest)
          throw error;
        missed++;
        continue;
      }
      if (file === newest) etag = got.etag;
      if (!got.body) continue;
      const sha = createHash('sha256').update(got.body).digest('hex').slice(0, 16);
      if (again && store.reports.get(file.revision)?.sha === sha) continue;
      const report = parseInjuryReport(got.body);
      if (
        Math.abs(Date.parse(report.publishedAt) - Date.parse(file.publishedAt)) > HOUR
      )
        throw new SourceError('The report is stamped with another time than its name.');
      const late = file !== newest || now - Date.parse(file.publishedAt) > 45 * 60_000;
      const result = ingestReport(
        store,
        report,
        { revision: file.revision, sha },
        now,
        late,
      );
      read++;
      changed += result.changed;
      result.unmatched.forEach((n) => unmatched.add(n));
      result.unknownGames.forEach((g) => unknown.add(g));
    }
    store.setFeed('injuries', {
      note: {
        rev: newest.revision,
        etag,
        unmatched: [...unmatched].slice(0, 10),
        unknownGames: [...unknown].slice(0, 10),
      },
    });
    const notes = [
      read ? `${read} read` : null,
      missed ? `${missed} not published` : null,
      unmatched.size ? `unmatched: ${[...unmatched].join('; ')}` : null,
      unknown.size ? `not on the schedule: ${[...unknown].join('; ')}` : null,
    ].filter(Boolean);
    return {
      changed,
      publishedAt: store.latestReport?.pub ?? null,
      note: notes.join(', ') || null,
      // A name nobody on the roster has usually means the roster is behind.
      ...(unmatched.size ? { then: 'rosters' as const } : {}),
    };
  }

  /** Dates whose games are close enough for a starting-group file, and recent ones missed. */
  lineupDates() {
    const now = this.now();
    const dates = new Set<string>();
    const read = (this.store.feed('lineups').note?.etags ?? {}) as Record<
      string,
      unknown
    >;
    for (const g of this.store.schedule.values()) {
      if (g.st !== 'scheduled' || !g.tip) continue;
      const until = Date.parse(g.tip) - now;
      if (until < 14 * HOUR && until > -4 * HOUR) dates.add(g.date);
      // The last days once, so that each team's latest starters are known.
      else if (until < 0 && until > -5 * 24 * HOUR && !(g.date in read))
        dates.add(g.date);
    }
    return [...dates].sort();
  }

  private async lineups(): Promise<Done> {
    const { store } = this;
    const etags = {
      ...((store.feed('lineups').note?.etags as Record<string, string | null>) ?? {}),
    };
    let changed = 0;
    let absent = 0;
    const dates = this.lineupDates();
    for (const date of dates) {
      try {
        const got = await this.options.fetch(URLS.lineups(date), {
          ...JSON_REQUEST,
          etag: etags[date],
        });
        if (got.body)
          changed += ingestLineups(store, readLineups(got.body), date, this.now());
        etags[date] = got.etag;
      } catch (error) {
        // The file appears on the morning of the games.
        if (!(error instanceof SourceError && error.absent)) throw error;
        absent++;
        if (date < easternDate(this.now())) etags[date] = null;
      }
    }
    store.setFeed('lineups', {
      note: { etags: Object.fromEntries(Object.entries(etags).sort().slice(-8)) },
    });
    return {
      changed,
      note: !dates.length ? 'no games near' : absent ? 'not published yet' : null,
    };
  }
}

interface Done {
  changed: number;
  note?: string | null;
  publishedAt?: string | null;
  etag?: string | null;
  then?: SyncTask;
}
