// The league's injury report: the list of published files, and one file as rows per game, team
// and player. A designation belongs to the game and team printed beside it; a name that matches
// no single player on that team is reported as unmatched, never guessed.
import type { AvailabilityStatus } from '@nba-performance-explorer/contracts';
import { easternInstant } from './eastern-time.js';
import { readPdfPages } from './injury-pdf.js';
import { teamIdByName } from './team-names.js';

export interface ReportFile {
  /** The file's name without its extension, such as Injury-Report_2026-12-24_11_45AM. */
  revision: string;
  url: string;
  /** From the file name, which carries the report's own time (Eastern). */
  publishedAt: string;
}
const FILE =
  /https:\/\/ak-static\.cms\.nba\.com\/referee\/injury\/(Injury-Report_(\d{4}-\d{2}-\d{2})_(\d{2})(?:_(\d{2}))?(AM|PM))\.pdf/g;

function toFile(m: RegExpMatchArray): ReportFile | null {
  const [url, revision, date, hour, minute = '00', half] = m as unknown as string[];
  const h = (Number(hour) % 12) + (half === 'PM' ? 12 : 0);
  // Until December 2025 there was one report an hour, named for the hour but published at half past.
  const at = easternInstant(
    `${date}T${String(h).padStart(2, '0')}:${m[4] ? minute : '30'}`,
  );
  return Number.isFinite(at) && Number(hour) >= 1 && Number(hour) <= 12
    ? { revision: revision!, url: url!, publishedAt: new Date(at).toISOString() }
    : null;
}

/** The report files a page links to, oldest first. */
export function readReportIndex(html: string): ReportFile[] {
  const files = new Map<string, ReportFile>();
  for (const m of html.matchAll(FILE)) {
    const file = toFile(m);
    if (file) files.set(file.revision, file);
  }
  return [...files.values()].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
}

export function reportFile(revision: string): ReportFile | null {
  return (
    readReportIndex(
      `https://ak-static.cms.nba.com/referee/injury/${revision}.pdf`,
    )[0] ?? null
  );
}

export interface ReportRow {
  /** Last name first, as printed. */
  name: string;
  status: AvailabilityStatus;
  reason: string | null;
}
export interface ReportTeam {
  /** The game date printed on the report (Eastern). */
  date: string;
  /** Away and home codes, as printed: MIA@BOS. */
  matchup: string;
  teamId: number;
  submitted: boolean;
  rows: ReportRow[];
}
export interface InjuryReport {
  publishedAt: string;
  teams: ReportTeam[];
}

const STATUS = new Set(['out', 'doubtful', 'questionable', 'probable', 'available']);
const COLUMNS = [
  'Game Date',
  'Game Time',
  'Matchup',
  'Team',
  'Player Name',
  'Current Status',
  'Reason',
] as const;

/** Reads a report file, refusing anything that is not a complete, well-formed report. */
export function parseInjuryReport(file: Uint8Array): InjuryReport {
  const pages = readPdfPages(file);
  const first = pages[0]!.cells;
  const title = /Injury Report: (\d{2})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}) (AM|PM)/.exec(
    [...pages[0]!.loose, ...first.map((c) => c.text)].join(' '),
  );
  if (!title) throw new Error('The injury report has no title.');
  const [, mm, dd, yy, hour, minute, half] = title as unknown as string[];
  const h = (Number(hour) % 12) + (half === 'PM' ? 12 : 0);
  const publishedAt = new Date(
    easternInstant(`20${yy}-${mm}-${dd}T${String(h).padStart(2, '0')}:${minute}`),
  ).toISOString();
  const claimed = /Page 1 of (\d+)/.exec(first.map((c) => c.text).join(' '));
  if (claimed && Number(claimed[1]) !== pages.length)
    throw new Error('The injury report is missing pages.');

  const lefts = COLUMNS.map((name) => {
    const cell = first.find((c) => c.text === name);
    if (!cell) throw new Error(`The injury report has no ${name} column.`);
    return cell.x;
  });
  const columnOf = (x: number) => lefts.findIndex((left) => Math.abs(left - x) < 3);

  const teams: ReportTeam[] = [];
  let date = '';
  let matchup = '';
  let team: ReportTeam | null = null;
  for (const page of pages) {
    const rows = new Map<number, string[]>();
    for (const cell of page.cells) {
      const column = columnOf(cell.x);
      if (column < 0 || cell.text === COLUMNS[column]) continue;
      const top = [...rows.keys()].find((y) => Math.abs(y - cell.y) < 3) ?? cell.y;
      const row = rows.get(top) ?? COLUMNS.map(() => '');
      row[column] = cell.text;
      rows.set(top, row);
    }
    for (const [, row] of [...rows].sort(([a], [b]) => a - b)) {
      const [day, , game, name, player, status, reason] = row as [
        string,
        string,
        string,
        string,
        string,
        string,
        string,
      ];
      // Blank cells repeat the value above them, across pages too.
      if (day) {
        const d = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(day);
        if (!d) throw new Error(`Unreadable game date: ${day}`);
        date = `${d[3]}-${d[1]}-${d[2]}`;
      }
      if (game) {
        if (!/^[A-Z]{3}@[A-Z]{3}$/.test(game))
          throw new Error(`Unreadable matchup: ${game}`);
        if (game !== matchup || day) team = null;
        matchup = game;
      }
      if (name) {
        const teamId = teamIdByName(name);
        // Preseason guests have no NBA team; their rows are skipped with them.
        team =
          teamId === undefined
            ? null
            : (teams.find(
                (t) => t.date === date && t.matchup === matchup && t.teamId === teamId,
              ) ?? null);
        if (teamId !== undefined && !team) {
          team = { date, matchup, teamId, submitted: true, rows: [] };
          teams.push(team);
        }
      }
      if (!team || !date || !matchup) continue;
      if (/^NOT YET SUBMITTED$/i.test(reason)) {
        team.submitted = false;
        continue;
      }
      if (player && status) {
        const value = status.toLowerCase();
        if (!STATUS.has(value)) throw new Error(`Unknown designation: ${status}`);
        team.rows.push({
          name: player,
          status: value as AvailabilityStatus,
          reason: cleanReason(reason),
        });
      } else if (!player && reason && team.rows.length) {
        // A reason carried over a page break.
        const last = team.rows.at(-1)!;
        last.reason = cleanReason(`${last.reason ?? ''} ${reason}`);
      }
    }
  }
  if (!teams.length) throw new Error('The injury report lists no games.');
  return { publishedAt, teams };
}

const cleanReason = (text: string) => {
  const t = text.replace(/\s+/g, ' ').trim();
  return t && t !== '-' ? t.slice(0, 200) : null;
};
export const isAssignment = (reason: string | null) =>
  /^G League\b/i.test(reason ?? '');

// ---- Names ------------------------------------------------------------------------------------
const SUFFIX = /\b(jr|sr|ii|iii|iv|v)\b/g;
/** A name without accents, punctuation or case, as given name then family name. */
export function nameKey(name: string) {
  const [last, given] = name.split(',');
  return (
    (given ? `${given} ${last}` : name)
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[đð]/gi, 'd')
      .replace(/ł/gi, 'l')
      .replace(/ø/gi, 'o')
      .replace(/ı/g, 'i')
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      // Initials are printed with and without points: C.J. and CJ.
      .replace(/\b([a-z]) (?=[a-z]\b)/g, '$1')
  );
}
const withoutSuffix = (key: string) =>
  key.replace(SUFFIX, '').replace(/\s+/g, ' ').trim();

export interface NamedPlayer {
  id: number;
  name: string;
}
/** The one player a printed name can mean within a group, or null. */
export function matchName(printed: string, group: readonly NamedPlayer[]) {
  const key = nameKey(printed);
  const exact = group.filter((p) => nameKey(p.name) === key);
  if (exact.length) return exact.length === 1 ? exact[0]! : null;
  const bare = withoutSuffix(key);
  const loose = group.filter((p) => withoutSuffix(nameKey(p.name)) === bare);
  if (loose.length) return loose.length === 1 ? loose[0]! : null;
  // A different given name (Nic for Nicolas): same family name and first letters, on one team.
  const words = bare.split(' ');
  const family = words.slice(1).join(' ');
  const near = group.filter((p) => {
    const w = withoutSuffix(nameKey(p.name)).split(' ');
    return (
      family.length > 1 &&
      w.slice(1).join(' ') === family &&
      (w[0]!.startsWith(words[0]!) || words[0]!.startsWith(w[0]!))
    );
  });
  return near.length === 1 ? near[0]! : null;
}
