// The league's own current files, each read into plain values or refused. An empty, partial or
// wrongly dated answer is an error here, so it can never replace what is already known.
import type { RosterMove } from '@nba-performance-explorer/contracts';
import type { ListedProfile } from './current-store.js';
import { easternInstant } from './eastern-time.js';
import { SourceError } from './current-http.js';
import { isTeam, TEAM_COUNT } from './team-names.js';

const JSON_TYPE = /json|text\/plain/i;
export const URLS = {
  reportIndex: 'https://www.nba.com/players/injury-report',
  moves: 'https://stats.nba.com/js/data/playermovement/NBA_Player_Movement.json',
  lineups: (date: string) =>
    `https://stats.nba.com/js/data/leaders/00_daily_lineups_${date.replaceAll('-', '')}.json`,
  players: (season: string) =>
    `https://stats.nba.com/stats/playerindex?${new URLSearchParams({
      College: '',
      Country: '',
      DraftPick: '',
      DraftRound: '',
      DraftYear: '',
      Height: '',
      Historical: '0',
      LeagueID: '00',
      Season: season,
      SeasonType: 'Regular Season',
      TeamID: '0',
      Weight: '',
    })}`,
  roster: (season: string, teamId: number) =>
    `https://stats.nba.com/stats/commonteamroster?${new URLSearchParams({
      LeagueID: '00',
      Season: season,
      TeamID: String(teamId),
    })}`,
  portrait: (playerId: number, size: 'small' | 'large') =>
    `https://cdn.nba.com/headshots/nba/latest/${size === 'small' ? '260x190' : '1040x760'}/${playerId}.png`,
} as const;
export const JSON_REQUEST = { types: JSON_TYPE, maxBytes: 3_000_000 };

const json = (body: Buffer): unknown => {
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new SourceError('Answered with something that is not JSON.');
  }
};
const text = (v: unknown, max: number) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

// ---- Players and their teams ------------------------------------------------------------------
export interface IndexedPlayer extends ListedProfile {
  team: number | null;
  jersey: string | null;
  position: string | null;
  twoWay: boolean;
}
type Table = { name?: string; headers?: string[]; rowSet?: unknown[][] };

function rowsOf(table: Table | undefined, needed: string[]) {
  if (!table?.headers || !Array.isArray(table.rowSet) || !table.rowSet.length)
    throw new SourceError('Answered with an empty table.');
  const missing = needed.find((h) => !table.headers!.includes(h));
  if (missing) throw new SourceError(`Answered without its ${missing} column.`);
  return table.rowSet.map(
    (row) =>
      Object.fromEntries(table.headers!.map((h, i) => [h, row[i]])) as Record<
        string,
        unknown
      >,
  );
}

/** Every player in the league with their team: complete, or refused. */
export function readPlayerIndex(body: Buffer, season: string): IndexedPlayer[] {
  const value = json(body) as {
    parameters?: { Season?: string };
    resultSets?: Table[];
  };
  if (value.parameters?.Season && value.parameters.Season !== season)
    throw new SourceError('Answered for another season.');
  const rows = rowsOf(value.resultSets?.[0], [
    'PERSON_ID',
    'PLAYER_LAST_NAME',
    'PLAYER_FIRST_NAME',
    'TEAM_ID',
  ]);
  const players = new Map<number, IndexedPlayer>();
  const perTeam = new Map<number, number>();
  for (const r of rows) {
    const id = Number(r.PERSON_ID);
    const first = text(r.PLAYER_FIRST_NAME, 40) ?? '';
    const last = text(r.PLAYER_LAST_NAME, 40) ?? '';
    if (!Number.isInteger(id) || id <= 0 || !(first || last)) continue;
    if (players.has(id)) throw new SourceError('Lists a player twice.');
    const teamId = Number(r.TEAM_ID);
    const team = isTeam(teamId) ? teamId : null;
    if (team) perTeam.set(team, (perTeam.get(team) ?? 0) + 1);
    const draft = [r.DRAFT_YEAR, r.DRAFT_ROUND, r.DRAFT_NUMBER].map(Number);
    players.set(id, {
      id,
      name: `${first} ${last}`.trim(),
      first,
      last,
      team,
      jersey: text(r.JERSEY_NUMBER, 4),
      position: text(r.POSITION, 10),
      twoWay: Number(r.SUPPLEMENTAL_STATUS) === 1,
      height: text(r.HEIGHT, 6),
      weight: text(r.WEIGHT, 5),
      country: text(r.COUNTRY, 40),
      draft: draft.every((n) => Number.isInteger(n) && n > 0)
        ? (draft as [number, number, number])
        : null,
      fromYear: text(r.FROM_YEAR, 4),
      points: typeof r.PTS === 'number' ? r.PTS : 0,
    });
  }
  // A league has 30 teams of 13 to 21 players; anything far from that is a partial answer.
  if (perTeam.size !== TEAM_COUNT || [...perTeam.values()].some((n) => n < 8 || n > 25))
    throw new SourceError('Lists an incomplete league.');
  return [...players.values()];
}

/** One team's roster: player IDs, or refused. */
export function readTeamRoster(body: Buffer, teamId: number): Set<number> {
  const value = json(body) as { resultSets?: Table[] };
  const table = value.resultSets?.find((t) => t.name === 'CommonTeamRoster');
  const rows = rowsOf(table, ['TeamID', 'PLAYER_ID']);
  if (rows.some((r) => Number(r.TeamID) !== teamId))
    throw new SourceError('Answered for another team.');
  if (rows.length < 8) throw new SourceError('Lists an incomplete roster.');
  return new Set(rows.map((r) => Number(r.PLAYER_ID)));
}

// ---- Confirmed moves --------------------------------------------------------------------------
export interface FeedMove {
  id: string;
  date: string;
  type: RosterMove['type'];
  /** Order among the day's moves, where the feed's numbers can tell. */
  order: number;
  lines: string[];
  teams: number[];
  players: {
    id: number;
    name: string;
    from: number | null;
    to: number | null;
    two?: boolean;
  }[];
}
const MOVE_TYPES: Record<string, RosterMove['type']> = {
  Trade: 'trade',
  Signing: 'signing',
  Waive: 'waiver',
  AwardOnWaivers: 'claim',
  ContractConverted: 'conversion',
};
const ROW = /\{[^{}]*\}/g;

/** Keeps reading the newest-first file until it reaches moves older than `since`. */
export const untilDate = (since: string) => (soFar: string) => {
  const dates = soFar.slice(-60_000).match(/"TRANSACTION_DATE":\s*"\d{4}-\d{2}-\d{2}/g);
  return !dates || dates.at(-1)!.slice(-10) >= since;
};

/** Moves dated `since` or later, oldest first. Trades that belong together stay together. */
export function readMoves(body: Buffer, since: string): FeedMove[] {
  const raw = body.toString('utf8');
  if (!/"NBA_Player_Movement"/.test(raw.slice(0, 400)))
    throw new SourceError('Answered with another file.');
  const moves = new Map<string, FeedMove>();
  let read = 0;
  for (const m of raw.matchAll(ROW)) {
    let row: Record<string, unknown>;
    try {
      row = JSON.parse(m[0]) as Record<string, unknown>;
    } catch {
      continue;
    }
    const type = MOVE_TYPES[String(row.Transaction_Type)];
    const date = String(row.TRANSACTION_DATE ?? '').slice(0, 10);
    const line = text(row.TRANSACTION_DESCRIPTION, 220)?.replace(/\.\.$/, '.');
    const team = Number(row.TEAM_ID);
    const group = text(row.GroupSort, 60);
    if (!type || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !line || !group || !isTeam(team))
      continue;
    read++;
    if (date < since) continue;
    const id = `${date}:${group.replace(/\s+/g, '-')}`.slice(0, 60);
    let move = moves.get(id);
    if (!move) {
      move = {
        id,
        date,
        type,
        order: type === 'trade' ? 0 : Number(/(\d+)$/.exec(group)?.[1] ?? 0),
        lines: [],
        teams: [],
        players: [],
      };
      moves.set(id, move);
    }
    // The feed repeats rows; a sentence is kept once.
    if (move.lines.includes(line)) continue;
    move.lines.push(line);
    const other = Number(row.Additional_Sort);
    for (const t of [team, ...(type === 'trade' && isTeam(other) ? [other] : [])])
      if (!move.teams.includes(t)) move.teams.push(t);
    const playerId = Number(row.PLAYER_ID);
    // Picks, cash and draft rights change hands without anyone joining a roster.
    if (!Number.isInteger(playerId) || playerId <= 0 || /draft rights/i.test(line))
      continue;
    move.players.push({
      id: playerId,
      name: nameIn(line, text(row.PLAYER_SLUG, 60)),
      from:
        type === 'trade'
          ? isTeam(other)
            ? other
            : null
          : type === 'waiver'
            ? team
            : null,
      to: type === 'waiver' ? null : team,
      ...(type === 'signing' || type === 'conversion'
        ? { two: /Two-Way/i.test(line) }
        : {}),
    });
  }
  if (!read) throw new SourceError('Lists no moves.');
  return [...moves.values()].sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.order - b.order || a.id.localeCompare(b.id),
  );
}

/** The player's name inside the league's sentence, or a readable form of its slug. */
function nameIn(line: string, slug: string | null) {
  const found =
    /(?:signed|waived|received|claimed|contract of) (?:the )?(?:(?:guard|forward|center|guard-forward|forward-guard|forward-center|center-forward)s? )?(.+?)(?: to an? | from | off waivers|\.?\.$)/.exec(
      line,
    )?.[1];
  const name =
    found ??
    (slug ?? 'Unknown player')
      .split('-')
      .map((w) => (w[0] ?? '').toUpperCase() + w.slice(1))
      .join(' ');
  return (/ (Jr|Sr)$/.test(name) ? `${name}.` : name).slice(0, 80);
}

/** Where each player of a move ends up: in a chain of trades, the last team that keeps them. */
export function destinations(move: Pick<FeedMove, 'players'>) {
  const out = new Map<number, FeedMove['players'][number]>();
  for (const p of move.players) {
    const legs = move.players.filter((x) => x.id === p.id);
    const last = legs.find((x) => !legs.some((y) => y !== x && y.from === x.to)) ?? p;
    const first = legs.find((x) => !legs.some((y) => y !== x && y.to === x.from)) ?? p;
    out.set(p.id, { ...last, from: first.from });
  }
  return out;
}

// ---- Starting groups --------------------------------------------------------------------------
export interface FeedLineup {
  gameId: string;
  teamId: number;
  state: 'confirmed' | 'projected';
  /** The feed's own stamp for the entry (Eastern in the file). */
  stampedAt: string | null;
  five: { id: number; name: string; spot: string }[];
  off: { id: number; name: string }[];
}

/** The day's groups. `Confirmed` is the league's word; every other word is a projection. */
export function readLineups(body: Buffer): FeedLineup[] {
  const value = json(body) as {
    games?: {
      gameId?: unknown;
      homeTeam?: { teamId?: unknown; players?: Record<string, unknown>[] };
      awayTeam?: { teamId?: unknown; players?: Record<string, unknown>[] };
    }[];
  };
  if (!Array.isArray(value.games)) throw new SourceError('Answered without games.');
  const out: FeedLineup[] = [];
  for (const g of value.games) {
    const gameId = String(g.gameId);
    if (!/^00[1-6]\d{7}$/.test(gameId)) continue;
    for (const side of [g.awayTeam, g.homeTeam]) {
      const teamId = Number(side?.teamId);
      if (!isTeam(teamId) || !Array.isArray(side?.players)) continue;
      const players = side.players
        .map((p) => ({
          id: Number(p.personId),
          name: text(p.playerName, 80) ?? '',
          spot: text(p.position, 4) ?? '',
          confirmed: p.lineupStatus === 'Confirmed',
          active: p.rosterStatus !== 'Inactive',
          stamp: text(p.timestamp, 20),
        }))
        .filter((p) => Number.isInteger(p.id) && p.id > 0 && p.name);
      const five = players.filter((p) => p.spot);
      // Five different players, or nothing: a partial group is not a group.
      if (five.length !== 5 || new Set(five.map((p) => p.id)).size !== 5) continue;
      const stamp = five
        .map((p) => p.stamp ?? '')
        .sort()
        .at(-1);
      const at = stamp ? easternInstant(stamp) : Number.NaN;
      const confirmed = five.every((p) => p.confirmed && p.active);
      out.push({
        gameId,
        teamId,
        state: confirmed ? 'confirmed' : 'projected',
        stampedAt: Number.isFinite(at) ? new Date(at).toISOString() : null,
        five: five.map(({ id, name, spot }) => ({ id, name, spot })),
        off: confirmed
          ? players.filter((p) => !p.active).map(({ id, name }) => ({ id, name }))
          : [],
      });
    }
  }
  return out;
}
