// Turns a validated answer from a source into journal lines. Each function compares the answer
// with what is already held and writes only differences, so taking in the same answer twice does
// nothing, and an older answer cannot undo a newer fact.
import { omit } from './omit.js';
import { createHash } from 'node:crypto';
import {
  seasonOfGameId,
  type AvailLine,
  type CurrentStore,
  type GameLine,
  type HoldLine,
  type LineupLine,
  type MemberLine,
  type MoveLine,
  type RosterLine,
  type ScheduleLine,
  type TeamReportLine,
} from './current-store.js';
import {
  matchName,
  nameKey,
  type InjuryReport,
  type NamedPlayer,
} from './injury-report.js';
import {
  destinations,
  type FeedLineup,
  type FeedMove,
  type IndexedPlayer,
} from './nba-feeds.js';
import { isPostponed } from '../league/league-live.js';
import { addDays, easternDate } from './eastern-time.js';
import { isTeam, teamIdByCode } from './team-names.js';

const HOUR = 3600_000;
const iso = (ms: number) => new Date(ms).toISOString();

// ---- Schedule ---------------------------------------------------------------------------------
export interface FeedGame {
  id: string;
  date: string;
  tip: string | null;
  st: 'scheduled' | 'postponed' | 'canceled';
  home: number;
  away: number;
}
interface RawGame {
  gameId?: unknown;
  gameStatus?: unknown;
  gameStatusText?: unknown;
  gameDateEst?: unknown;
  gameDateTimeUTC?: unknown;
  postponedStatus?: unknown;
  homeTeam?: { teamId?: unknown };
  awayTeam?: { teamId?: unknown };
}

/** The league schedule's NBA games: identity, date, tip-off and state; never a score. */
export function readSchedule(value: unknown): { season: string; games: FeedGame[] } {
  const ls = (
    value as {
      leagueSchedule?: { seasonYear?: string; gameDates?: { games?: RawGame[] }[] };
    }
  ).leagueSchedule;
  if (!ls?.seasonYear || !/^\d{4}-\d{2}$/.test(ls.seasonYear) || !ls.gameDates)
    throw new Error('The schedule has no season.');
  const games = new Map<string, FeedGame>();
  for (const day of ls.gameDates)
    for (const g of day.games ?? []) {
      const id = String(g.gameId);
      const home = Number(g.homeTeam?.teamId);
      const away = Number(g.awayTeam?.teamId);
      const date = String(g.gameDateEst ?? '').slice(0, 10);
      if (
        !/^00[1-6]\d{7}$/.test(id) ||
        seasonOfGameId(id) !== ls.seasonYear ||
        !isTeam(home) ||
        !isTeam(away) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date)
      )
        continue;
      const text = String(g.gameStatusText ?? '');
      const tip = Date.parse(String(g.gameDateTimeUTC));
      games.set(id, {
        id,
        date,
        tip: Number.isFinite(tip) && !/TBD/i.test(text) ? iso(tip) : null,
        st: isPostponed(g.postponedStatus, text, g.gameStatus)
          ? 'postponed'
          : /cancel/i.test(text)
            ? 'canceled'
            : 'scheduled',
        home,
        away,
      });
    }
  if (games.size < 30) throw new Error('The schedule is nearly empty.');
  return { season: ls.seasonYear, games: [...games.values()] };
}

export function ingestSchedule(
  store: CurrentStore,
  value: unknown,
  now: number,
): number {
  const { season, games } = readSchedule(value);
  const held = store.state.season;
  if (held && season < held)
    throw new Error(`An older schedule (${season}) was served.`);
  const at = iso(now);
  if (season !== held) store.startSeason(season);
  const baseline = store.schedule.size === 0;
  if (!baseline) {
    const live = [...store.schedule.values()].filter(
      (g) => g.st !== 'withdrawn',
    ).length;
    if (games.length < live * 0.8) throw new Error('A partial schedule was served.');
  }
  const lines: ScheduleLine[] = [];
  const added: FeedGame[] = [];
  for (const g of games) {
    const old = store.schedule.get(g.id);
    if (!old) {
      if (!baseline) added.push(g);
      else lines.push({ at, late: true, ...g });
      continue;
    }
    if (
      old.date !== g.date ||
      old.tip !== g.tip ||
      old.st !== g.st ||
      old.home !== g.home ||
      old.away !== g.away
    )
      lines.push({ at, ...g });
  }
  // A game must be missing twice running before it counts as withdrawn.
  const present = new Set(games.map((g) => g.id));
  const absent = baseline
    ? []
    : [...store.schedule.values()].filter(
        (g) => !present.has(g.id) && g.st !== 'withdrawn',
      );
  const before = new Set((store.feed('schedule').note?.missing as string[]) ?? []);
  const gone = absent.filter((g) => before.has(g.id));
  const withdraw = (g: ScheduleLine) => {
    lines.push({ ...omit(g, 'late', 'was'), at, st: 'withdrawn' });
  };
  gone.forEach(withdraw);
  // The same two teams, one game lost and one new: the new one is the old one's new date.
  const taken = new Set(store.replaced.keys());
  const candidates = [
    ...absent,
    ...[...store.schedule.values()].filter((g) => {
      const next = lines.find((l) => l.id === g.id) ?? g;
      return next.st === 'postponed' && present.has(g.id);
    }),
  ];
  for (const g of added) {
    const was = candidates.find(
      (c) =>
        !taken.has(c.id) &&
        c.home === g.home &&
        c.away === g.away &&
        c.id.slice(0, 5) === g.id.slice(0, 5),
    );
    if (was) {
      taken.add(was.id);
      if (absent.includes(was) && !gone.includes(was)) withdraw(was);
    }
    lines.push({ at, ...g, ...(was ? { was: was.id } : {}) });
  }
  store.appendSchedule(lines);
  store.setFeed('schedule', {
    note: { missing: absent.filter((g) => !gone.includes(g)).map((g) => g.id) },
  });
  return lines.length;
}

// ---- Confirmed moves --------------------------------------------------------------------------
/** A move this recent may be ahead of the roster feed; an older one must already be in it. */
const ROSTER_LAG_DAYS = 3;
const HOLD_DAYS = 14;
const HOLD_LIMIT = 72 * HOUR;

const newestMove = (store: CurrentStore, playerId: number) => {
  let best: MoveLine | null = null;
  // Two moves on one day: the later one starts where the earlier one ended.
  const follows = (b: MoveLine, a: MoveLine) =>
    destinations(b).get(playerId)!.from === destinations(a).get(playerId)!.to;
  for (const m of store.moves.values())
    if (
      m.players.some((p) => p.id === playerId) &&
      (!best ||
        m.date > best.date ||
        (m.date === best.date && (follows(m, best) || !follows(best, m))))
    )
      best = m;
  return best;
};

export function ingestMoves(
  store: CurrentStore,
  moves: readonly FeedMove[],
  now: number,
): MoveLine[] {
  const at = iso(now);
  const first = store.feed('transactions').checkedAt === null;
  const fresh: MoveLine[] = [];
  const lines: RosterLine[] = [];
  const kept = new Map(store.members);
  for (const m of moves.map((x) => omit(x, 'order'))) {
    const old = store.moves.get(m.id);
    // The league adds rows to a trade as it is completed; the fuller record replaces the first.
    if (
      old &&
      m.lines.every((l) => old.lines.includes(l)) &&
      m.players.length <= old.players.length
    )
      continue;
    const line: MoveLine = { t: 'move', at, ...m, ...(first ? { late: true } : {}) };
    fresh.push(line);
    lines.push(line);
    // Before the first full roster there is nothing to move a player from.
    if (!store.members.size) continue;
    if (m.date < addDays(easternDate(now), -ROSTER_LAG_DAYS)) continue;
    for (const [id, p] of destinations(m)) {
      const cur = kept.get(id);
      if (cur?.date && cur.date > m.date) continue;
      if (m.type === 'waiver' && cur?.team !== p.from) continue;
      // Two moves on one day: the later one starts where the earlier one ended.
      if (cur?.date === m.date && cur.move !== m.id && p.from && cur.team !== p.from)
        continue;
      if (cur && cur.team === p.to && cur.move === m.id) continue;
      const same = cur?.team === p.to;
      const next: MemberLine = {
        t: 'member',
        at,
        id,
        name: cur?.name ?? p.name,
        team: p.to,
        // A number belongs to the old team until the new one is published.
        jersey: same ? (cur?.jersey ?? null) : null,
        pos: cur?.pos ?? null,
        two: p.two ?? (same ? (cur?.two ?? false) : false),
        src: 'nba-transactions',
        move: m.id,
        date: m.date,
      };
      kept.set(id, next);
      lines.push(next);
    }
  }
  store.appendRoster(lines);
  return fresh;
}

// ---- Rosters ----------------------------------------------------------------------------------
const printOf = (players: readonly IndexedPlayer[]) =>
  createHash('sha256')
    .update(
      players
        .map((p) => `${p.id}:${p.team ?? 0}`)
        .sort()
        .join(),
    )
    .digest('hex')
    .slice(0, 12);

export interface RosterResult {
  changed: number;
  held: number;
}

/**
 * Takes in the whole league's membership. A difference that no confirmed move explains is
 * accepted as membership only (no trade or signing is made up). One that contradicts a recent
 * confirmed move, or that comes from a list already superseded, is held back until it lasts.
 */
export function ingestPlayers(
  store: CurrentStore,
  players: readonly IndexedPlayer[],
  now: number,
): RosterResult {
  const at = iso(now);
  const today = easternDate(now);
  const feed = store.feed('rosters');
  const prints = (feed.note?.prints as string[] | undefined) ?? [];
  const print = printOf(players);
  const superseded =
    prints.length > 0 && prints.at(-1) !== print && prints.includes(print);
  const baseline = store.members.size === 0;
  const byId = new Map(players.map((p) => [p.id, p]));

  const different = [...store.members.values()].filter(
    (m) => (byId.get(m.id)?.team ?? null) !== m.team,
  ).length;
  const lastCheck = feed.checkedAt ? Date.parse(feed.checkedAt) : 0;
  if (
    !baseline &&
    different > store.members.size * 0.4 &&
    now - lastCheck < 20 * 24 * HOUR
  )
    throw new Error('Too many players changed teams at once.');

  const lines: RosterLine[] = [];
  let held = 0;
  const hold = (id: number, seen: number | null) => {
    held++;
    const old = store.holds.get(id);
    if (old?.seen === seen) return now - Date.parse(old.at);
    lines.push({ t: 'hold', at, id, seen, on: true } satisfies HoldLine);
    return 0;
  };
  const settle = (id: number) => {
    if (store.holds.has(id)) lines.push({ t: 'hold', at, id, seen: null, on: false });
  };
  const line = (p: IndexedPlayer, move: MoveLine | null): MemberLine => ({
    t: 'member',
    at,
    ...(baseline ? { late: true as const } : {}),
    id: p.id,
    name: p.name,
    team: p.team,
    jersey: p.jersey,
    pos: p.position,
    two: p.twoWay,
    src: 'nba-player-index',
    ...(move ? { move: move.id, date: move.date } : {}),
  });
  const recent = (date: string | undefined, days: number) =>
    Boolean(date && date >= addDays(today, -days));

  for (const p of players) {
    const old = store.members.get(p.id);
    const move = newestMove(store, p.id);
    const goes = move ? destinations(move).get(p.id)! : null;
    if (!old) {
      // At first sight a move of the last few days may not be in the list yet.
      if (
        goes &&
        goes.to !== p.team &&
        goes.from === p.team &&
        recent(move!.date, ROSTER_LAG_DAYS)
      )
        lines.push({
          ...line(p, move),
          team: goes.to,
          jersey: null,
          two: goes.two ?? false,
          src: 'nba-transactions',
        });
      else lines.push(line(p, goes && goes.to === p.team ? move : null));
      continue;
    }
    if (p.team === old.team) {
      settle(p.id);
      const explained = goes?.to === p.team && move && old.move !== move.id;
      const fromMove = old.src === 'nba-transactions';
      // A new contract type can reach the list after the announcement.
      const lagging =
        fromMove && p.twoWay !== old.two && recent(old.date, ROSTER_LAG_DAYS);
      if (
        explained ||
        (p.jersey && p.jersey !== old.jersey) ||
        (p.position && p.position !== old.pos) ||
        p.name !== old.name ||
        (!lagging && (fromMove || p.twoWay !== old.two))
      )
        lines.push({
          ...line(p, explained ? move : null),
          jersey: p.jersey ?? old.jersey,
          pos: p.position ?? old.pos,
          ...(lagging ? { two: old.two, src: old.src } : {}),
          ...(!explained && old.move ? { move: old.move, date: old.date! } : {}),
        });
      continue;
    }
    if (goes && goes.to === p.team && move!.date >= (old.date ?? '')) {
      settle(p.id);
      lines.push(line(p, move));
      continue;
    }
    // The list has shown this membership before, so a change from it is a change.
    const agreed = old.src === 'nba-player-index';
    const undoesMove =
      (!agreed && recent(old.date, HOLD_DAYS)) ||
      (p.team !== null && goes?.from === p.team);
    // Undoing a confirmed move takes another confirmed move, or the teams' own rosters.
    const needed = undoesMove
      ? Infinity
      : superseded
        ? HOLD_LIMIT
        : p.team === null
          ? 0.5 * HOUR
          : 0;
    if (needed && hold(p.id, p.team) < needed) continue;
    settle(p.id);
    lines.push(line(p, null));
  }
  // Someone missing from the list may be a gap in the answer: wait for a second one.
  for (const old of store.members.values()) {
    if (byId.has(old.id) || old.team === null) continue;
    const unseen = old.src === 'nba-transactions' && recent(old.date, HOLD_DAYS);
    const lasted = hold(old.id, null);
    if (lasted < (unseen ? Infinity : superseded ? HOLD_LIMIT : 0.5 * HOUR)) continue;
    settle(old.id);
    lines.push({
      ...omit(old, 'move', 'date', 'late'),
      at,
      team: null,
      jersey: null,
      two: false,
      src: 'nba-player-index',
    });
  }
  store.appendRoster(lines);
  store.writeProfiles(
    players.map((p) => omit(p, 'team', 'jersey', 'position', 'twoWay')),
  );
  store.setFeed('rosters', {
    note: {
      ...feed.note,
      // A list only becomes the newest one if nothing in it had to be held back.
      prints:
        superseded || held
          ? prints
          : [...prints.filter((x) => x !== print), print].slice(-12),
    },
  });
  return { changed: lines.filter((l) => l.t === 'member').length, held };
}

/**
 * A single team's own roster settles a held disagreement: a player it lists belongs to it, and
 * one it does not list has left, provided the league-wide list says the same. A listed player
 * kept elsewhere opens a disagreement for the league-wide list to answer.
 */
export function ingestTeamRoster(
  store: CurrentStore,
  teamId: number,
  roster: ReadonlySet<number>,
  now: number,
): { changed: number; disputed: number } {
  const at = iso(now);
  const lines: RosterLine[] = [];
  for (const h of store.holds.values()) {
    const m = store.members.get(h.id);
    if (!m) continue;
    const joined = h.seen === teamId && roster.has(h.id);
    const left = h.seen === null && m.team === teamId && !roster.has(h.id);
    const kept = m.team === teamId && roster.has(h.id);
    // The old team's list may lag exactly as the league's does, so it cannot undo a recent move.
    const recentMove = m.date && m.date >= addDays(easternDate(now), -ROSTER_LAG_DAYS);
    if (kept) lines.push({ t: 'hold', at, id: h.id, seen: null, on: false });
    else if ((joined || left) && !recentMove) {
      const rest = omit(m, 'move', 'date', 'late');
      lines.push({ t: 'hold', at, id: h.id, seen: null, on: false });
      lines.push({ ...rest, at, team: h.seen, jersey: null, src: 'nba-player-index' });
    }
  }
  let disputed = 0;
  for (const id of roster) {
    const m = store.members.get(id);
    if (!m || m.team === teamId || store.holds.has(id)) continue;
    if (m.date && m.date >= addDays(easternDate(now), -HOLD_DAYS)) continue;
    lines.push({ t: 'hold', at, id, seen: teamId, on: true });
    disputed++;
  }
  store.appendRoster(lines);
  return { changed: lines.filter((l) => l.t === 'member').length, disputed };
}

// ---- Injury reports ---------------------------------------------------------------------------
export interface SideState {
  report: TeamReportLine | null;
  players: Map<number, AvailLine>;
  lineup: LineupLine | null;
}

/** A team's state for one game on its current date, from lines `allowed` lets through. */
export function sideState(
  lines: readonly GameLine[],
  teamId: number,
  day: string,
  allowed: (line: GameLine) => boolean = () => true,
): SideState {
  const out: SideState = { report: null, players: new Map(), lineup: null };
  for (const l of lines) {
    // A rescheduled game starts again: what was said about its old date does not carry over.
    if (l.team !== teamId || l.day !== day || !allowed(l)) continue;
    if (l.t === 'report') {
      if (!out.report || l.pub >= out.report.pub) out.report = l;
    } else if (l.t === 'avail') {
      const old = out.players.get(l.id);
      if (!old || l.pub >= old.pub) out.players.set(l.id, l);
    } else out.lineup = l;
  }
  return out;
}

export interface ReportResult {
  changed: number;
  rows: number;
  unmatched: string[];
  /** Matchups on the report that are not on the schedule. */
  unknownGames: string[];
}

export function ingestReport(
  store: CurrentStore,
  report: InjuryReport,
  file: { revision: string; sha: string },
  now: number,
  late = false,
): ReportResult {
  const at = iso(now);
  const pub = report.publishedAt;
  const everyone: NamedPlayer[] = [...store.members.values()];
  const result: ReportResult = { changed: 0, rows: 0, unmatched: [], unknownGames: [] };
  const batches = new Map<string, GameLine[]>();
  const known = [...store.schedule.values()];
  for (const t of report.teams) {
    const [away, home] = t.matchup.split('@').map((c) => teamIdByCode(c));
    const game = known.find(
      (g) =>
        g.date === t.date && g.home === home && g.away === away && g.st === 'scheduled',
    );
    if (!game || (t.teamId !== home && t.teamId !== away)) {
      result.unknownGames.push(`${t.date} ${t.matchup}`);
      continue;
    }
    const lines = batches.get(game.id) ?? [];
    batches.set(game.id, lines);
    const held = sideState([...store.gameLines(game.id), ...lines], t.teamId, t.date);
    if (held.report && held.report.pub > pub) continue;
    const seen = { at, ...(late ? { late: true as const } : {}) };
    const base = { ...seen, pub, rev: file.revision, day: t.date, team: t.teamId };

    const unmatched: string[] = [];
    const listed = new Map<number, AvailLine>();
    const group = everyone.filter((p) => store.members.get(p.id)!.team === t.teamId);
    for (const row of t.rows) {
      result.rows++;
      const player =
        matchName(row.name, group) ??
        // A player who has just moved may still be printed under the old team, or already under
        // the new one: accepted only when the full name belongs to one player in the league.
        onlyNamesake(row.name, everyone);
      if (!player) {
        unmatched.push(row.name);
        continue;
      }
      listed.set(player.id, {
        t: 'avail',
        ...base,
        id: player.id,
        name: player.name,
        st: row.status,
        why: row.reason,
      });
    }
    result.unmatched.push(...unmatched);
    const st = t.submitted ? 'submitted' : 'pending';
    if (held.report?.st !== st || held.report.unmatched !== unmatched.length)
      lines.push({ t: 'report', ...base, st, unmatched: unmatched.length });
    for (const l of listed.values()) {
      const old = held.players.get(l.id);
      if (old?.st !== l.st || old.why !== l.why) lines.push(l);
    }
    if (t.submitted)
      for (const old of held.players.values())
        // With a name unread, someone absent from the list may be that very name.
        if (!listed.has(old.id) && old.st !== 'unlisted' && !unmatched.length)
          lines.push({
            t: 'avail',
            ...base,
            id: old.id,
            name: old.name,
            st: 'unlisted',
            why: null,
          });
  }
  for (const [id, lines] of batches) {
    store.appendGame(id, lines);
    result.changed += lines.length;
  }
  store.appendReport({
    at,
    rev: file.revision,
    pub,
    sha: file.sha,
    rows: result.rows,
    unmatched: result.unmatched.length,
    ...(late ? { late: true } : {}),
  });
  return result;
}

function onlyNamesake(printed: string, everyone: readonly NamedPlayer[]) {
  const key = nameKey(printed);
  const same = everyone.filter((p) => nameKey(p.name) === key);
  return same.length === 1 ? same[0]! : null;
}

// ---- Starting groups --------------------------------------------------------------------------
/** Teams hand in their starters about half an hour before tip-off. */
const CONFIRM_WINDOW = 3 * HOUR;

export function ingestLineups(
  store: CurrentStore,
  lineups: readonly FeedLineup[],
  fileDate: string,
  now: number,
): number {
  let changed = 0;
  for (const l of lineups) {
    const game = store.schedule.get(l.gameId);
    // Another day's file, or another game's teams, says nothing about this game.
    if (
      !game ||
      game.date !== fileDate ||
      game.st !== 'scheduled' ||
      (game.home !== l.teamId && game.away !== l.teamId)
    )
      continue;
    const tip = game.tip ? Date.parse(game.tip) : Number.NaN;
    const stamp = l.stampedAt ? Date.parse(l.stampedAt) : Number.NaN;
    const confirmed = l.state === 'confirmed' && stamp >= tip - CONFIRM_WINDOW;
    const held = sideState(store.gameLines(game.id), l.teamId, game.date).lineup;
    // Once the league has confirmed a group, a projection cannot replace it.
    if (held?.st === 'confirmed' && !confirmed) continue;
    const ids = (list: readonly { id: number }[]) =>
      list
        .map((p) => p.id)
        .sort((a, b) => a - b)
        .join();
    const st = confirmed ? 'confirmed' : 'projected';
    const off = confirmed ? l.off : [];
    if (held?.st === st && ids(held.five) === ids(l.five) && ids(held.off) === ids(off))
      continue;
    store.appendGame(game.id, [
      {
        t: 'lineup',
        at: iso(now),
        pub: l.stampedAt,
        day: game.date,
        team: l.teamId,
        st,
        five: l.five,
        off,
        // First seen well after tip-off: a record of who started, not news.
        ...(Number.isFinite(tip) && now > tip + HOUR ? { late: true as const } : {}),
      },
    ]);
    changed++;
  }
  return changed;
}
