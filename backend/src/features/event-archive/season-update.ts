// Brings one season of the event archive up to date from a few games' NBA.com answers. Games that
// are already archived and still equal their box score are carried over untouched, so a nightly
// update asks for last night's games and nothing else. Every rule is the full builder's own.
import { createHash } from 'node:crypto';
import { analyse, readV3Actions, toEvents } from '../league/league-pbp.js';
import type { EventArchive } from './event-archive.js';
import {
  EVENT_SCOPES,
  EventManifestSchema,
  scopeOfGame,
  type EventManifest,
  type EventSeason,
} from './event-manifest.js';
import { informative, resultSet, shotFrom } from './nba-rows.js';
import { encodePlays, type PlayRow } from './play-file.js';
import { indexPlayers, packPlayerIndex } from './player-index.js';
import { shotsFromPlays } from './play-shots.js';
import { readRotation, stintsFromRotation } from './rotation-stints.js';
import {
  placeShot,
  reconcileGame,
  rimConvention,
  type BoxShooting,
  type RawShot,
} from './shot-reconcile.js';
import {
  encodeShots,
  POSITION,
  SHOT_ZONES,
  ShotTable,
  type ShotGame,
  type ShotRow,
} from './shot-table.js';
import { encodeStints, type Stint, type StintGame } from './stint-table.js';
import { stintProblem } from './stint-check.js';

export interface UpdateGame extends ShotGame {
  homeScore: number;
  awayScore: number;
  lines: (BoxShooting & { teamId: number; minutes: number | null })[];
}
/** NBA.com's three answers for one finished game. */
export interface GameSources {
  chart: unknown;
  plays: unknown;
  rotation: unknown;
  retrievedAt: string;
}
const RETRY_DAYS = 7;
/** Updates live on the server's disk, not in the repository: light compression, far less work. */
const QUALITY = 5;
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const file = (b: Buffer) => ({ sha256: sha256(b), bytes: b.length });

/** Totals that change when NBA.com corrects a box score: a changed game is fetched again. */
function shotsMatch(
  table: ShotTable,
  ranges: Map<string, [number, number]>,
  g: UpdateGame,
) {
  const at = ranges.get(g.id);
  if (!at) return false;
  const seen = new Map<number, [number, number, number, number]>();
  for (let i = at[0]; i < at[1]; i++) {
    const id = table.header.players[table.player[i]!]![0];
    const t = seen.get(id) ?? [0, 0, 0, 0];
    const made = table.flags[i]! & 1,
      three = (table.flags[i]! & 2) >> 1;
    t[0] += made;
    t[1]++;
    t[2] += made & three;
    t[3] += three;
    seen.set(id, t);
  }
  return g.lines.every((l) => {
    const t = seen.get(l.playerId) ?? [0, 0, 0, 0];
    return l.tally.every((v, i) => v === t[i]);
  });
}
function rangesOf(table: ShotTable) {
  const out = new Map<string, [number, number]>();
  for (let i = 0; i < table.count; i++) {
    const id = table.header.games[table.game[i]!]![0];
    const at = out.get(id);
    if (at) at[1] = i + 1;
    else out.set(id, [i, i + 1]);
  }
  return out;
}

/** Finished games the archive lacks, whose box score has changed, or that recently failed a check. */
export function gamesToFetch(
  base: EventArchive,
  season: string,
  games: readonly UpdateGame[],
): string[] {
  const entry = base.entry(season);
  const table = entry ? base.shots(season) : null;
  const ranges = table ? rangesOf(table) : new Map<string, [number, number]>();
  const disputed = new Set([
    ...(entry?.shotDisputes ?? []).map((d) => d.gameId),
    ...(entry?.playIssues ?? []).map((d) => d.gameId),
    ...((entry &&
      base
        .stints(season)
        ?.header.games.filter((g) => g[4])
        .map((g) => g[0])) ||
      []),
  ]);
  const newest = games.reduce((a, g) => (g.date > a ? g.date : a), '');
  const recent = new Date(Date.parse(newest || '2000-01-01') - RETRY_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return games
    .filter((g) =>
      disputed.has(g.id) ? g.date >= recent : !table || !shotsMatch(table, ranges, g),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
    .map((g) => g.id);
}

export interface SeasonFiles {
  manifest: EventManifest;
  files: Map<string, Buffer>;
  added: string[];
}

export function updateSeason(
  base: EventArchive,
  /** The committed archive alone: its plays need no second copy. */
  committed: EventArchive,
  season: string,
  games: readonly UpdateGame[],
  names: ReadonlyMap<number, string>,
  fetched: ReadonlyMap<string, GameSources>,
): SeasonFiles {
  const prior = base.entry(season);
  const priorShots = prior ? base.shots(season) : null;
  const priorStints = prior ? base.stints(season) : null;
  const people = new Map<number, string>([
    ...(priorShots?.header.players ?? []),
    ...(priorStints?.header.players ?? []),
    ...names,
  ]);

  // --- read the new answers; a game counts only when its plays reach the official final
  const fresh = new Map<
    string,
    {
      chart: RawShot[];
      duplicates: number;
      actions: Record<string, unknown>[];
      rows: PlayRow[];
    }
  >();
  const byId = new Map(games.map((g) => [g.id, g]));
  for (const [id, source] of fetched) {
    const g = byId.get(id);
    if (!g) continue;
    const chart = new Map<number, RawShot>();
    let duplicates = 0;
    for (const raw of resultSet(source.chart, 'Shot_Chart_Detail')) {
      const s = shotFrom(raw);
      if (
        s.gameId !== id ||
        s.date !== g.date.replaceAll('-', '') ||
        ![g.homeId, g.awayId].includes(s.teamId)
      )
        throw new Error(`Shot ${s.gameId}:${s.eventId} does not belong to game ${id}.`);
      if (chart.has(s.eventId)) duplicates++;
      else chart.set(s.eventId, s);
      if (!people.has(s.playerId)) people.set(s.playerId, s.name);
    }
    const actions =
      (source.plays as { game?: { actions?: Record<string, unknown>[] } }).game
        ?.actions ?? [];
    actions.sort((a, b) => Number(a.actionId) - Number(b.actionId));
    const rows = readV3Actions(actions);
    const last = rows.reduce((a, r, i) => (r.score ? i : a), -1);
    const end = last < 0 ? null : rows[last]!.score!;
    if (!chart.size || end?.[0] !== g.homeScore || end[1] !== g.awayScore) continue;
    fresh.set(id, { chart: [...chart.values()], duplicates, actions, rows });
  }

  // --- the season's games: those carried over and those just read
  const kept = new Set(
    (priorShots?.header.games ?? []).map((g) => g[0]).filter((id) => !fresh.has(id)),
  );
  const list: ShotGame[] = [
    ...(priorShots?.header.games ?? [])
      .filter((g) => kept.has(g[0]))
      .map(([id, date, homeId, awayId]) => ({ id, date, homeId, awayId })),
    ...[...fresh.keys()].map((id) => {
      const { date, homeId, awayId } = byId.get(id)!;
      return { id, date, homeId, awayId };
    }),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  // --- shots
  const convention = prior
    ? new Set(prior.rimConvention)
    : rimConvention([...fresh.values()].flatMap((f) => f.chart));
  const zones = new Map<string, RawShot>();
  for (const f of fresh.values())
    for (const s of f.chart) zones.set(`${s.x}:${s.y}:${s.three}`, s);
  const rows: ShotRow[] = [];
  if (priorShots)
    for (let i = 0; i < priorShots.count; i++) {
      const row = priorShots.row(i);
      if (kept.has(row.gameId)) rows.push(row);
    }
  const shotDisputes = (prior?.shotDisputes ?? []).filter((d) => kept.has(d.gameId));
  for (const [id, f] of fresh) {
    const g = byId.get(id)!;
    const plays = shotsFromPlays(id, f.actions);
    const result = reconcileGame(f.chart, plays, g.lines, (x, y, three) =>
      zones.get(`${x}:${y}:${three}`),
    );
    const sums = g.lines.every(
      (l) =>
        l.points === null ||
        l.freeThrows === null ||
        l.points === 2 * l.tally[0] + l.tally[2] + l.freeThrows,
    );
    if (result.status === 'disputed' || !sums)
      shotDisputes.push({
        gameId: id,
        detail:
          result.detail ??
          'Box score points do not equal field goals plus free throws.',
      });
    const measured = new Map(plays.map((p) => [p.eventId, p.distance]));
    for (const { shot, recovered } of result.shots)
      rows.push(
        placeShot(
          shot,
          shot.teamId === g.homeId,
          convention,
          recovered,
          measured.get(shot.eventId) ?? null,
        ),
      );
  }
  const shots = encodeShots(season, list, people, rows, QUALITY);

  // --- plays: only what the committed file does not hold
  const own = new Map<string, PlayRow[]>();
  const playIssues = (prior?.playIssues ?? []).filter((d) => kept.has(d.gameId));
  for (const id of kept) {
    if (committed.hasPlays(id)) continue;
    const carried = base.plays(id);
    if (carried) own.set(id, carried);
  }
  for (const [id, f] of fresh) {
    own.set(id, f.rows);
    const { events, corrections } = toEvents(f.rows);
    const { periodScores } = analyse(events, corrections);
    const periods = Math.max(...events.map((e) => e.period));
    if (periods < 4 || periodScores.length !== periods)
      playIssues.push({
        gameId: id,
        detail: `Only ${periodScores.length} periods recorded`,
      });
  }
  const plays = encodePlays(season, own, QUALITY);

  // --- lineups, from NBA.com's rotations
  const stintGames: StintGame[] = [];
  const stints: Stint[] = (priorStints?.stints ?? []).filter((s) => kept.has(s.gameId));
  const known = new Map(priorStints?.header.games.map((g) => [g[0], g[4]]) ?? []);
  for (const g of list) {
    if (kept.has(g.id)) {
      stintGames.push({
        ...g,
        excluded: known.get(g.id) ?? (known.has(g.id) ? null : 'No lineup record'),
      });
      continue;
    }
    const full = byId.get(g.id)!;
    let built: Stint[] | null = null;
    try {
      built = stintsFromRotation(
        g.id,
        readRotation(fetched.get(g.id)!.rotation),
        fresh.get(g.id)!.rows,
      );
    } catch {
      // No readable rotation: the game's lineups stay out until it has one.
    }
    const problem = built
      ? stintProblem(
          built,
          full.lines.map((l) => ({
            playerId: l.playerId,
            teamIsHome: l.teamId === g.homeId,
            minutes: l.minutes,
          })),
          [full.homeScore, full.awayScore],
        )
      : 'No lineup record';
    stintGames.push({ ...g, excluded: problem });
    if (!problem) stints.push(...built!.filter(informative));
  }
  const stintBytes = stints.length
    ? encodeStints(season, stintGames, people, stints, QUALITY)
    : null;

  // --- coverage, counted from what was just written
  const table = new ShotTable(shots);
  const entry: EventSeason = {
    season,
    shots: file(shots),
    plays: file(plays),
    stints: stintBytes ? file(stintBytes) : null,
    shotCoverage: {},
    playCoverage: {},
    stintCoverage: {},
    shotDisputes,
    playIssues,
    rimConvention: [...convention].sort(),
    sources: [
      ...(prior?.sources ?? []).filter((s) => !/^Season update/.test(s.name)),
      {
        name: `Season update from NBA.com, latest ${fresh.size} games`,
        url: 'https://stats.nba.com/stats/shotchartdetail',
        sha256: null,
        retrievedAt:
          [...fetched.values()]
            .map((f) => f.retrievedAt)
            .sort()
            .at(-1) ?? new Date().toISOString(),
      },
    ].slice(-12),
  };
  const disputed = new Set(shotDisputes.map((d) => d.gameId));
  const issues = new Set(playIssues.map((d) => d.gameId));
  // Games the league archive has but this update could not read still count as eligible.
  const every = new Map([...games, ...list].map((g) => [g.id, g.date]));
  const ranges = rangesOf(table);
  // Expanding every game again to count its events would cost seconds: carry the count over and
  // adjust it for the games read just now.
  const replaced = [...fresh.keys()].filter((id) => base.hasPlays(id));
  for (const scope of EVENT_SCOPES) {
    const ids = [...every.keys()].filter((id) => scopeOfGame(id) === scope);
    if (!ids.length) continue;
    const dates = ids.map((id) => every.get(id)!).sort();
    const c = {
      eligible: ids.length,
      withShots: 0,
      reconciled: 0,
      corrected: 0,
      attempts: 0,
      makes: 0,
      threes: 0,
      threeMakes: 0,
      located: 0,
      atRim: 0,
      unlocated: 0,
      recovered: 0,
      duplicates:
        (prior?.shotCoverage[scope]?.duplicates ?? 0) +
        ids.reduce((a, id) => a + (fresh.get(id)?.duplicates ?? 0), 0),
      zones: SHOT_ZONES.map(() => [0, 0] as [number, number]),
      from: dates[0]!,
      to: dates.at(-1)!,
    };
    const inScope = (id: string) => scopeOfGame(id) === scope;
    const p = {
      eligible: ids.length,
      withPlays: 0,
      finalMatches: 0,
      events:
        (prior?.playCoverage[scope]?.events ?? 0) -
        replaced.filter(inScope).reduce((a, id) => a + base.plays(id)!.length, 0) +
        [...fresh].reduce((a, [id, f]) => a + (inScope(id) ? f.rows.length : 0), 0),
    };
    const known = new Map(stintGames.map((g) => [g.id, g.excluded]));
    const verified = ids.filter((id) => known.get(id) === null).length;
    for (const id of ids) {
      const at = ranges.get(id);
      if (at) {
        c.withShots++;
        let recovered = 0;
        for (let i = at[0]; i < at[1]; i++) {
          const flags = table.flags[i]!,
            made = flags & 1;
          c.attempts++;
          c.makes += made;
          if (flags & 2) {
            c.threes++;
            c.threeMakes += made;
          }
          if (flags & 32) recovered++;
          const position = table.position(i);
          if (position === POSITION.located) c.located++;
          else if (position === POSITION.rim) c.atRim++;
          else c.unlocated++;
          const zone = table.header.places[table.place[i]!]![0];
          if (zone) {
            const z = c.zones[SHOT_ZONES.indexOf(zone)]!;
            z[0]++;
            z[1] += made;
          }
        }
        c.recovered += recovered;
        if (!disputed.has(id)) {
          c.reconciled++;
          if (recovered) c.corrected++;
        }
      }
      if (own.has(id) || committed.hasPlays(id)) {
        p.withPlays++;
        if (!issues.has(id)) p.finalMatches++;
      }
    }
    entry.shotCoverage[scope] = c;
    entry.playCoverage[scope] = p;
    entry.stintCoverage[scope] = {
      eligible: ids.length,
      verified,
      excluded: ids.length - verified,
      stints: stints.filter((s) => scopeOfGame(s.gameId) === scope).length,
    };
  }
  const players = packPlayerIndex(indexPlayers([table]));
  const manifest = EventManifestSchema.parse({
    kind: 'nba-event-archive',
    version: 1,
    players: file(players),
    seasons: [entry],
  });
  return {
    manifest,
    added: [...fresh.keys()],
    files: new Map([
      [`${season}.shots`, shots],
      [`${season}.plays`, plays],
      ...(stintBytes ? [[`${season}.stints`, stintBytes] as const] : []),
      ['players.index', players],
      ['index.json', Buffer.from(JSON.stringify(manifest))],
    ]),
  };
}

/** An update may only add: refuse one that loses a verified game or shrinks the season. */
export function checkUpdate(base: EventArchive, next: EventArchive, season: string) {
  const before = base.entry(season),
    after = next.entry(season);
  if (!after) throw new Error('The update has no season.');
  // Opening each file proves its digest and its row counts.
  const shots = next.shots(season);
  next.stints(season);
  if (!before) return;
  const have = new Set(shots.header.games.map((g) => g[0]));
  if (base.shots(season).header.games.some((g) => !have.has(g[0])))
    throw new Error('The update lost a game.');
  const bad = new Set(after.shotDisputes.map((d) => d.gameId));
  const badBefore = new Set(before.shotDisputes.map((d) => d.gameId));
  if (
    [...bad].some(
      (id) => !badBefore.has(id) && base.shots(season).gameAt(id) !== undefined,
    )
  )
    throw new Error('A game that agreed with its box score no longer does.');
}
