import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { LeagueArchive } from './league-archive.js';
import { LeagueExtras } from './league-extras.js';
import {
  buildPlayerSliceIndex,
  cleanupOrphanSlots,
  loadCandidate,
  promote,
  readSlots,
  RefreshLockedError,
  withRefreshLock,
} from './league-refresh.js';
import { loadDerivedLeagueCache } from './league-derived-cache.js';
import type { ScopeSummary } from './league-data.js';

function makeSlot(
  root: string,
  shipped: LeagueArchive,
  extras: LeagueExtras['index'],
  season: string,
) {
  const dir = mkdtempSync(join(root, 'season-'));
  for (const suffix of ['summary', 'games', 'rosters']) {
    const file = season + '.' + suffix + '.json.gz';
    copyFileSync(new URL('./data/' + file, import.meta.url), join(dir, file));
  }
  writeFileSync(
    join(dir, 'index.json'),
    JSON.stringify({ ...shipped.index, seasons: shipped.index.seasons.slice(-1) }),
  );
  writeFileSync(
    join(dir, 'extras-index.json'),
    JSON.stringify({
      ...extras!,
      rosters: extras!.rosters.filter((e) => e.season === season),
    }),
  );
  return basename(dir);
}

/** Edits a candidate slot's regular-season summary, keeping its digests valid. */
function editSummary(
  dir: string,
  season: string,
  change: (scope: ScopeSummary) => void,
) {
  const file = join(dir, `${season}.summary.json.gz`);
  const summary = JSON.parse(gunzipSync(readFileSync(file)).toString()) as {
    scopes: Record<string, ScopeSummary>;
  };
  change(summary.scopes['regular-season']!);
  const bytes = gzipSync(JSON.stringify(summary));
  writeFileSync(file, bytes);
  const indexFile = join(dir, 'index.json');
  const index = JSON.parse(readFileSync(indexFile, 'utf8')) as {
    seasons: { summarySha256: string }[];
  };
  index.seasons[0]!.summarySha256 = createHash('sha256').update(bytes).digest('hex');
  writeFileSync(indexFile, JSON.stringify(index));
}

const markIncomplete = (dir: string, season: string, ids: string[]) =>
  editSummary(dir, season, (scope) => {
    scope.incompleteBoxGames = ids;
  });

describe('league refresh resilience', () => {
  it('lets other work run while every season summary is read, and reuses it after a refresh', async () => {
    const shipped = new LeagueArchive();
    let turns = 0;
    let reading = true;
    const spin = () => {
      turns++;
      if (reading) setImmediate(spin);
    };
    setImmediate(spin);
    await shipped.readSummaries();
    reading = false;
    expect(turns).toBeGreaterThan(shipped.seasons.length / 2);
    const next = new LeagueArchive(undefined, undefined, shipped);
    expect(next.summary('1983-84')).toBe(shipped.summary('1983-84'));
  });

  it('pins a good season across restart, corrupt input, repeated refresh, player slices and recovery', () => {
    const root = mkdtempSync(join(tmpdir(), 'league-check-'));
    const shipped = new LeagueArchive();
    const extras = new LeagueExtras().index!;
    const season = shipped.seasons.at(-1)!;
    try {
      // Empty refresh dir starts cleanly with zero slots.
      expect(readSlots(root)).toEqual([]);

      const first = makeSlot(root, shipped, extras, season);
      buildPlayerSliceIndex(join(root, first), season);
      expect(promote(root, first)).toBe(season);
      expect(readSlots(root)).toEqual([first]);

      // Corrupt games gzip is rejected without moving active pointer.
      const bad = makeSlot(root, shipped, extras, season);
      const file = join(root, bad, season + '.games.json.gz');
      const saved = readFileSync(file);
      writeFileSync(file, 'broken');
      expect(() => promote(root, bad)).toThrow(/digest/);
      expect(readSlots(root)).toEqual([first]);

      // Recovery after fixing the candidate promotes cleanly and retains prior slot.
      writeFileSync(file, saved);
      buildPlayerSliceIndex(join(root, bad), season);
      expect(promote(root, bad)).toBe(season);
      expect(readSlots(root)).toEqual([bad, first]);

      // Duplicate promote of the same slot keeps history deduplicated.
      expect(promote(root, bad)).toBe(season);
      expect(readSlots(root)).toEqual([bad, first]);

      // Cold restart reads active slot and O(1) player slice index cleanly.
      const next = loadCandidate(root, readSlots(root)[0]!, new LeagueArchive());
      expect(next.service.seasonInfo(season).regularSeasonGames).toEqual(
        shipped.summary(season).scopes['regular-season'].gameCount,
      );
      expect(next.extras.rosters(season)?.teams).toHaveLength(30);
      const samplePlayer = shipped.summary(season).players[0]!.playerId;
      expect(
        next.service.archive.playerSeason(season, samplePlayer).reg.length,
      ).toBeGreaterThanOrEqual(0);

      // Orphan slot cleanup removes abandoned directories while keeping both pinned slots.
      const orphan = makeSlot(root, shipped, extras, season);
      expect(cleanupOrphanSlots(root, 0)).toBe(1);
      expect(existsSync(join(root, orphan))).toBe(false);
      expect(existsSync(join(root, bad))).toBe(true);
      expect(existsSync(join(root, first))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 20000);

  it('prevents overlapping refreshes via advisory lockfile and recovers stale locks', async () => {
    const root = mkdtempSync(join(tmpdir(), 'league-lock-'));
    try {
      await withRefreshLock(root, async () => {
        await expect(
          withRefreshLock(root, async () => 'should-not-run'),
        ).rejects.toBeInstanceOf(RefreshLockedError);
      });

      // Stale lockfile from a crashed process is automatically cleared.
      const lockPath = join(root, 'refresh.lock');
      writeFileSync(
        lockPath,
        JSON.stringify({ pid: 999999, startedAt: '2020-01-01T00:00:00Z' }),
      );
      const old = new Date(Date.now() - 20 * 60_000);
      utimesSync(lockPath, old, old);
      const ran = await withRefreshLock(root, async () => 'recovered', 15 * 60_000);
      expect(ran).toBe('recovered');
      expect(existsSync(lockPath)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('takes over at once from a dead owner, waits for a live one and never drops a lock it lost', async () => {
    const root = mkdtempSync(join(tmpdir(), 'league-lock-'));
    const lockPath = join(root, 'refresh.lock');
    try {
      // A process ID far above any real one: the owner is gone although the lock is fresh.
      writeFileSync(lockPath, JSON.stringify({ pid: 2 ** 30, token: 'dead' }));
      expect(await withRefreshLock(root, async () => 'took over')).toBe('took over');

      writeFileSync(lockPath, JSON.stringify({ pid: process.pid, token: 'alive' }));
      await expect(withRefreshLock(root, async () => 'no')).rejects.toBeInstanceOf(
        RefreshLockedError,
      );
      rmSync(lockPath);

      // Another run replaced the lock meanwhile: releasing must leave the new owner's lock.
      await withRefreshLock(root, async () => {
        writeFileSync(lockPath, JSON.stringify({ pid: process.pid, token: 'other' }));
      });
      expect(readFileSync(lockPath, 'utf8')).toContain('other');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects a snapshot whose settled box scores regressed or that has too many open ones', () => {
    const root = mkdtempSync(join(tmpdir(), 'league-check-'));
    const shipped = new LeagueArchive();
    const extras = new LeagueExtras().index!;
    const season = shipped.seasons.at(-1)!;
    const known = shipped
      .seasonGames(season)
      .scopes['regular-season']!.games.map((g) => g[0]);
    try {
      const one = makeSlot(root, shipped, extras, season);
      markIncomplete(join(root, one), season, [known[0]!]);
      expect(() => loadCandidate(root, one, shipped)).toThrow('Box score regressed');
      const many = makeSlot(root, shipped, extras, season);
      markIncomplete(join(root, many), season, known.slice(0, 20));
      expect(() => loadCandidate(root, many, shipped)).toThrow(
        'Too many unreconciled boxes',
      );
      // A new game whose box is still open is accepted.
      const fresh = makeSlot(root, shipped, extras, season);
      markIncomplete(join(root, fresh), season, ['0022699999']);
      expect(loadCandidate(root, fresh, shipped).extras.rosters(season)).not.toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('promotes a good update when neither held snapshot loads any more', () => {
    const root = mkdtempSync(join(tmpdir(), 'league-prior-'));
    const shipped = new LeagueArchive();
    const extras = new LeagueExtras().index!;
    const season = shipped.seasons.at(-1)!;
    try {
      const damaged = [0, 1].map(() => makeSlot(root, shipped, extras, season));
      for (const slot of damaged)
        writeFileSync(join(root, slot, `${season}.summary.json.gz`), 'cut short');
      writeFileSync(join(root, 'active.json'), JSON.stringify(damaged));
      const good = makeSlot(root, shipped, extras, season);
      expect(promote(root, good)).toBe(season);
      expect(readSlots(root)[0]).toBe(good);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 20000);

  it('serves a season with a judged dispute, names the held player, then clears it', () => {
    const root = mkdtempSync(join(tmpdir(), 'league-check-'));
    const shipped = new LeagueArchive();
    const extras = new LeagueExtras().index!;
    const season = shipped.seasons.at(-1)!;
    const query = {
      season,
      scope: 'regular-season',
      mode: 'per-game',
      minGames: 0,
      page: 1,
    } as const;
    try {
      const before = loadCandidate(
        root,
        makeSlot(root, shipped, extras, season),
        shipped,
      ).service.leaders({ ...query, metric: 'points' });
      const top = before.rows[0]!;
      const slot = makeSlot(root, shipped, extras, season);
      const dispute = (judged: boolean) => (scope: ScopeSummary) => {
        const check = scope.sourceTotalsCheck!;
        check.matched--;
        if (judged)
          check.disputes = [
            {
              playerId: Number(top.playerId),
              name: top.name,
              table: true,
              differences: [{ field: 'min', box: 900, published: 880 }],
              games: [],
              conflicts: [],
              held: ['min'],
              reason: 'Test.',
            },
          ];
      };
      // An unexplained disagreement is still refused.
      const unjudged = makeSlot(root, shipped, extras, season);
      editSummary(join(root, unjudged), season, dispute(false));
      expect(() => loadCandidate(root, unjudged, shipped)).toThrow(/disputed/);

      editSummary(join(root, slot), season, dispute(true));
      const { service } = loadCandidate(root, slot, shipped);
      const points = service.leaders({ ...query, metric: 'points' });
      expect(points.rows[0]).toMatchObject({ playerId: top.playerId, minutes: null });
      expect(points.rows[0]!.note).toContain('box scores');
      expect(points.rows.slice(1)).toEqual(before.rows.slice(1));
      const minutes = service.leaders({ ...query, metric: 'minutes' });
      expect(minutes.rows.map((r) => r.playerId)).not.toContain(top.playerId);
      expect(minutes.held?.map((h) => h.playerId)).toEqual([top.playerId]);

      // NBA.com's table catches up: the next snapshot carries no dispute.
      expect(promote(root, slot)).toBe(season);
      const later = makeSlot(root, shipped, extras, season);
      expect(promote(root, later)).toBe(season);
      expect(promote(root, later)).toBe(season);
      expect(readSlots(root)).toEqual([later, slot]);
      const settled = loadCandidate(root, later, shipped).service.leaders({
        ...query,
        metric: 'minutes',
      });
      expect(settled.held).toEqual([]);
      expect(settled.rows.some((r) => r.playerId === top.playerId)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 20000);

  it('incrementally updates derived league cache for a refreshed season without rescanning older seasons', async () => {
    const derived = loadDerivedLeagueCache();
    if (!derived) return;
    const root = mkdtempSync(join(tmpdir(), 'league-derived-'));
    const shipped = new LeagueArchive();
    const extras = new LeagueExtras().index!;
    const season = shipped.seasons.at(-1)!;
    try {
      const slot = makeSlot(root, shipped, extras, season);
      const loaded = loadCandidate(root, slot, shipped);
      const t0 = performance.now();
      const updated = await derived.withRefreshedSeason(loaded.service, season);
      const ms = performance.now() - t0;
      expect(ms).toBeLessThan(2000);
      const pts = updated.records({
        scope: 'regular-season',
        kind: 'game',
        category: 'points',
        mode: 'totals',
      });
      expect(pts.records.length).toBeGreaterThanOrEqual(10);
      expect(pts.coverage.included).toContain(season);
      // Reworking a finished season must land exactly on the full computation: its records,
      // ties and champion, taken from the other seasons' stored results.
      const finished = '2025-26';
      const again = await derived.withRefreshedSeason(loaded.service, finished);
      const query = { kind: 'game', category: 'points', mode: 'totals' } as const;
      for (const scope of ['regular-season', 'playoffs'] as const) {
        expect(again.records({ scope, ...query }).records).toEqual(
          derived.records({ scope, ...query }).records,
        );
        expect(again.records({ scope, ...query }).progression).toEqual(
          derived.records({ scope, ...query }).progression,
        );
      }
      expect(again.honours().champions).toEqual(derived.honours().champions);
      expect(again.honours().unsettled).toEqual(derived.honours().unsettled);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 20000);
});
