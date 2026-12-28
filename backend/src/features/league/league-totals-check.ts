// Compares NBA.com's own season totals with the sum of the archived box lines, player by player,
// and decides what may still be said about a player when the two disagree.
//
// The season table and the box scores are separate feeds. After a late stat correction the table
// can hold an earlier version of one game for a day or more. That must not hold back every other
// result, and it must not be papered over either. So each disputed figure is judged on its own:
// it is used only when the box scores prove it, and is held back, by name, when they do not.
import {
  LINE_FIELDS,
  type Line,
  type LineField,
  type ScopeGames,
  type TotalsDispute,
} from './league-data.js';

const at = (f: LineField) => LINE_FIELDS.indexOf(f);
/** Compared with the season table. Points may differ by 3 and the rest by 2 as a restatement. */
const COMPARED = [
  'pts',
  'reb',
  'ast',
  'stl',
  'blk',
  'fgm',
  'fga',
  'fg3m',
  'ftm',
  'fta',
  'tov',
] as const satisfies readonly LineField[];
/** Players' lines add up to the team's line in these fields. Team turnovers have no player. */
const ADDS_UP = COMPARED.filter((f) => f !== 'tov');
/** Corrections reach the season table within about a week, so only these games can explain a lag. */
export const CORRECTION_DAYS = 7;
/** More disputes than this is a fault in a feed or in this code, not a late correction. */
const MAX_DISPUTED_SHARE = 0.02;
export const tooManyDisputes = (disputed: number, compared: number) =>
  disputed > Math.max(5, compared * MAX_DISPUTED_SHARE);

export interface PublishedTotals {
  playerId: number;
  name: string;
  gp: number | null;
  line: Line;
}
export interface BoxTotals {
  gp: number;
  line: Line;
}
interface Difference {
  field: LineField;
  box: number | null;
  published: number;
}
export interface Disagreement {
  playerId: number;
  name: string;
  box: { gp: number } | null;
  publishedGp: number | null;
  differences: Difference[];
}
export interface TotalsComparison {
  compared: number;
  matched: number;
  restatements: number;
  mismatches: string[];
  /** Material disagreements still to be judged. */
  open: Disagreement[];
}

export function compareTotals(
  published: readonly PublishedTotals[],
  box: ReadonlyMap<number, BoxTotals>,
): TotalsComparison {
  const out: TotalsComparison = {
    compared: published.length,
    matched: 0,
    restatements: 0,
    mismatches: [],
    open: [],
  };
  for (const p of published) {
    const ours = box.get(p.playerId);
    const text: string[] = [];
    const differences: Difference[] = [];
    let major = false;
    if (!ours) {
      text.push('absent from game logs');
      major = true;
    } else {
      if (ours.gp !== p.gp) {
        text.push(`GP ${ours.gp}/${String(p.gp)}`);
        major = true;
      }
      for (const field of COMPARED) {
        const theirs = p.line[at(field)] ?? null;
        const mine = ours.line[at(field)] ?? null;
        if (theirs === null || mine === theirs) continue;
        text.push(`${field} ${mine}/${theirs}`);
        differences.push({ field, box: mine, published: theirs });
        if (mine === null || Math.abs(mine - theirs) > (field === 'pts' ? 3 : 2))
          major = true;
      }
      const theirs = p.line[at('min')] ?? null;
      const mine = ours.line[at('min')] ?? null;
      // Season minutes are published with decimals; game-log minutes are rounded per game.
      if (
        theirs !== null &&
        mine !== null &&
        Math.abs(mine - theirs) > ours.gp * 0.5 + 1
      ) {
        text.push(`min ${mine}/${theirs}`);
        differences.push({ field: 'min', box: mine, published: theirs });
        major = true;
      }
    }
    if (!text.length) {
      out.matched++;
      continue;
    }
    if (major)
      out.open.push({
        playerId: p.playerId,
        name: p.name,
        box: ours ? { gp: ours.gp } : null,
        publishedGp: p.gp,
        differences,
      });
    else out.restatements++;
    if (out.mismatches.length < 80)
      out.mismatches.push(
        `${major ? 'MAJOR' : 'restated'} ${p.playerId} ${p.name}: ${text.join(', ')}`.slice(
          0,
          200,
        ),
      );
  }
  return out;
}

/** Player lines of NBA.com's live box score; null when the file is not a finished box score. */
export function cdnPlayerLines(value: unknown): ReadonlyMap<number, Line> | null {
  const game = (value as { game?: Record<string, unknown> })?.game;
  if (!game || game.gameStatus !== 3) return null;
  const NAMES: Record<Exclude<LineField, 'min'>, string> = {
    fgm: 'fieldGoalsMade',
    fga: 'fieldGoalsAttempted',
    fg3m: 'threePointersMade',
    fg3a: 'threePointersAttempted',
    ftm: 'freeThrowsMade',
    fta: 'freeThrowsAttempted',
    oreb: 'reboundsOffensive',
    dreb: 'reboundsDefensive',
    reb: 'reboundsTotal',
    ast: 'assists',
    stl: 'steals',
    blk: 'blocks',
    tov: 'turnovers',
    pf: 'foulsPersonal',
    pts: 'points',
    pm: 'plusMinusPoints',
  };
  const out = new Map<number, Line>();
  for (const side of ['homeTeam', 'awayTeam'] as const) {
    const players = (game[side] as { players?: unknown[] } | undefined)?.players;
    if (!Array.isArray(players)) return null;
    for (const p of players as {
      personId?: number;
      statistics?: Record<string, unknown>;
    }[]) {
      const st = p.statistics;
      if (!st || typeof p.personId !== 'number') continue;
      const time = /^PT(\d+)M(\d+(?:\.\d+)?)S$/.exec(String(st.minutes ?? ''));
      out.set(
        p.personId,
        LINE_FIELDS.map((f) => {
          if (f === 'min') return time ? Number(time[1]) + Number(time[2]) / 60 : null;
          const v = st[NAMES[f]];
          return typeof v === 'number' ? v : null;
        }),
      );
    }
  }
  return out;
}

/** A player's line in one game from a second official feed; null when it has none. */
export type SecondBox = (gameId: string) => Promise<ReadonlyMap<number, Line> | null>;

const daysBetween = (a: string, b: string) =>
  Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

/** Minutes come rounded in one feed and to the second in the other; everything else must match. */
const same = (field: LineField, a: number | null, b: number | null) =>
  a !== null && b !== null && (field === 'min' ? Math.abs(a - b) <= 1 : a === b);

/**
 * Judges each disagreement on evidence. A box-score total stands only if every game it adds up is
 * coherent, the second feed gives the same figures for the recent games, and the gap looks like a
 * table that has not caught up: it is behind, by no more than those games contributed. A figure the
 * season table was not compared on must be the same in both box scores.
 *
 * A game whose two box scores differ is not one player's problem, so everyone in it is then
 * compared, and each is held back on exactly the figures that differ. `prior` carries the disputes
 * of the snapshot before: their games are compared again however old they are, until they agree or
 * the season table has nothing against the box scores.
 */
export async function judge(
  open: readonly Disagreement[],
  games: ScopeGames,
  second: SecondBox,
  names: ReadonlyMap<number, string> = new Map(),
  prior: readonly TotalsDispute[] = [],
): Promise<TotalsDispute[]> {
  const date = new Map(games.games.map((g) => [g[0], g[1]]));
  const last = [...date.values()].sort().at(-1) ?? '';
  const watched = new Set(prior.flatMap((d) => d.conflicts));
  const teamLine = new Map(
    games.teamLines.map((l) => [`${l[0]}|${l[1]}`, l.slice(2) as Line]),
  );
  const out: TotalsDispute[] = [];
  for (const d of open) {
    const lines = games.playerLines.filter((l) => l[1] === d.playerId);
    const recent = lines.filter(
      (l) => watched.has(l[0]) || daysBetween(date.get(l[0])!, last) <= CORRECTION_DAYS,
    );
    // One file per game, read once per player; there are only ever a few of each.
    const feeds = new Map<string, Line | null>();
    for (const l of recent)
      feeds.set(l[0], (await second(l[0]))?.get(d.playerId) ?? null);
    const agreesIn = (l: (typeof lines)[number], field: LineField) =>
      same(
        field,
        (l[3 + at(field)] ?? null) as number | null,
        feeds.get(l[0])?.[at(field)] ?? null,
      );
    const agrees = (field: LineField) =>
      recent.length > 0 && recent.every((l) => agreesIn(l, field));
    const base = {
      playerId: d.playerId,
      name: d.name.slice(0, 80),
      table: true,
      differences: d.differences,
      games: recent.map((l) => l[0]).slice(-10),
      conflicts: recent
        .filter((l) => LINE_FIELDS.some((f) => !agreesIn(l, f)))
        .map((l) => l[0])
        .slice(-10),
    };
    const holdAll = (reason: string) =>
      out.push({ ...base, held: [...LINE_FIELDS], reason });
    if (!d.box) {
      holdAll('NBA.com’s season table lists games the box scores do not have.');
      continue;
    }
    if (d.publishedGp === null || d.box.gp < d.publishedGp) {
      holdAll('The box scores hold fewer games than NBA.com’s season table.');
      continue;
    }
    if (d.box.gp - d.publishedGp > recent.length) {
      holdAll('NBA.com’s season table lacks more games than were played this week.');
      continue;
    }
    const coherent = (field: LineField) =>
      lines.every((l) => {
        const team = teamLine.get(`${l[0]}|${l[2]}`)?.[at(field)] ?? null;
        const sum = games.playerLines
          .filter((x) => x[0] === l[0] && x[2] === l[2])
          .reduce((t, x) => t + ((x[3 + at(field)] ?? Number.NaN) as number), 0);
        return team === sum;
      });
    const differing = new Map(d.differences.map((x) => [x.field, x]));
    const held = LINE_FIELDS.filter((field) => {
      const difference = differing.get(field);
      if (!difference)
        // The season table confirms this figure, unless it was never compared on it.
        return !(COMPARED as readonly LineField[]).includes(field) && !agrees(field);
      const { box, published } = difference;
      if (box === null) return true;
      const week = recent.reduce((t, l) => t + ((l[3 + at(field)] ?? 0) as number), 0);
      const lagging = box >= published && box - published <= week;
      if (!lagging || !agrees(field)) return true;
      return (ADDS_UP as readonly LineField[]).includes(field) && !coherent(field);
    });
    out.push({
      ...base,
      held,
      reason: held.length
        ? 'NBA.com’s feeds differ and the box scores alone cannot settle these figures.'
        : 'NBA.com’s season table has not caught up with its own box scores.',
    });
  }

  const contested = new Set(out.flatMap((d) => d.conflicts));
  const judged = new Set(out.map((d) => d.playerId));
  const others = new Map<number, TotalsDispute>();
  const priorOf = new Map(prior.map((d) => [d.playerId, d]));
  for (const id of contested) {
    const box = await second(id);
    for (const l of games.playerLines) {
      const playerId = l[1];
      if (l[0] !== id || judged.has(playerId)) continue;
      const theirs = box?.get(playerId) ?? null;
      const before = priorOf.get(playerId);
      // Unreadable now: what the last snapshot could not settle is still not settled.
      const fields = box
        ? LINE_FIELDS.filter(
            (f) =>
              !same(
                f,
                (l[3 + at(f)] ?? null) as number | null,
                theirs?.[at(f)] ?? null,
              ),
          )
        : before?.conflicts.includes(id)
          ? before.held
          : [];
      if (!fields.length) continue;
      const seen = others.get(playerId);
      others.set(playerId, {
        playerId,
        name: (names.get(playerId) ?? before?.name ?? `Player ${playerId}`).slice(
          0,
          80,
        ),
        table: false,
        differences: [],
        games: [...(seen?.games ?? []), id].slice(-10),
        conflicts: [...(seen?.conflicts ?? []), id].slice(-10),
        held: LINE_FIELDS.filter((f) => fields.includes(f) || seen?.held.includes(f)),
        reason: 'NBA.com’s two box scores for a game differ on these figures.',
      });
    }
  }
  return [...out, ...others.values()];
}

const NAMED: Record<LineField, string> = {
  min: 'minutes',
  fgm: 'field goals',
  fga: 'shots',
  fg3m: 'threes',
  fg3a: 'three-point attempts',
  ftm: 'free throws',
  fta: 'free-throw attempts',
  oreb: 'offensive rebounds',
  dreb: 'defensive rebounds',
  reb: 'rebounds',
  ast: 'assists',
  stl: 'steals',
  blk: 'blocks',
  tov: 'turnovers',
  pf: 'fouls',
  pts: 'points',
  pm: 'plus-minus',
};
const list = (words: string[]) =>
  words.length > 1
    ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
    : (words[0] ?? '');
export const fieldNames = (fields: readonly LineField[]) =>
  list(fields.map((f) => NAMED[f]));

/** What a reader is told beside one disputed player. */
export function disputeNote(d: TotalsDispute): string {
  if (d.held.length === LINE_FIELDS.length)
    return `${d.name}’s season figures are held back. ${d.reason}`;
  const wait = `Held back until its feeds agree: ${fieldNames(d.held)}.`;
  if (!d.table)
    return `NBA.com’s two box scores for one of ${d.name}’s games differ. ${wait}`;
  const base = `${d.name}’s season totals are added up from box scores, because NBA.com’s own season table has not caught up.`;
  return d.held.length ? `${base} ${wait}` : base;
}

/** One line for a whole season; null when nothing is held back. */
export function disputeSummary(disputes: readonly TotalsDispute[]): string | null {
  const held = disputes.filter((d) => d.held.length);
  if (!held.length) return null;
  const fields = LINE_FIELDS.filter((f) => held.some((d) => d.held.includes(f)));
  const what =
    fields.length === LINE_FIELDS.length ? 'some figures' : fieldNames(fields);
  return `${what[0]!.toUpperCase()}${what.slice(1)} pending verification for ${held.length} ${held.length === 1 ? 'player' : 'players'}: NBA.com’s own feeds disagree.`;
}
