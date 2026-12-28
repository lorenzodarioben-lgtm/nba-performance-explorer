import { deepStrictEqual } from 'node:assert';
import { createHash } from 'node:crypto';
import {
  closeSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  LeagueArchive,
  type PlayerGameLine,
  type PlayerSeasonSlice,
} from './league-archive.js';
import { LeagueExtras } from './league-extras.js';
import { LeagueService } from './league-service.js';
import { readSlots, SLOT_RE } from './league-refresh-slots.js';
import { tooManyDisputes } from './league-totals-check.js';

export { RefreshLockedError, withRefreshLock } from './league-refresh-lock.js';
export { readSlots } from './league-refresh-slots.js';

export interface RefreshRuntimeStatus {
  enabled: boolean;
  activeSlot: string | null;
  loadedSeason: string | null;
  loadedAt: string | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastFailure: string | null;
  consecutiveFailures: number;
}

/** The archive's own limit for player rankings, applied to a refreshed season. */
const MAX_INCOMPLETE_SHARE = 0.005;

/** Removes unpinned season-* directories older than minAgeMs (keeps every slot in active.json). */
export function cleanupOrphanSlots(root: string, minAgeMs = 10 * 60_000) {
  let pinned: Set<string>;
  try {
    pinned = new Set(readSlots(root));
  } catch {
    return 0;
  }
  let removed = 0;
  const now = Date.now();
  for (const name of readdirSync(root)) {
    if (!SLOT_RE.test(name) || pinned.has(name)) continue;
    const full = join(root, name);
    try {
      if (minAgeMs > 0 && now - statSync(full).mtimeMs < minAgeMs) continue;
      rmSync(full, { recursive: true, force: true });
      removed++;
    } catch {
      // Best-effort orphan cleanup.
    }
  }
  return removed;
}

/** Precomputes the O(1) gzipped player range-slice index for a single refreshed season slot. */
export function buildPlayerSliceIndex(slotDir: string, season: string) {
  const dirUrl = pathToFileURL(slotDir + sep);
  const archive = new LeagueArchive(dirUrl);
  const entry = archive.index.seasons.find((e) => e.season === season);
  if (!entry) throw Error(`Season ${season} missing from refreshed slot`);
  const scopes = archive.seasonGames(season).scopes;
  const file = new URL(`${season}.${entry.gamesSha256}.players`, dirUrl);
  const offsets: Record<string, [number, number, string]> = {};
  const group = (lines: PlayerGameLine[]) => {
    const out = new Map<number, PlayerGameLine[]>();
    for (const l of lines) {
      let arr = out.get(l.playerId);
      if (!arr) {
        arr = [];
        out.set(l.playerId, arr);
      }
      arr.push(l);
    }
    return out;
  };
  const reg = group(archive.playerLines(season, 'regular-season'));
  const po = group(archive.playerLines(season, 'playoffs'));
  let start = 0;
  const fd = openSync(file, 'w');
  let first: PlayerSeasonSlice | undefined;
  const players = archive.summary(season).players;
  try {
    for (const { playerId } of players) {
      const rows = reg.get(playerId) ?? [];
      const post = po.get(playerId) ?? [];
      const teams = new Set([...rows, ...post].map((l) => l.teamId));
      const slice: PlayerSeasonSlice = {
        reg: rows,
        po: post,
        games: scopes['regular-season'].games.filter(
          (g) => teams.has(g[2]) || teams.has(g[3]),
        ),
        postGames: (scopes.playoffs?.games ?? []).filter(
          (g) => teams.has(g[2]) || teams.has(g[3]),
        ),
      };
      first ??= slice;
      const b = gzipSync(JSON.stringify(slice), { level: 2 });
      if (writeSync(fd, b) !== b.length) throw Error('Truncated player index');
      offsets[playerId] = [
        start,
        b.length,
        createHash('sha256').update(b).digest('hex'),
      ];
      start += b.length;
    }
  } finally {
    closeSync(fd);
  }
  writeFileSync(new URL(file.href + '.json'), JSON.stringify(offsets));
  if (first && players[0]) {
    deepStrictEqual(archive.playerSeason(season, players[0].playerId), first);
  }
}

// Load the single-season candidate completely before exposing a new generation.
// This also pins the two parsed files for requests still using the prior generation.
export function loadCandidate(root: string, slot: string, base: LeagueArchive) {
  if (!SLOT_RE.test(slot)) throw Error('Invalid snapshot slot');
  const dir = pathToFileURL(join(root, slot) + sep);
  const delta = new LeagueArchive(dir);
  const season = delta.seasons[0]!;
  if (delta.seasons.length !== 1 || season < base.seasons.at(-1)!)
    throw Error('Unexpected season');
  const s = delta.summary(season),
    g = delta.seasonGames(season),
    r = new LeagueExtras(dir).rosters(season);
  const reg = s.scopes['regular-season'];
  if (
    s.season !== season ||
    g.season !== season ||
    r?.season !== season ||
    reg.teams.length !== 30 ||
    !reg.sourceTotalsCheck?.compared ||
    !s.standings ||
    s.standings.length !== 30 ||
    r.teams.length !== 30
  )
    throw Error('Incomplete season');
  if (s.status !== 'complete')
    throw Error(`Unverified season: ${s.statusNotes.at(-1) ?? 'no reason given'}`);
  // A player NBA.com's feeds disagree about must be named and judged, never waved through.
  for (const scope of ['regular-season', 'playoffs'] as const) {
    const check = s.scopes[scope]?.sourceTotalsCheck;
    if (!check) continue;
    const open = check.compared - check.matched - check.restatements;
    const judged = check.disputes?.filter((d) => d.table).length ?? 0;
    if (open !== judged || tooManyDisputes(open, check.compared))
      throw Error(`${open} players' season totals are disputed`);
  }
  for (const t of reg.teams) {
    const standing = s.standings.find((x) => x.teamId === t.teamId);
    if (
      !standing ||
      standing.wins !== t.w ||
      standing.losses !== t.l ||
      !r.teams.find((x) => x.teamId === t.teamId)?.players.length
    )
      throw Error('Standings or roster mismatch');
  }
  for (const scope of ['regular-season', 'playoffs'] as const) {
    const data = g.scopes[scope],
      meta = s.scopes[scope];
    const ids = new Set(data?.games.map((row) => row[0]) ?? []);
    if (
      ids.size !== (meta?.gameCount ?? 0) ||
      ids.size !== (data?.games.length ?? 0) ||
      meta?.quarantined.length
    )
      throw Error('Unreconciled games');
    // One box NBA.com has not settled yet must not freeze every later result: a few new ones are
    // allowed (and labelled in the app), but a box that already reconciled may not regress.
    const incomplete = meta?.incompleteBoxGames ?? [];
    if (incomplete.length > Math.max(1, ids.size * MAX_INCOMPLETE_SHARE))
      throw Error('Too many unreconciled boxes');
    if (incomplete.length && base.has(season)) {
      const known = base.seasonGames(season).scopes[scope]?.games ?? [];
      const pending = new Set(base.summary(season).scopes[scope]?.incompleteBoxGames);
      const settled = new Set(known.map((r) => r[0]).filter((id) => !pending.has(id)));
      if (incomplete.some((id) => settled.has(id))) throw Error('Box score regressed');
    }
    if (
      base.has(season) &&
      base.seasonGames(season).scopes[scope]?.games.some((row) => !ids.has(row[0]))
    )
      throw Error('Lost game');
  }
  if (base.has(season) && s.builtAt < base.summary(season).builtAt)
    throw Error('Older snapshot');
  return {
    service: new LeagueService(new LeagueArchive(undefined, delta, base)),
    extras: new LeagueExtras(undefined, r),
    season,
    builtAt: s.builtAt,
  };
}

export function promote(root: string, slot: string) {
  const prior = readSlots(root);
  const shipped = new LeagueArchive();
  let base = shipped;
  // The newest held snapshot that still loads. One that is damaged, or older than the shipped
  // archive, is passed over; it must never stop a good update.
  for (const held of prior) {
    try {
      base = loadCandidate(root, held, shipped).service.archive;
      break;
    } catch {
      // Try the one before it, then the shipped archive.
    }
  }
  const accepted = loadCandidate(root, slot, base);
  const nextSlots = [slot, ...prior.filter((s) => s !== slot).slice(0, 1)];
  const tmp = join(
    root,
    `pending-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`,
  );
  try {
    writeFileSync(tmp, JSON.stringify(nextSlots));
    renameSync(tmp, join(root, 'active.json'));
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // Ignore cleanup failure.
    }
    throw err;
  }
  return accepted.season;
}
