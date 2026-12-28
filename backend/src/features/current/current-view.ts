// The current picture for one game, team or player, read from the journals. Nothing is fetched
// here, so a page never waits for a source and a failed source never empties a page.
import { omit } from './omit.js';
import {
  CurrentGameResponseSchema,
  CurrentOverviewResponseSchema,
  CurrentPlayerResponseSchema,
  CurrentTeamResponseSchema,
  type CurrentChange,
  type CurrentFeed,
  type CurrentGameResponse,
  type CurrentNextGame,
  type CurrentOverviewResponse,
  type CurrentPlayerRef,
  type CurrentPlayerResponse,
  type CurrentTeamResponse,
  type CurrentTeamSide,
  type ListedPlayer,
  type RosterMove,
} from '@nba-performance-explorer/contracts';
import {
  isDoubt,
  type AvailLine,
  type CurrentStore,
  type FeedId,
  type GameLine,
  type LineupLine,
  type MoveLine,
  type ScheduleLine,
} from './current-store.js';
import { sideState, type SideState } from './ingest.js';
import { isAssignment } from './injury-report.js';
import { destinations } from './nba-feeds.js';
import { currentTeamRef } from './team-names.js';

const MINUTE = 60_000;
/** A report stamped a few minutes after the scheduled start still describes the game to come. */
const TIP_GRACE = 10 * MINUTE;
const LABEL: Record<string, string> = {
  out: 'Out',
  doubtful: 'Doubtful',
  questionable: 'Questionable',
  probable: 'Probable',
  available: 'Available',
  unlisted: 'Off the report',
};
const SEVERITY = ['out', 'doubtful', 'questionable', 'probable', 'available'];

export interface ViewOptions {
  /** Whether this server keeps the journals up to date itself. */
  collecting: boolean;
  now?: () => number;
}

export class CurrentView {
  constructor(
    private readonly store: CurrentStore,
    private readonly options: ViewOptions,
  ) {}

  private now() {
    return this.options.now?.() ?? Date.now();
  }

  private player(id: number, name: string): CurrentPlayerRef {
    const m = this.store.members.get(id);
    return {
      playerId: String(id),
      name: m?.name ?? name,
      jersey: m?.jersey ?? null,
      position: m?.pos ?? null,
    };
  }
  /** How much a change to this player is likely to matter, from season scoring. */
  private weight(id: number) {
    return this.store.profiles.get(id)?.points ?? 0;
  }

  private feed(id: FeedId, maxAgeMs: number): CurrentFeed {
    const f = this.store.feed(id);
    const age = f.checkedAt ? this.now() - Date.parse(f.checkedAt) : Infinity;
    return {
      state: !f.checkedAt
        ? this.options.collecting
          ? 'unavailable'
          : 'off'
        : age > maxAgeMs
          ? 'stale'
          : 'current',
      publishedAt: f.publishedAt,
      checkedAt: f.checkedAt,
    };
  }

  private counts(line: GameLine, tip: number) {
    return !line.pub || !Number.isFinite(tip) || Date.parse(line.pub) <= tip + TIP_GRACE
      ? true
      : // A starting group is stamped again as the game goes on; its first record still counts.
        line.t === 'lineup';
  }

  /** The confirmed starters of the team's latest earlier game, if that was kept. */
  private lastFive(teamId: number, before: ScheduleLine) {
    const earlier = [...this.store.schedule.values()]
      .filter(
        (g) =>
          (g.home === teamId || g.away === teamId) &&
          g.st === 'scheduled' &&
          g.id !== before.id &&
          startOf(g) < startOf(before),
      )
      .sort((a, b) => startOf(b) - startOf(a))
      .slice(0, 4);
    for (const game of earlier) {
      const { lineup } = sideState(this.store.gameLines(game.id), teamId, game.date);
      if (lineup?.st === 'confirmed') return { game, five: lineup.five };
    }
    return null;
  }

  private side(
    game: ScheduleLine,
    teamId: number,
    lines: readonly GameLine[],
    tip: number,
  ): CurrentTeamSide & { state: SideState } {
    const state = sideState(lines, teamId, game.date, (l) => this.counts(l, tip));
    // Someone traded away before the game is no longer this team's concern; once it has begun,
    // the record stays as it was.
    const open = !(this.now() >= tip);
    const gone = (id: number) => {
      const m = this.store.members.get(id);
      return open && Boolean(m?.move) && m!.team !== teamId;
    };
    const listed: ListedPlayer[] = [];
    for (const l of state.players.values()) {
      if (l.st === 'unlisted' || gone(l.id)) continue;
      // When this designation began, and what it replaced.
      const own = lines.filter(
        (x): x is AvailLine =>
          x.t === 'avail' && x.id === l.id && x.team === teamId && x.day === game.date,
      );
      let start = own.indexOf(l);
      while (start > 0 && own[start - 1]!.st === l.st) start--;
      const began = own[Math.max(0, start)]!;
      listed.push({
        player: this.player(l.id, l.name),
        status: l.st,
        reason: l.why,
        assignment: isAssignment(l.why),
        previous: own[start - 1]?.st ?? null,
        sincePublishedAt: began.pub,
        observedAt: began.at,
      });
    }
    listed.sort(
      (a, b) =>
        Number(a.assignment) - Number(b.assignment) ||
        SEVERITY.indexOf(a.status) - SEVERITY.indexOf(b.status) ||
        this.weight(Number(b.player.playerId)) -
          this.weight(Number(a.player.playerId)) ||
        a.player.name.localeCompare(b.player.name),
    );
    const lineup =
      state.lineup?.st === 'projected' && state.lineup.five.some((p) => gone(p.id))
        ? null
        : state.lineup;
    const order = ['PG', 'SG', 'SF', 'PF', 'C'];
    const checked = this.store.feed('injuries').checkedAt;
    const starter = (p: LineupLine['five'][number], doubted: boolean) => {
      const st = state.players.get(p.id)?.st;
      return {
        player: this.player(p.id, p.name),
        spot: p.spot,
        doubt: doubted && st && isDoubt(st) ? st : null,
      };
    };
    const bySpot = (five: LineupLine['five']) =>
      [...five].sort((a, b) => order.indexOf(a.spot) - order.indexOf(b.spot));
    const last = lineup ? null : this.lastFive(teamId, game);
    return {
      team: currentTeamRef(teamId),
      home: game.home === teamId,
      report: state.report?.st ?? (checked ? 'not-due' : 'unavailable'),
      reportPublishedAt: state.report
        ? // The team's latest entry on a report, or the moment it first submitted.
          [...state.players.values()].reduce(
            (last, l) => (l.pub > last ? l.pub : last),
            state.report.pub,
          )
        : null,
      listed,
      starters: {
        state: lineup?.st ?? 'pending',
        observedAt: lineup?.at ?? null,
        players: bySpot(lineup?.five ?? []).map((p) =>
          starter(p, lineup!.st === 'projected'),
        ),
      },
      lastStarted: last && {
        gameId: `nba:${last.game.id}`,
        date: last.game.date,
        players: bySpot(last.five)
          .filter((p) => !gone(p.id))
          .map((p) => starter(p, true)),
      },
      inactive: (lineup?.off ?? [])
        .map((p) => this.player(p.id, p.name))
        .sort((a, b) => a.name.localeCompare(b.name)),
      unmatched: state.report?.unmatched ?? 0,
      state,
    };
  }

  /** Every change worth a line in the timeline, newest first. */
  private changes(game: ScheduleLine, lines: readonly GameLine[], tip: number) {
    const out: CurrentChange[] = [];
    const gameId = `nba:${game.id}`;
    const last = new Map<string, GameLine>();
    for (const [i, l] of lines.entries()) {
      if (l.day !== game.date || l.t === 'report') continue;
      const common = {
        gameId,
        team: currentTeamRef(l.team),
        publishedAt: l.pub,
        observedAt: l.at,
        late: Boolean(l.late),
        afterTip: Boolean(
          l.t === 'avail' &&
          Number.isFinite(tip) &&
          Date.parse(l.pub) > tip + TIP_GRACE,
        ),
      };
      if (l.t === 'avail') {
        const key = `a${l.team}:${l.id}`;
        const old = last.get(key) as AvailLine | undefined;
        last.set(key, l);
        if (old?.st === l.st) continue;
        out.push({
          ...common,
          id: `${game.id}:${i}`,
          kind: 'availability',
          player: this.player(l.id, l.name),
          from: old ? LABEL[old.st]! : null,
          to: LABEL[l.st]!,
          reason: l.why,
          source: 'injury-report',
          revision: l.rev,
        });
        continue;
      }
      const key = `l${l.team}`;
      const old = last.get(key) as typeof l | undefined;
      last.set(key, l);
      const lineup = {
        ...common,
        // The feed stamps the entry's last edit, not when the group was first published.
        publishedAt: null,
        kind: 'starters' as const,
        reason: null,
        source: 'lineups' as const,
        revision: null,
      };
      const joined = old
        ? l.five.filter((p) => !old.five.some((x) => x.id === p.id))
        : [];
      const left = old
        ? old.five.filter((p) => !l.five.some((x) => x.id === p.id))
        : [];
      const word = l.st === 'confirmed' ? 'Confirmed' : 'Projected';
      if (joined.length)
        for (const [n, p] of joined.entries())
          out.push({
            ...lineup,
            id: `${game.id}:${i}:${n}`,
            player: this.player(p.id, p.name),
            from: left[n]?.name ? `Replaces ${left[n].name}`.slice(0, 60) : null,
            to: `${word} starter`,
          });
      if (!old || old.st !== l.st)
        out.push({
          ...lineup,
          id: `${game.id}:${i}`,
          player: null,
          from: old ? 'Projected' : null,
          to: `Starters ${word.toLowerCase()}`,
        });
    }
    const history = this.store.scheduleHistory(game.id);
    for (const [i, l] of history.entries()) {
      const old = history[i - 1];
      if (!old && !l.was) continue;
      const moved = old && (old.date !== l.date || old.tip !== l.tip);
      if (old && old.st === l.st && !moved) continue;
      const when = (x: ScheduleLine) => x.tip ?? x.date;
      out.push({
        id: `${game.id}:s${i}`,
        kind: 'schedule',
        gameId,
        team: null,
        player: null,
        from: old ? when(old) : null,
        to:
          l.st === 'scheduled'
            ? when(l)
            : l.st === 'postponed'
              ? 'Postponed'
              : 'Canceled',
        reason: null,
        publishedAt: null,
        observedAt: l.at,
        late: Boolean(l.late),
        afterTip: false,
        source: 'schedule',
        revision: null,
      });
    }
    const time = (c: CurrentChange) => c.publishedAt ?? c.observedAt;
    return out.sort((a, b) => time(b).localeCompare(time(a))).slice(0, 80);
  }

  /** How much a fan would want to hear about a change; 0 for routine entries. */
  private score(c: CurrentChange) {
    if (c.kind === 'schedule') return 1000;
    if (c.afterTip || isAssignment(c.reason)) return 0;
    const step: Record<string, number> = {
      Out: 3,
      Doubtful: 2.4,
      Questionable: 1.6,
      Available: c.from ? 2.6 : 0.2,
      Probable: c.from ? 1.5 : 0.8,
      'Off the report': 1.5,
    };
    if (c.kind === 'starters') return c.player ? 40 : 12;
    // Being ruled out after a doubt is news; a long absence on the first list is less so.
    const news = c.to === 'Out' && !c.from ? 0.6 : 1;
    return (step[c.to] ?? 1) * news * (this.weight(Number(c.player?.playerId)) + 2);
  }

  private headline(changes: readonly CurrentChange[], closed: boolean) {
    // Someone traded away since no longer matters to a game still to come.
    const gone = (c: CurrentChange) =>
      !closed &&
      c.player !== null &&
      c.team !== null &&
      this.store.members.get(Number(c.player.playerId))?.team !==
        Number(c.team.id.slice(4));
    // Starters fetched after the game are a record, not news.
    const worth = changes.filter(
      (c) => this.score(c) >= 12 && !(c.late && c.kind === 'starters') && !gone(c),
    );
    if (!worth.length) return null;
    const time = (c: CurrentChange) => c.publishedAt ?? c.observedAt;
    const newest = Date.parse(time(worth[0]!));
    // Among changes that arrived together, the one that matters most.
    return worth
      .filter((c) => newest - Date.parse(time(c)) < 45 * MINUTE)
      .sort((a, b) => this.score(b) - this.score(a))[0]!;
  }

  /** The game a link means now: an ID the league replaced leads to its successor. */
  resolve(gameId: string) {
    let id = gameId;
    for (let i = 0; i < 5 && this.store.replaced.has(id); i++)
      id = this.store.replaced.get(id)!;
    return id;
  }

  game(gameIdText: string): CurrentGameResponse {
    this.store.sync();
    const id = this.resolve(gameIdText.slice(4));
    const game =
      this.store.schedule.get(id) ?? this.store.scheduleHistory(id).at(-1) ?? null;
    const lines = game ? this.store.gameLines(id) : [];
    const tip = game?.tip ? Date.parse(game.tip) : Number.NaN;
    const closed = Number.isFinite(tip) && this.now() >= tip;
    const upcoming = game?.st === 'scheduled' && !closed;
    const recorded = Boolean(game && (upcoming || lines.length));
    const changes = recorded ? this.changes(game!, lines, tip) : [];
    return CurrentGameResponseSchema.parse({
      gameId: `nba:${id}`,
      recorded,
      replay: this.store.state.replay,
      date: game?.date ?? null,
      startTimeUtc: game?.tip ?? null,
      closed,
      teams: recorded
        ? [game!.away, game!.home].map((t) =>
            omit(this.side(game!, t, lines, tip), 'state'),
          )
        : [],
      changes,
      headline: this.headline(changes, closed)?.id ?? null,
      feeds: {
        report: this.feed('injuries', 50 * MINUTE),
        starters: this.feed('lineups', 90 * MINUTE),
      },
      servedAt: new Date(this.now()).toISOString(),
    });
  }

  private nextGame(teamId: number): ScheduleLine | null {
    const from = this.now() - 3 * 3600_000;
    let best: ScheduleLine | null = null;
    for (const g of this.store.schedule.values()) {
      if (g.st !== 'scheduled' || (g.home !== teamId && g.away !== teamId)) continue;
      if (startOf(g) < from) continue;
      if (!best || startOf(g) < startOf(best)) best = g;
    }
    return best;
  }
  private nextRef(g: ScheduleLine): CurrentNextGame {
    return {
      gameId: `nba:${g.id}`,
      date: g.date,
      startTimeUtc: g.tip,
      home: currentTeamRef(g.home),
      away: currentTeamRef(g.away),
    };
  }
  private statusIn(g: ScheduleLine | null, side: SideState | null, playerId: number) {
    const l = side?.players.get(playerId);
    return g && l && l.st !== 'unlisted'
      ? { gameId: `nba:${g.id}`, status: l.st, reason: l.why, publishedAt: l.pub }
      : null;
  }

  private move(m: MoveLine): RosterMove {
    return {
      id: m.id,
      date: m.date,
      type: m.type,
      teams: m.teams.map(currentTeamRef),
      lines: m.lines,
      players: [...destinations(m).values()].map((p) => ({
        playerId: String(p.id),
        name: this.store.members.get(p.id)?.name ?? p.name,
        from: p.from === null ? null : currentTeamRef(p.from),
        to: p.to === null ? null : currentTeamRef(p.to),
      })),
      observedAt: m.at,
    };
  }
  /** Moves newest first; same-day trades before signings and cuts. */
  private recentMoves(keep: (m: MoveLine) => boolean) {
    return [...this.store.moves.values()]
      .filter(keep)
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          Number(b.type === 'trade') - Number(a.type === 'trade') ||
          b.id.localeCompare(a.id),
      );
  }

  team(teamIdText: string): CurrentTeamResponse {
    this.store.sync();
    const teamId = Number(teamIdText.slice(4));
    const next = this.nextGame(teamId);
    const side = next
      ? sideState(this.store.gameLines(next.id), teamId, next.date)
      : null;
    const roster = this.store.roster(teamId);
    return CurrentTeamResponseSchema.parse({
      recorded: roster.length > 0,
      replay: this.store.state.replay,
      team: currentTeamRef(teamId),
      season: this.store.state.season,
      roster: roster
        .sort(
          (a, b) =>
            Number(a.two) - Number(b.two) || this.weight(b.id) - this.weight(a.id),
        )
        .slice(0, 30)
        .map((m) => {
          const move = m.move ? this.store.moves.get(m.move) : undefined;
          const text = move?.lines.find((l) => l.includes(m.name)) ?? null;
          return {
            ...this.player(m.id, m.name),
            twoWay: m.two,
            joined:
              move && text && !/re-signed|extension|converted/i.test(text)
                ? { date: move.date, text }
                : null,
            disputed: this.store.holds.has(m.id),
            status: this.statusIn(next, side, m.id),
          };
        }),
      moves: this.recentMoves((m) => m.teams.includes(teamId))
        .slice(0, 12)
        .map((m) => this.move(m)),
      next: next ? this.nextRef(next) : null,
      feeds: {
        roster: this.feed('rosters', 26 * 3600_000),
        moves: this.feed('transactions', 3 * 3600_000),
      },
      servedAt: new Date(this.now()).toISOString(),
    });
  }

  playerNow(playerId: string): CurrentPlayerResponse {
    this.store.sync();
    const id = Number(playerId);
    const m = this.store.members.get(id);
    const next = m?.team ? this.nextGame(m.team) : null;
    const side =
      next && m?.team
        ? sideState(this.store.gameLines(next.id), m.team, next.date)
        : null;
    return CurrentPlayerResponseSchema.parse({
      recorded: Boolean(m),
      replay: this.store.state.replay,
      playerId,
      name: m?.name ?? null,
      team: m?.team ? currentTeamRef(m.team) : null,
      twoWay: m?.two ?? false,
      disputed: this.store.holds.has(id),
      status: this.statusIn(next, side, id),
      next: next ? this.nextRef(next) : null,
      moves: this.recentMoves((x) => x.players.some((p) => p.id === id))
        .slice(0, 6)
        .map((x) => this.move(x)),
      feeds: {
        roster: this.feed('rosters', 26 * 3600_000),
        report: this.feed('injuries', 50 * MINUTE),
      },
      servedAt: new Date(this.now()).toISOString(),
    });
  }

  overview(): CurrentOverviewResponse {
    this.store.sync();
    const now = this.now();
    // The day stays "on" until its last game has had time to finish.
    const open = [...this.store.schedule.values()]
      .filter((g) => g.st === 'scheduled' && startOf(g) > now - 4 * 3600_000)
      .sort((a, b) => startOf(a) - startOf(b) || a.id.localeCompare(b.id));
    const date = open[0]?.date ?? null;
    const today = open.filter((g) => g.date === date).slice(0, 20);
    const all: CurrentChange[] = [];
    const games = today.map((g) => {
      const lines = this.store.gameLines(g.id);
      const tip = g.tip ? Date.parse(g.tip) : Number.NaN;
      all.push(...this.changes(g, lines, tip));
      return {
        ...this.nextRef(g),
        sides: [g.away, g.home].map((t) => {
          const s = this.side(g, t, lines, tip);
          return {
            teamId: `nba:${t}`,
            report: s.report,
            starters: s.starters.state,
            notable: s.listed
              .filter((p) => !p.assignment && isDoubt(p.status))
              .sort(
                (a, b) =>
                  this.weight(Number(b.player.playerId)) -
                  this.weight(Number(a.player.playerId)),
              )
              .slice(0, 3)
              .map(({ player, status }) => ({ player, status })),
          };
        }),
      };
    });
    const time = (c: CurrentChange) => c.publishedAt ?? c.observedAt;
    return CurrentOverviewResponseSchema.parse({
      recorded: this.store.members.size > 0 || today.length > 0,
      replay: this.store.state.replay,
      date,
      games,
      changes: all
        .filter((c) => this.score(c) >= 20)
        .sort((a, b) => time(b).localeCompare(time(a)) || this.score(b) - this.score(a))
        .slice(0, 6),
      moves: this.recentMoves((m) => m.type !== 'conversion')
        .slice(0, 5)
        .map((m) => this.move(m)),
      feeds: {
        report: this.feed('injuries', 50 * MINUTE),
        moves: this.feed('transactions', 3 * 3600_000),
      },
      servedAt: new Date(now).toISOString(),
    });
  }
}

/** Tip-off, or the end of the game's day while its time is undecided. */
const startOf = (g: ScheduleLine) => Date.parse(g.tip ?? `${g.date}T23:59:00-05:00`);
