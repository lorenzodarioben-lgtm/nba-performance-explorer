// Answers every shot question from the event archive: any season since 1996-97, regular season,
// playoffs or play-in, one or two players, one game, or the same player in two seasons. A query
// scans typed columns on the server and returns only totals, court cells and one page of rows.
import {
  SHOT_MARK_LIMIT,
  ShotBoxResponseSchema,
  ShotDirectorySchema,
  ShotResponseSchema,
  ShotZoneSchema,
  type DirectoryTeam,
  type ObservedShootingCounts,
  type ShotAttempt,
  type ShotBoxResponse,
  type ShotDirectory,
  type ShotLeagueBaseline,
  type ShotQuery,
  type ShotResponse,
  type ShotScope,
} from '@nba-performance-explorer/contracts';
import type { EventArchive } from '../event-archive/event-archive.js';
import { scopeOfGame, type ShotCoverage } from '../event-archive/event-manifest.js';
import { freeThrowsFromPlays } from '../event-archive/play-shots.js';
import { POSITION, SHOT_ZONES } from '../event-archive/shot-row.js';
import type { ShotTable } from '../event-archive/shot-table.js';
import type { LeagueArchive } from '../league/league-archive.js';
import { value, type Line } from '../league/league-data.js';
import { STUDY_SCOPE, STUDY_SEASON, sourceOf } from './shot-sources.js';

/** Distance bins in whole source feet: [0, 2], [3, 5] … [27, 29], then 30 and beyond. */
const BIN_FEET = 3;
const BINS = 11;
export const SHOT_EXPORT_LIMIT = 25_000;
const NO_DISTANCE = 255;

/** A game's shots read from a live feed instead of the archive. */
export interface LiveShots {
  table: ShotTable;
  retrievedAt: string;
  inProgress: boolean;
  /** Free throws made and attempted by player ID. */
  freeThrows: Map<string, [number, number]>;
}
export class ShotRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const absent = (message: string) =>
  new ShotRequestError(404, 'SHOT_SELECTION_NOT_FOUND', message);

export interface Tallied {
  attempts: number;
  makes: number;
  threes: number;
  threeMakes: number;
}
export function rates(t: Tallied, minAttempts: number) {
  const enough = t.attempts > 0 && t.attempts >= minAttempts;
  return {
    attempts: t.attempts,
    makes: t.makes,
    fgPercentage: enough ? t.makes / t.attempts : null,
    efgPercentage: enough ? (t.makes + 0.5 * t.threeMakes) / t.attempts : null,
    pointsPerAttempt: enough ? (2 * t.makes + t.threeMakes) / t.attempts : null,
  };
}
const empty = (): Tallied => ({ attempts: 0, makes: 0, threes: 0, threeMakes: 0 });
function count(t: Tallied, flags: number) {
  t.attempts++;
  if (flags & 2) t.threes++;
  if (flags & 1) {
    t.makes++;
    if (flags & 2) t.threeMakes++;
  }
}

interface Cohort {
  season: string;
  scope: ShotScope;
  table: ShotTable;
  teams: Map<number, DirectoryTeam>;
  coverage: ShotCoverage | null;
  live: LiveShots | null;
}
type Filters = Omit<ShotQuery, 'players' | 'vs' | 'season' | 'scope'>;
interface Selection {
  cohort: Cohort;
  playerId: number | null;
  rows: Uint32Array;
}

const label = (season: string) => season.replace('-', '–');
export const scopeLabel = (scope: ShotScope) =>
  scope === 'playoffs'
    ? 'playoffs'
    : scope === 'play-in'
      ? 'play-in tournament'
      : 'regular season';
const bare = (id: string) => id.replace(/^nba:/, '');

export class ShotArchiveProvider {
  private readonly directories = new Map<string, ShotDirectory>();
  private readonly baselines = new Map<string, ShotLeagueBaseline | null>();

  constructor(
    readonly events: EventArchive,
    readonly league: LeagueArchive,
    /** Reads a game the archive does not hold yet from NBA.com's play-by-play. */
    private readonly live?: (
      gameId: string,
      archived: ShotTable | null,
    ) => Promise<LiveShots | null>,
  ) {}

  /** Every season and competition with recorded shots, newest first. */
  available() {
    return this.events.seasons
      .map((season) => ({ season, scopes: this.events.scopes(season) }))
      .filter((s) => s.scopes.length)
      .reverse();
  }

  private teams(season: string) {
    const out = new Map<number, DirectoryTeam>();
    if (!this.league.has(season)) return out;
    for (const t of this.league.summary(season).teams)
      out.set(t.teamId, {
        id: `nba:${t.teamId}`,
        sourceId: String(t.teamId),
        abbreviation: t.abbreviation,
        name: t.name,
      });
    return out;
  }

  private cohort(season: string, scope: ShotScope): Cohort {
    if (!this.events.scopes(season).includes(scope))
      throw absent(
        this.events.entry(season)
          ? `No ${scopeLabel(scope)} shots are recorded for ${label(season)}.`
          : `Shot records begin with 1996–97; ${label(season)} has none.`,
      );
    return {
      season,
      scope,
      table: this.events.shots(season),
      teams: this.teams(season),
      coverage: this.events.entry(season)!.shotCoverage[scope] ?? null,
      live: null,
    };
  }

  /** The cohort for a query; a game the archive lacks is read from NBA.com when it can be. */
  private async cohortFor(q: {
    season: string;
    scope: ShotScope;
    game?: string | undefined;
  }) {
    if (!q.game) return this.cohort(q.season, q.scope);
    const id = bare(q.game);
    const known = this.events.seasonOfGame(id);
    if (known && this.events.shots(known).gameAt(id) !== undefined) {
      if (known !== q.season || scopeOfGame(id) !== q.scope)
        throw absent('That game belongs to another season or competition.');
      return this.cohort(q.season, q.scope);
    }
    const live = await this.live?.(id, known ? this.events.shots(known) : null);
    if (!live) throw absent('No shot locations are published for this game yet.');
    return {
      season: q.season,
      scope: q.scope,
      table: live.table,
      teams: this.teams(q.season),
      coverage: null,
      live,
    } satisfies Cohort;
  }

  private team(c: Cohort, teamId: number): DirectoryTeam {
    return (
      c.teams.get(teamId) ?? {
        id: `nba:${teamId}`,
        sourceId: String(teamId),
        abbreviation: 'UNK',
        name: `Team ${teamId}`,
      }
    );
  }

  /** Rows matching the filters, in game order. */
  private select(c: Cohort, playerId: number | null, q: Filters): Uint32Array {
    const t = c.table;
    const games = t.header.games;
    const player = playerId === null ? -1 : (t.playerAt(playerId) ?? -2);
    if (player === -2) return new Uint32Array();
    const team = q.team ? Number(bare(q.team)) : null;
    // Per game: 0 = excluded, 1 = home attempts, 2 = away attempts, 3 = both.
    const side = new Uint8Array(games.length);
    games.forEach(([id, date, home, away], i) => {
      if (scopeOfGame(id) !== c.scope) return;
      if (q.game && id !== bare(q.game)) return;
      if ((q.from && date < q.from) || (q.to && date > q.to)) return;
      let allowed = 3;
      if (team !== null) allowed &= home === team ? 1 : away === team ? 2 : 0;
      if (q.opponent)
        allowed &=
          (this.team(c, away).abbreviation === q.opponent ? 1 : 0) |
          (this.team(c, home).abbreviation === q.opponent ? 2 : 0);
      side[i] = allowed;
    });
    const places = q.zone
      ? new Set(t.header.places.flatMap((p, i) => (p[0] === q.zone ? [i] : [])))
      : null;
    const action = q.action === undefined ? -1 : t.header.actions.indexOf(q.action);
    if (q.action !== undefined && action < 0) return new Uint32Array();
    const want = (q.type ? 2 : 0) | (q.result ? 1 : 0);
    const need = (q.type === '3PT' ? 2 : 0) | (q.result === 'made' ? 1 : 0);
    const ranged = q.minDistance > 0 || q.maxDistance < 90;
    const r = q.region;
    const out = new Uint32Array(t.count);
    let n = 0;
    for (let i = 0; i < t.count; i++) {
      if (player >= 0 && t.player[i] !== player) continue;
      const flags = t.flags[i]!;
      if (!(side[t.game[i]!]! & (flags & 4 ? 1 : 2))) continue;
      if ((flags & want) !== need) continue;
      if (q.period && t.period[i] !== q.period) continue;
      if (places && !places.has(t.place[i]!)) continue;
      if (action >= 0 && t.action[i] !== action) continue;
      if (ranged) {
        // An attempt without a distance cannot satisfy a distance filter.
        const d = t.distance[i]!;
        if (d === NO_DISTANCE || d < q.minDistance) continue;
        if (q.maxDistance < 90 && d > q.maxDistance) continue;
      }
      if (r) {
        if (((flags >> 3) & 3) !== POSITION.located) continue;
        const x = t.x[i]! / 10,
          y = t.y[i]! / 10;
        if (x < r.x1 || x > r.x2 || y < r.y1 || y > r.y2) continue;
      }
      out[n++] = i;
    }
    return out.slice(0, n);
  }

  private attempt(c: Cohort, i: number): ShotAttempt {
    const row = c.table.row(i);
    const [, date, homeId, awayId] = c.table.header.games[c.table.game[i]!]!;
    const home = this.team(c, homeId),
      away = this.team(c, awayId);
    const located = row.position === POSITION.located;
    return {
      id: `nba:${row.gameId}:${row.eventId}`,
      gameId: `nba:${row.gameId}`,
      eventId: row.eventId,
      playerId: String(row.playerId),
      playerName: c.table.header.players[c.table.player[i]!]![1],
      team: row.teamIsHome ? home : away,
      home,
      away,
      date,
      period: row.period,
      minutesRemaining: Math.floor(row.clock / 60),
      secondsRemaining: row.clock % 60,
      type: row.three ? '3PT' : '2PT',
      made: row.made,
      zone: row.zone,
      area: row.area,
      range: row.range,
      action: row.action,
      distanceFeet: row.distance,
      // At-rim attempts carry no measured spot, so no coordinates are given for them.
      x: located ? row.x : null,
      y: located ? row.y : null,
      position: located ? 'located' : row.position === POSITION.rim ? 'rim' : 'unknown',
      recovered: row.recovered,
    };
  }

  private baseline(season: string, scope: ShotScope): ShotLeagueBaseline | null {
    const key = `${season}|${scope}`;
    const hit = this.baselines.get(key);
    if (hit !== undefined) return hit;
    const entry = this.events.entry(season);
    const c = entry?.shotCoverage[scope];
    const built: ShotLeagueBaseline | null =
      entry && c?.attempts
        ? {
            source: `every recorded attempt in the ${label(season)} ${scopeLabel(scope)}`,
            retrievedAt: entry.sources
              .map((s) => s.retrievedAt)
              .sort()
              .at(-1)!,
            games: c.withShots,
            attempts: c.attempts,
            makes: c.makes,
            zones: SHOT_ZONES.map((zone, i) => {
              const [attempts, makes] = c.zones[i]!;
              return {
                zone,
                attempts,
                makes,
                share: attempts / c.attempts,
                fgPercentage: attempts ? makes / attempts : null,
              };
            }),
            verification: `Attempts, makes and threes equal every player’s box score in ${c.reconciled.toLocaleString('en-US')} of ${c.eligible.toLocaleString('en-US')} games.`,
          }
        : null;
    this.baselines.set(key, built);
    return built;
  }

  private group(s: Selection, q: Filters): ShotResponse['groups'][number] {
    const { cohort: c, rows } = s;
    const t = c.table;
    const all = empty();
    const zones = SHOT_ZONES.map(empty);
    const zoneAt = t.header.places.map((p) => (p[0] ? SHOT_ZONES.indexOf(p[0]) : -1));
    const bins = Array.from({ length: BINS }, empty);
    const cells = new Map<number, Tallied>();
    const teams = new Map<number, number>();
    const rim = { attempts: 0, makes: 0 };
    let missingCoordinates = 0,
      missingDistance = 0,
      feet = 0;
    for (const i of rows) {
      const flags = t.flags[i]!;
      const g = t.header.games[t.game[i]!]!;
      const teamId = flags & 4 ? g[2] : g[3];
      teams.set(teamId, (teams.get(teamId) ?? 0) + 1);
      count(all, flags);
      const z = zoneAt[t.place[i]!]!;
      if (z >= 0) count(zones[z]!, flags);
      const d = t.distance[i]!;
      if (d === NO_DISTANCE) missingDistance++;
      else {
        feet += d;
        count(bins[Math.min(BINS - 1, Math.floor(d / BIN_FEET))]!, flags);
      }
      const position = (flags >> 3) & 3;
      if (position === POSITION.unknown) missingCoordinates++;
      else if (position === POSITION.rim) {
        rim.attempts++;
        if (flags & 1) rim.makes++;
      } else {
        const cx = Math.floor(t.x[i]! / 50) + 100,
          cy = Math.floor(t.y[i]! / 50) + 100;
        const key = cx * 1000 + cy;
        let cell = cells.get(key);
        if (!cell) cells.set(key, (cell = empty()));
        count(cell, flags);
      }
    }
    const drawn = rows.length - missingCoordinates - rim.attempts;
    return {
      playerId: s.playerId === null ? null : String(s.playerId),
      label: this.groupLabel(s, q),
      season: c.season,
      scope: c.scope,
      teams: [...teams]
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => this.team(c, id))
        .slice(0, 30),
      ...rates(all, q.minAttempts),
      missingCoordinates,
      rim,
      missingDistance,
      baseline: this.baseline(c.season, c.scope),
      marks: drawn > SHOT_MARK_LIMIT ? null : this.marks(c, rows),
      zones: ShotZoneSchema.options.map((zone) => ({
        zone,
        ...rates(zones[SHOT_ZONES.indexOf(zone)]!, q.minAttempts),
      })),
      meanDistanceFeet:
        rows.length > missingDistance ? feet / (rows.length - missingDistance) : null,
      distances: bins.map((b, i) => ({
        fromFeet: i * BIN_FEET,
        toFeet: i === BINS - 1 ? null : i * BIN_FEET + BIN_FEET - 1,
        ...rates(b, q.minAttempts),
        threePointAttempts: b.threes,
      })),
      cells: [...cells].map(([key, cell]) => {
        const r = rates(cell, q.minAttempts);
        return {
          x: (Math.floor(key / 1000) - 100) * 5,
          y: ((key % 1000) - 100) * 5,
          attempts: r.attempts,
          makes: r.makes,
          fgPercentage: r.fgPercentage,
          pointsPerAttempt: r.pointsPerAttempt,
        };
      }),
    };
  }

  private groupLabel(s: Selection, q: Filters) {
    if (s.playerId !== null) return this.playerName(s.cohort, s.playerId);
    if (q.team) return this.team(s.cohort, Number(bare(q.team))).name;
    return q.game ? 'Both teams' : 'All players';
  }
  private playerName(c: Cohort, id: number) {
    const at = c.table.playerAt(id);
    return at === undefined ? `Player ${id}` : c.table.header.players[at]![1];
  }

  private marks(c: Cohort, rows: Uint32Array) {
    const t = c.table;
    const games: {
      id: string;
      date: string;
      home: string;
      away: string;
    }[] = [];
    const at = new Map<number, number>();
    const shots: [number, number, number, number, number, number, number, number][] =
      [];
    for (const i of rows) {
      const flags = t.flags[i]!;
      if (((flags >> 3) & 3) !== POSITION.located) continue;
      const g = t.game[i]!;
      let index = at.get(g);
      if (index === undefined) {
        const [id, date, home, away] = t.header.games[g]!;
        at.set(g, (index = games.length));
        games.push({
          id: `nba:${id}`,
          date,
          home: this.team(c, home).abbreviation,
          away: this.team(c, away).abbreviation,
        });
      }
      shots.push([
        index,
        t.event[i]!,
        t.x[i]!,
        t.y[i]!,
        flags & 1,
        flags & 2 ? 1 : 0,
        t.period[i]!,
        t.clock[i]!,
      ]);
    }
    return { games, shots };
  }

  /** Resolves a query into one selection per court. */
  private async selections(q: ShotQuery): Promise<Selection[]> {
    const c = await this.cohortFor(q);
    const inScope = this.directory(q.season, q.scope, c);
    if (q.team && !inScope.teams.some((t) => t.id === q.team))
      throw absent(
        `That team took no recorded shots in the ${label(q.season)} ${scopeLabel(q.scope)}.`,
      );
    if (q.opponent && !inScope.teams.some((t) => t.abbreviation === q.opponent))
      throw absent(
        `No team called ${q.opponent} played in the ${label(q.season)} ${scopeLabel(q.scope)}.`,
      );
    const known = (cohort: Cohort, id: string) => {
      if (
        !this.directory(cohort.season, cohort.scope, cohort).players.some(
          (p) => p.id === id,
        ) &&
        // During a live game a player may simply not have shot yet.
        !cohort.live
      )
        throw absent(
          `This player has no recorded field-goal attempt in the ${label(cohort.season)} ${scopeLabel(cohort.scope)}.`,
        );
      return Number(id);
    };
    const ids = q.players ?? [null];
    const out = ids.map((id) => {
      const playerId = id === null ? null : known(c, id);
      return { cohort: c, playerId, rows: this.select(c, playerId, q) };
    });
    if (q.vs) {
      const other = this.cohort(q.vs.season, q.vs.scope);
      const playerId = known(other, q.vs.player);
      out.push({ cohort: other, playerId, rows: this.select(other, playerId, q) });
    }
    return out;
  }

  /** One page of rows, courts in order and each game in playing order. */
  private *rows(selections: Selection[], from: number, to: number) {
    let base = 0;
    for (const s of selections) {
      const { rows, cohort: c } = s;
      const t = c.table;
      const lo = Math.max(0, from - base),
        hi = Math.min(rows.length, to - base);
      base += rows.length;
      if (lo >= hi) continue;
      // Rows are stored by game and event number; NBA.com sometimes numbers a late correction
      // after the final horn, so each game on the page is put back in clock order.
      let start = lo,
        end = hi;
      while (start > 0 && t.game[rows[start - 1]!] === t.game[rows[lo]!]) start--;
      while (end < rows.length && t.game[rows[end]!] === t.game[rows[hi - 1]!]) end++;
      const page = [...rows.subarray(start, end)].sort(
        (a, b) =>
          t.game[a]! - t.game[b]! ||
          t.period[a]! - t.period[b]! ||
          t.clock[b]! - t.clock[a]! ||
          t.event[a]! - t.event[b]!,
      );
      for (const i of page.slice(lo - start, hi - start)) yield this.attempt(c, i);
    }
  }

  private provenance(selections: Selection[]): ShotResponse['provenance'] {
    const c = selections[0]!.cohort;
    const source = sourceOf(this.events, c.season, c.scope, c.live);
    const study = c.season === STUDY_SEASON && c.scope === STUDY_SCOPE;
    const cov = c.coverage;
    const n = (v: number) => v.toLocaleString('en-US');
    const warnings: string[] = [];
    if (c.live)
      warnings.push(
        c.live.inProgress
          ? 'This game is being played. Shots are as of NBA.com’s last update.'
          : 'Read from NBA.com’s play-by-play. Shot zones follow the recorded spots until the game joins the archive.',
      );
    if (cov?.atRim)
      warnings.push(
        `NBA.com files ${n(cov.atRim)} layups, dunks and tips in this season at the basket without measuring a spot. They count in every total and show as one number at the rim.`,
      );
    if (cov?.unlocated)
      warnings.push(
        `${n(cov.unlocated)} attempts have no recorded spot. They count in totals and are never drawn.`,
      );
    if (cov?.recovered)
      warnings.push(
        `${n(cov.recovered)} attempts the shot chart missed or misfiled come from NBA.com’s play-by-play.`,
      );
    if (cov && cov.reconciled < cov.eligible)
      warnings.push(
        `${n(cov.eligible - cov.reconciled)} of ${n(cov.eligible)} games still differ from the box score by an attempt or more. Both records are kept.`,
      );
    warnings.push(
      'Field goals only: free throws have no location.',
      'Percentages are withheld below the minimum attempts you set.',
    );
    return {
      source: study ? 'kaggle-nba-stats' : 'nba-stats',
      servedAt: new Date().toISOString(),
      retrievedAt: source.retrievedAt,
      asOf: null,
      isLive: c.live?.inProgress ?? false,
      scope: c.scope,
      coverage: cov
        ? `${label(c.season)} ${scopeLabel(c.scope)}: ${n(cov.attempts)} field-goal attempts in ${n(cov.withShots)} of ${n(cov.eligible)} games, ${cov.from} to ${cov.to}.`
        : `One game, ${n(c.table.count)} field-goal attempts so far.`,
      warnings,
    };
  }

  async analyze(q: ShotQuery): Promise<ShotResponse> {
    const selections = await this.selections(q);
    const c = selections[0]!.cohort;
    const cov = c.coverage;
    const directory = this.directory(c.season, c.scope, c);
    const filteredAttempts = selections.reduce((a, s) => a + s.rows.length, 0);
    const games = new Set<string>();
    for (const s of selections)
      for (const i of s.rows)
        games.add(s.cohort.table.header.games[s.cohort.table.game[i]!]![0]);
    return ShotResponseSchema.parse({
      season: q.season,
      scope: q.scope,
      coverage: cov
        ? {
            eligibleGames: cov.eligible,
            gamesWithShots: cov.withShots,
            reconciledGames: cov.reconciled,
            located: cov.located,
            atRim: cov.atRim,
            unlocated: cov.unlocated,
            recovered: cov.recovered,
          }
        : this.liveCoverage(c),
      source: sourceOf(this.events, c.season, c.scope, c.live),
      provenance: this.provenance(selections),
      sourceAttempts: cov?.attempts ?? c.table.count,
      sourceGames: cov?.withShots ?? 1,
      sourcePlayers: directory.players.length,
      sourceTeams: directory.teams.length,
      sourceFrom: cov?.from ?? c.table.header.games[0]![1],
      sourceTo: cov?.to ?? c.table.header.games.at(-1)![1],
      inProgress: c.live?.inProgress ?? false,
      filteredAttempts,
      filteredGames: games.size,
      minAttempts: q.minAttempts,
      page: q.page,
      pageSize: q.pageSize,
      shots: [...this.rows(selections, (q.page - 1) * q.pageSize, q.page * q.pageSize)],
      groups: selections.map((s) => this.group(s, q)),
      region: q.region ?? null,
      coordinateSystem:
        'basket-origin; x left-to-right, y toward opposite end; 10 source units/foot; no home/away or period flips',
      coordinateEvidence:
        'Every measured spot gives back the source’s own distance: floor(hypot(x, y) / 10) feet. Left-corner threes have negative x and right-corner threes positive x in every season.',
    });
  }

  private liveCoverage(c: Cohort): ShotResponse['coverage'] {
    let atRim = 0,
      unlocated = 0;
    for (let i = 0; i < c.table.count; i++) {
      const p = c.table.position(i);
      if (p === POSITION.rim) atRim++;
      else if (p === POSITION.unknown) unlocated++;
    }
    return {
      eligibleGames: 1,
      gamesWithShots: 1,
      reconciledGames: 0,
      located: c.table.count - atRim - unlocated,
      atRim,
      unlocated,
      recovered: 0,
    };
  }

  /** Every attempt in the selection, for a spreadsheet; refuses rather than cutting it short. */
  async exportRows(q: ShotQuery) {
    const selections = await this.selections(q);
    const total = selections.reduce((a, s) => a + s.rows.length, 0);
    if (total > SHOT_EXPORT_LIMIT)
      throw new ShotRequestError(
        422,
        'SHOT_EXPORT_TOO_LARGE',
        `This selection holds ${total.toLocaleString('en-US')} attempts; one file holds up to ${SHOT_EXPORT_LIMIT.toLocaleString('en-US')}. Choose a team, player or month.`,
      );
    return {
      total,
      provenance: this.provenance(selections),
      source: sourceOf(
        this.events,
        selections[0]!.cohort.season,
        selections[0]!.cohort.scope,
        selections[0]!.cohort.live,
      ),
      rows: this.rows(selections, 0, total),
    };
  }

  /** Everyone who shot, by season and competition; games are listed once they are narrowed. */
  directory(
    season: string,
    scope: ShotScope,
    given?: Cohort,
    narrow: { player?: string; team?: string } = {},
  ): ShotDirectory {
    const live = given?.live;
    const key = [season, scope, narrow.player ?? '', narrow.team ?? ''].join('|');
    const hit = live ? undefined : this.directories.get(key);
    if (hit) return hit;
    const c = given ?? this.cohort(season, scope);
    const t = c.table;
    const inScope = t.header.games.map((g) => scopeOfGame(g[0]) === scope);
    const attempts = new Uint32Array(t.header.players.length);
    const teamsOf = t.header.players.map(() => new Map<number, number>());
    const actions = new Uint32Array(t.header.actions.length);
    const perGame = new Uint32Array(t.header.games.length);
    const teams = new Set<number>();
    const player = narrow.player ? t.playerAt(Number(narrow.player)) : undefined;
    const team = narrow.team ? Number(bare(narrow.team)) : undefined;
    for (let i = 0; i < t.count; i++) {
      const g = t.game[i]!;
      if (!inScope[g]) continue;
      const row = t.header.games[g]!;
      const teamId = t.flags[i]! & 4 ? row[2] : row[3];
      const p = t.player[i]!;
      attempts[p]!++;
      actions[t.action[i]!]!++;
      const own = teamsOf[p]!;
      own.set(teamId, (own.get(teamId) ?? 0) + 1);
      teams.add(teamId);
      if (narrow.player && p !== player) continue;
      if (team !== undefined && teamId !== team) continue;
      perGame[g]!++;
    }
    const listed = scope !== 'regular-season' || Boolean(narrow.player || narrow.team);
    const built = ShotDirectorySchema.parse({
      season,
      scope,
      seasons: this.available(),
      players: t.header.players
        .flatMap(([id, name], i) =>
          attempts[i]
            ? [
                {
                  id: String(id),
                  name,
                  attempts: attempts[i],
                  teams: [...teamsOf[i]!]
                    .sort((a, b) => b[1] - a[1])
                    .map(([teamId]) => this.team(c, teamId).abbreviation),
                },
              ]
            : [],
        )
        .sort((a, b) => a.name.localeCompare(b.name)),
      teams: [...teams]
        .map((id) => this.team(c, id))
        .sort((a, b) => a.name.localeCompare(b.name)),
      actions: t.header.actions
        .map((name, i) => ({ name, attempts: actions[i]! }))
        .filter((a) => a.attempts)
        .sort((a, b) => b.attempts - a.attempts),
      totalGames: inScope.filter(Boolean).length,
      gamesListed: listed,
      games: listed
        ? t.header.games.flatMap(([id, date, home, away], i) =>
            perGame[i]
              ? [
                  {
                    id: `nba:${id}`,
                    date,
                    home: this.team(c, home).abbreviation,
                    away: this.team(c, away).abbreviation,
                    attempts: perGame[i],
                  },
                ]
              : [],
          )
        : [],
      source: sourceOf(this.events, season, scope, live ?? null),
    });
    if (!live) {
      this.directories.set(key, built);
      while (this.directories.size > 12)
        this.directories.delete(this.directories.keys().next().value!);
    }
    return built;
  }

  /** One game's shooting table: every player's field goals beside their box-score line. */
  async shootingBox(gameId: string, minAttempts: number): Promise<ShotBoxResponse> {
    const id = bare(gameId);
    const scope = scopeOfGame(id)!;
    const yy = Number(id.slice(3, 5));
    const start = yy >= 46 ? 1900 + yy : 2000 + yy;
    const season = `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
    const c = await this.cohortFor({ season, scope, game: gameId });
    const t = c.table;
    const g = t.gameAt(id)!;
    const [, date, homeId, awayId] = t.header.games[g]!;
    const byPlayer = new Map<number, { teamId: number; tally: Tallied }>();
    const byTeam = new Map<number, Tallied>([
      [awayId, empty()],
      [homeId, empty()],
    ]);
    for (let i = 0; i < t.count; i++) {
      if (t.game[i] !== g) continue;
      const teamId = t.flags[i]! & 4 ? homeId : awayId;
      const playerId = t.header.players[t.player[i]!]![0];
      let own = byPlayer.get(playerId);
      if (!own) byPlayer.set(playerId, (own = { teamId, tally: empty() }));
      count(own.tally, t.flags[i]!);
      count(byTeam.get(teamId)!, t.flags[i]!);
    }
    // The archived box score adds free throws, points, minutes, rebounds and assists. A play-in
    // game has no archived line, so its free throws are counted from the plays instead.
    const box = new Map<number, { teamId: number; line: Line }>();
    const teamBox = new Map<number, Line>();
    if (scope !== 'play-in' && this.league.has(season)) {
      const s = this.league.seasonGames(season).scopes[scope];
      for (const l of s?.playerLines ?? [])
        if (l[0] === id) box.set(l[1], { teamId: l[2], line: l.slice(3) as Line });
      for (const l of s?.teamLines ?? [])
        if (l[0] === id) teamBox.set(l[1], l.slice(2) as Line);
    }
    const plays = box.size ? null : c.live ? null : this.events.plays(id);
    const throws = c.live?.freeThrows ?? (plays ? freeThrowsFromPlays(plays) : null);
    const counts = (
      tally: Tallied,
      line: Line | undefined,
      ft: [number, number] | null,
    ): ObservedShootingCounts => {
      const twoMakes = tally.makes - tally.threeMakes;
      const enough = tally.attempts > 0 && tally.attempts >= minAttempts;
      const fieldGoalPoints = 2 * twoMakes + 3 * tally.threeMakes;
      return {
        attempts: tally.attempts,
        makes: tally.makes,
        twoAttempts: tally.attempts - tally.threes,
        twoMakes,
        threeAttempts: tally.threes,
        threeMakes: tally.threeMakes,
        fgPercentage: enough ? tally.makes / tally.attempts : null,
        threePercentage:
          tally.threes > 0 && tally.threes >= minAttempts
            ? tally.threeMakes / tally.threes
            : null,
        efgPercentage: enough
          ? (tally.makes + 0.5 * tally.threeMakes) / tally.attempts
          : null,
        fieldGoalPoints,
        freeThrows: line ? value(line, 'ftm') : (ft?.[0] ?? null),
        freeThrowAttempts: line ? value(line, 'fta') : (ft?.[1] ?? null),
        totalPoints: line ? value(line, 'pts') : ft ? fieldGoalPoints + ft[0] : null,
        minutes: line ? value(line, 'min') : null,
        rebounds: line ? value(line, 'reb') : null,
        assists: line ? value(line, 'ast') : null,
      };
    };
    // Anyone with a box line played, whether or not they shot.
    for (const [playerId, b] of box)
      if (!byPlayer.has(playerId))
        byPlayer.set(playerId, { teamId: b.teamId, tally: empty() });
    const players = [...byPlayer].map(([playerId, p]) => {
      const line = box.get(playerId)?.line;
      const ft = throws ? (throws.get(String(playerId)) ?? [0, 0]) : null;
      return {
        ...counts(p.tally, line, ft as [number, number] | null),
        playerId: String(playerId),
        name:
          t.playerAt(playerId) !== undefined
            ? t.header.players[t.playerAt(playerId)!]![1]
            : (this.league.playerName(season, playerId) ?? `Player ${playerId}`),
        team: this.team(c, p.teamId),
      };
    });
    const teamThrows = (teamId: number): [number, number] | null =>
      throws
        ? players
            .filter((p) => p.team.id === `nba:${teamId}`)
            .reduce<
              [number, number]
            >((a, p) => [a[0] + (p.freeThrows ?? 0), a[1] + (p.freeThrowAttempts ?? 0)], [0,
                0])
        : null;
    const dispute = this.events
      .entry(season)
      ?.shotDisputes.find((d) => d.gameId === id);
    const named = dispute?.detail.replace(
      /(\d+): box (\d+)\/(\d+)\/(\d+)\/(\d+), shots (\d+)\/(\d+)\/(\d+)\/(\d+)/g,
      (_, pid: string, bm, ba, b3m, b3a, sm, sa, s3m, s3a) =>
        `${players.find((p) => p.playerId === pid)?.name ?? `Player ${pid}`}: box score ${bm}/${ba} (${b3m}/${b3a} threes), shots ${sm}/${sa} (${s3m}/${s3a} threes)`,
    );
    const source = sourceOf(this.events, season, scope, c.live);
    return ShotBoxResponseSchema.parse({
      gameId,
      date,
      home: this.team(c, homeId),
      away: this.team(c, awayId),
      minAttempts,
      observedAttempts: [...byTeam.values()].reduce((a, x) => a + x.attempts, 0),
      season,
      scope,
      reconciled: !c.live && !dispute,
      difference: named?.slice(0, 400) ?? null,
      players: players.sort(
        (a, b) =>
          (b.totalPoints ?? b.fieldGoalPoints) - (a.totalPoints ?? a.fieldGoalPoints) ||
          b.attempts - a.attempts ||
          a.name.localeCompare(b.name),
      ),
      teams: [awayId, homeId].map((teamId) => ({
        ...counts(byTeam.get(teamId)!, teamBox.get(teamId), teamThrows(teamId)),
        team: this.team(c, teamId),
      })),
      source,
      provenance: {
        ...this.provenance([{ cohort: c, playerId: null, rows: new Uint32Array() }]),
        coverage: `Field goals from the recorded shots${box.size ? '; free throws, points, minutes, rebounds and assists from the archived box score' : throws ? '; free throws counted from NBA.com’s play-by-play' : ''}.`,
        warnings: [
          c.live
            ? 'Read from NBA.com’s play-by-play; not yet checked against a final box score.'
            : dispute
              ? 'The shots and the box score disagree for this game. Both are shown.'
              : 'Every player’s attempts, makes and threes equal the box score.',
          `Percentages need at least ${minAttempts} attempt${minAttempts === 1 ? '' : 's'}.`,
        ],
      },
    });
  }
}
