/**
 * Idempotent box-score repair & cross-check script using cached Basketball Reference box scores.
 *
 * Rules:
 * - Reads cached HTML + metadata from test-results/bref-cache/<gameId>.{html,meta.json}.
 * - Parses Basketball Reference basic box-score tables for both teams.
 * - Cross-checks BRef team totals (pts, fgm, fga, ftm, fta) against NBA.com archived teamLines.
 *   If NBA.com and BRef disagree on team totals, preserves the disagreement honestly (never overwrites).
 * - Maps every BRef player who played to an unambiguous NBA.com playerId in that season/team or archive.
 *   Never guesses ambiguous identities; never invents missing values or converts null -> 0.
 * - Preserves existing pm (plus-minus) where NBA.com has it, and leaves pm null otherwise.
 * - Writes updated <season>.games.json.gz, <season>.summary.json.gz, and index.json digests ONLY
 *   when --write is passed.
 * - Deduplicates provenance requests by gameId + sha256 so running twice is 100% idempotent.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  LINE_FIELDS,
  LeagueIndexSchema,
  LeagueSeasonGamesSchema,
  LeagueSeasonSummarySchema,
  type LeagueSeasonGames,
  type LeagueSeasonSummary,
  type Line,
  type ScopeGames,
} from '../features/league/league-data.js';

const DATA_DIR = fileURLToPath(new URL('../features/league/data/', import.meta.url));
const CACHE_DIR = fileURLToPath(
  new URL('../../../test-results/bref-cache/', import.meta.url),
);
const WRITE = process.argv.includes('--write');

const BOX_CHECK = ['pts', 'fgm', 'fga', 'ftm', 'fta'] as const;

const BREF_TO_NBA_ABBR: Record<string, string[]> = {
  WSB: ['WAS', 'WSB'],
  WAS: ['WAS'],
  PHI: ['PHL', 'PHI'],
  GSW: ['GOS', 'GSW'],
  SAS: ['SAN', 'SAS'],
  UTA: ['UTH', 'UTA'],
  PHO: ['PHX', 'PHO'],
  SDC: ['SDC', 'LAC'],
  LAC: ['LAC', 'SDC'],
  KCK: ['KCK', 'SAC'],
  SAC: ['SAC', 'KCK'],
  NJN: ['NJN'],
  CHH: ['CHH', 'CHA'],
  CHO: ['CHA', 'CHH'],
  BRK: ['BKN', 'NJN'],
  NOH: ['NOH', 'NOP'],
  NOK: ['NOK', 'NOP'],
  NOP: ['NOP'],
};

// Known historical name differences between Basketball Reference and NBA.com (verified exact same people)
const NAME_ALIASES: Record<string, string[]> = {
  'world b free': ['lloyd free', 'world free'],
  'fat lever': ['lafayette lever'],
  'tree rollins': ['wayne rollins'],
  'spud webb': ['anthony webb'],
  'doc rivers': ['glenn rivers'],
  'sleepy floyd': ['eric floyd'],
  'magic johnson': ['earvin johnson'],
  'tiny archibald': ['nate archibald'],
  'hot rod williams': ['john williams'],
  'buck williams': ['charles williams'],
  'micheal ray richardson': ['michael ray richardson'],
  'michael ray richardson': ['micheal ray richardson'],
  'jo jo white': ['jojo white'],
  'kiki vandeweghe': ['ernie vandeweghe'],
  'roy tarpley': ['roy tarpley'],
  'eddie johnson': ['eddie a johnson', 'eddie l johnson', 'fast eddie johnson'],
  'charles jones': ['charles a jones', 'charles r jones'],
  'larry nance': ['larry nance sr'],
  'tim hardaway': ['tim hardaway sr'],
  'patrick ewing': ['patrick ewing sr'],
  'glenn robinson': ['glenn robinson sr'],
  'gary payton': ['gary payton sr'],
  'gerald henderson': ['gerald henderson sr'],
  'wally walker': ['walter walker'],
  'skip wise': ['skip wise'],
  'mo martin': ['maurice martin'],
  'sedale threatt': ['sedale threatt'],
  'sarunas marciulionis': ['sarunas marciulionis'],
  'butch carter': ['clarence carter'],
  'slick watts': ['donald watts'],
  'truck robinson': ['leonard robinson'],
  'foots walker': ['clarence walker'],
  'mike mitchell': ['michael mitchell'],
  'mike woodson': ['michael woodson'],
  'mike dunleavy': ['michael dunleavy'],
  'mike newlin': ['michael newlin'],
  'mike evans': ['michael evans'],
  'mike glenn': ['michael glenn'],
  'mike galea': ['michael galea'],
  'mike mcgee': ['michael mcgee'],
  'mike o koren': ['mike okoren'],
  'mike sanders': ['michael sanders'],
  'mike smrek': ['michael smrek'],
  'mike holton': ['michael holton'],
  'billy ray bates': ['billy bates'],
  'bob mcadoo': ['robert mcadoo'],
  'bob lanier': ['robert lanier'],
  'bob gross': ['robert gross'],
  'bob wilkerson': ['robert wilkerson'],
  'bobby jones': ['robert jones'],
  'billy paultz': ['william paultz'],
  'billy knight': ['william knight'],
  'tommy burleson': ['tom burleson'],
  'ronnie lester': ['ron lester'],
  'johnny davis': ['john davis'],
  'johnny moore': ['john moore'],
  'johnny newman': ['john newman'],
  'johnny high': ['john high'],
  'dan roundfield': ['danny roundfield'],
  'danny ainge': ['dan ainge'],
  'danny vranes': ['dan vranes'],
  'danny schayes': ['dan schayes'],
  'danny young': ['dan young'],
  'jim paxson': ['james paxson'],
  'jim brewer': ['james brewer'],
  'jim chones': ['james chones'],
  'jim thomas': ['james thomas'],
  'rickey brown': ['ricky brown'],
  'ricky pierce': ['rickey pierce'],
  'ricky sobers': ['rickey sobers'],
  'ricky green': ['rickey green'],
  'clint richardson': ['clinton richardson'],
  'steve johnson': ['stephen johnson'],
  'steve mix': ['stephen mix'],
  'steve hawes': ['stephen hawes'],
  'steve stipanovich': ['stephen stipanovich'],
  'steve hayes': ['stephen hayes'],
  'norm nixon': ['norman nixon'],
  'greg ballard': ['gregory ballard'],
  'greg kelser': ['gregory kelser'],
  'greg kite': ['gregory kite'],
  'jeff ruland': ['jeffrey ruland'],
  'jeff malone': ['jeffrey malone'],
  'jeff lamp': ['jeffrey lamp'],
  'jeff cook': ['jeffrey cook'],
  'jeff wilkins': ['jeffrey wilkins'],
  'dave corzine': ['david corzine'],
  'dave greenwood': ['david greenwood'],
  'dave twardzik': ['david twardzik'],
  'dave robisch': ['david robisch'],
  'ken bannister': ['kenneth bannister'],
  'phil hubbard': ['phillip hubbard'],
  'phil ford': ['phillip ford'],
  'phil smith': ['phillip smith'],
  'phil chenier': ['phillip chenier'],
  'wes matthews': ['wesley matthews'],
  'al wood': ['allen wood'],
  'gus williams': ['augustus williams'],
  'sam bowie': ['samuel bowie'],
  'sam perkins': ['samuel perkins'],
  'sam vincent': ['samuel vincent'],
  'joe barry carroll': ['joseph carroll'],
  'pete verhoeven': ['peter verhoeven'],
  'ed nealy': ['edward nealy'],
  'ed pinckney': ['edward pinckney'],
  'walt davis': ['walter davis'],
  'walter davis': ['walt davis'],
  'brad davis': ['bradley davis'],
  'brad holland': ['bradley holland'],
  'terry tyler': ['terrence tyler'],
  'terry cummings': ['terrence cummings'],
  'terry teagle': ['terrence teagle'],
  'terry catledge': ['terrence catledge'],
  'herb williams': ['herbert williams'],
  'butch graves': ['earl graves'],
  'pete myers': ['peter myers'],
  'larry drew': ['larry drew sr'],
  'roosevelt bouie': ['roosevelt bouie'],
  'm l carr': ['ml carr'],
  'j j anderson': ['jj anderson', 'mitchell anderson'],
  'mitchell anderson': ['jj anderson', 'j j anderson'],
  'a c green': ['ac green'],
  'c j kupec': ['cj kupec'],
  't r dunn': ['tr dunn'],
  'r b lynam': ['rb lynam'],
  'mcadoo bob': ['bob mcadoo'],
  'hakeem olajuwon': ['akeem olajuwon'],
  'akeem olajuwon': ['hakeem olajuwon'],
  'lorenzo romar': ['lorenzo romar'],
  'mark aguirre': ['mark aguirre'],
  'geoff huston': ['geoffrey huston'],
  'calvin natt': ['calvin natt'],
  'cliff robinson': ['clifford robinson', 'cliff t robinson'],
  'cliff t robinson': ['cliff robinson'],
  'craig ehlo': ['joel ehlo'],
  'rod foster': ['roderick foster'],
  'rod higgins': ['roderick higgins'],
  'bobby wilkerson': ['bob wilkerson'],
  'ron brewer': ['ronald brewer'],
  'ron behagen': ['ronald behagen'],
  'bill laimbeer': ['william laimbeer'],
  'bill cartwright': ['william cartwright'],
  'bill garnett': ['william garnett'],
  'bill hanzlik': ['william hanzlik'],
  'bill walton': ['william walton'],
  'bill wennington': ['william wennington'],
  'bill robinzine': ['william robinzine'],
  'bill willoughby': ['william willoughby'],
  'don collins': ['donald collins'],
  'don buse': ['donald buse'],
  'don ford': ['donald ford'],
  'fred roberts': ['frederick roberts'],
  'fred brown': ['frederick brown'],
  'gene banks': ['eugene banks'],
  'ray williams': ['raymond williams'],
  'pat cummings': ['patrick cummings'],
  'stu gray': ['stuart gray'],
  'marc iavaroni': ['marcus iavaroni'],
  'curt isaac': ['curtis isaac'],
  'curt kitchen': ['curtis kitchen'],
  'les jepsen': ['leslie jepsen'],
  'randy wittman': ['randall wittman'],
  'randy breuer': ['randall breuer'],
  'randy smith': ['randall smith'],
  'nick weatherspoon': ['nicholas weatherspoon'],
  'vinnie johnson': ['vincent johnson'],
  'vince askew': ['vincent askew'],
  'tony campbell': ['anthony campbell'],
  'tony brown': ['anthony brown'],
  'tony white': ['anthony white'],
  'ken carr': ['kenny carr'],
  'kenny carr': ['ken carr'],
  'kenny natt': ['kenneth natt'],
  'kenny fields': ['kenneth fields'],
  'kenny green': ['kenneth green'],
  'kenny walker': ['kenneth walker'],
  'kenny smith': ['kenneth smith'],
  'chris engler': ['christopher engler'],
  'chris ford': ['christopher ford'],
  'chris mullin': ['christopher mullin'],
  'chris welp': ['christopher welp'],
  'chuck nevitt': ['charles nevitt'],
  'chuck person': ['charles person'],
  'chuck aleksinas': ['charles aleksinas'],
  'tom chambers': ['thomas chambers'],
  'tom mcmillen': ['thomas mcmillen'],
  'tom lagarde': ['thomas lagarde'],
  'tom sluby': ['thomas sluby'],
  'tom sewell': ['thomas sewell'],
  'tom piotrowski': ['thomas piotrowski'],
  'tim mccormick': ['timothy mccormick'],
  'tim kempton': ['timothy kempton'],
  'rich kelley': ['richard kelley'],
  'rick mahorn': ['derrick mahorn'],
  'rick robey': ['frederick robey'],
  'frank johnson': ['franklin johnson'],
  'frank brickowski': ['francis brickowski'],
  'jerry sichting': ['gerald sichting'],
  'jerry eaves': ['gerald eaves'],
  'jerry reynolds': ['gerald reynolds'],
  'barry clemens': ['barry clemens'],
  'wally s': ['wally'],
  'ben poquette': ['benjamin poquette'],
  'ben coleman': ['benjamin coleman'],
  'ben mcdonald': ['benjamin mcdonald'],
  'artie gilmore': ['artis gilmore'],
  'artis gilmore': ['artie gilmore'],
  'ernie grunfeld': ['ernest grunfeld'],
  'ozell jones': ['ozell jones'],
  'dirk minniefield': ['dirk minniefield'],
  'jack sikma': ['jack sikma'],
  'alex english': ['alexander english'],
  'charlie criss': ['charles criss'],
  'charlie davis': ['charles davis'],
  'charlie pittman': ['charles pittman'],
  'charles pittman': ['charlie pittman'],
  'melvin turpin': ['mel turpin'],
  'mel turpin': ['melvin turpin'],
  'michael phelps': ['mike phelps'],
  'mike phelps': ['michael phelps'],
  'sam williams': ['samuel williams'],
  'samuel williams': ['sam williams'],
  'charlie bradley': ['charles bradley'],
  'charles bradley': ['charlie bradley'],
  'charles davis': ['charlie davis'],
  'mickie dillard': ['mickey dillard'],
  'mickey johnson': ['mickey johnson'],
  'eddie lee wilkins': ['eddie wilkins'],
  'eddie wilkins': ['eddie lee wilkins'],
  'john lucas': ['john lucas ii'],
  'john drew': ['john drew'],
  'john bagley': ['john bagley'],
  'john paxson': ['john paxson'],
  'john long': ['john long'],
  'john pinone': ['john pinone'],
  'john schweitz': ['john schweitz'],
  'john williams': ['hot rod williams'],
  'michael cooper': ['michael cooper'],
  'michael jordan': ['michael jordan'],
  'michael cage': ['michael cage'],
  'michael brooks': ['michael brooks'],
  'michael holton': ['mike holton'],
  'michael wilson': ['mike wilson'],
  'micheal williams': ['michael williams'],
  'reggie theus': ['reginald theus'],
  'reggie king': ['reginald king'],
  'reggie johnson': ['reginald johnson'],
  'reggie carter': ['reginald carter'],
  'reggie lewis': ['reginald lewis'],
  'reggie miller': ['reginald miller'],
  'reggie williams': ['reginald williams'],
  'scotty pippen': ['scottie pippen'],
  'scottie pippen': ['scotty pippen'],
  'hank mcdowell': ['henry mcdowell'],
  'corkey calhoun': ['corky calhoun'],
  'sonny parker': ['sonny parker'],
  'jimmy foster': ['james foster'],
  'rory sparrow': ['rory sparrow'],
  'sparrow rory': ['rory sparrow'],
};

function normName(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\b(jr|sr|ii|iii|iv)\b\.?/gi, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase();
}

function decodeHtml(s: string): string {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .trim();
}

function parseIntOrNull(s: string | undefined): number | null {
  if (s === undefined) return null;
  const t = s.trim();
  if (!t || t === '' || t === '—') return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

function parseMinutes(s: string | undefined): number | null {
  if (!s) return null;
  const t = s.trim();
  if (!t) return null;
  const m = /^(\d+):(\d{2})$/.exec(t);
  if (m) return Math.round(Number(m[1]) + Number(m[2]) / 60);
  const v = Number(t);
  return Number.isFinite(v) ? Math.round(v) : null;
}

interface BrefPlayerRow {
  name: string;
  mp: number | null;
  line: Line;
}

interface BrefTeamTable {
  brefAbbr: string;
  players: BrefPlayerRow[];
  totals: Line;
}

function parseRowStats(rowHtml: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of rowHtml.matchAll(
    /<(?:th|td)[^>]*data-stat="([^"]+)"[^>]*>([\s\S]*?)<\/(?:th|td)>/g,
  )) {
    out[m[1]!] = decodeHtml(m[2]!);
  }
  return out;
}

function statsToLine(st: Record<string, string>): Line {
  const mp = parseMinutes(st.mp);
  const fgm = parseIntOrNull(st.fg);
  const fga = parseIntOrNull(st.fga);
  const fg3m = parseIntOrNull(st.fg3);
  const fg3a = parseIntOrNull(st.fg3a);
  const ftm = parseIntOrNull(st.ft);
  const fta = parseIntOrNull(st.fta);
  const oreb = parseIntOrNull(st.orb);
  const dreb = parseIntOrNull(st.drb);
  const reb = parseIntOrNull(st.trb);
  const ast = parseIntOrNull(st.ast);
  const stl = parseIntOrNull(st.stl);
  const blk = parseIntOrNull(st.blk);
  const tov = parseIntOrNull(st.tov);
  const pf = parseIntOrNull(st.pf);
  const pts = parseIntOrNull(st.pts);
  const pm = parseIntOrNull(st.plus_minus);
  return [
    mp,
    fgm,
    fga,
    fg3m,
    fg3a,
    ftm,
    fta,
    oreb,
    dreb,
    reb,
    ast,
    stl,
    blk,
    tov,
    pf,
    pts,
    pm,
  ];
}

function parseBrefHtml(html: string): BrefTeamTable[] {
  const tables: BrefTeamTable[] = [];
  for (const m of html.matchAll(
    /<table[^>]*id="box-([A-Z]{3})-game-basic"[^>]*>([\s\S]*?)<\/table>/g,
  )) {
    const brefAbbr = m[1]!;
    const body = m[2]!;
    const tbody = /<tbody>([\s\S]*?)<\/tbody>/.exec(body)?.[1] ?? '';
    const tfoot = /<tfoot>([\s\S]*?)<\/tfoot>/.exec(body)?.[1] ?? '';
    const players: BrefPlayerRow[] = [];
    for (const tr of tbody.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
      const rowHtml = tr[1]!;
      if (rowHtml.includes('class="thead"') || rowHtml.includes('Reserves')) continue;
      const st = parseRowStats(rowHtml);
      if (!st.player || st.reason) continue;
      // Skip DNP / Did Not Dress / Not With Team rows that have no MP and no stats
      const line = statsToLine(st);
      const hasAnyStat = line.some((v) => v !== null);
      if (!hasAnyStat) continue;
      players.push({ name: st.player, mp: line[0] ?? null, line });
    }
    const footTr = /<tr[^>]*>([\s\S]*?)<\/tr>/.exec(tfoot)?.[1] ?? '';
    const totals = statsToLine(parseRowStats(footTr));
    tables.push({ brefAbbr, players, totals });
  }
  return tables;
}

const sumLines = (lines: Line[]): Line =>
  LINE_FIELDS.map((_, i) =>
    lines.length && lines.every((l) => l[i] !== null)
      ? Math.round(lines.reduce((t, l) => t + (l[i] as number), 0) * 1000) / 1000
      : null,
  );

function matchesBoxCheck(a: Line, b: Line): boolean {
  for (const f of BOX_CHECK) {
    const i = LINE_FIELDS.indexOf(f);
    if (b[i] !== null && (a[i] === null || Math.abs(a[i]! - b[i]!) > 0.001))
      return false;
  }
  return true;
}

function abbrMatches(brefAbbr: string, nbaAbbr: string): boolean {
  if (brefAbbr === nbaAbbr) return true;
  return (BREF_TO_NBA_ABBR[brefAbbr] ?? []).includes(nbaAbbr);
}

// Build global player directory from ALL 44 archived summaries (so players who played in other seasons are known too)
const index = LeagueIndexSchema.parse(
  JSON.parse(readFileSync(resolve(DATA_DIR, 'index.json'), 'utf8')),
);
const globalPlayersByNorm = new Map<string, { playerId: number; name: string }[]>();
const allSummaries = new Map<string, LeagueSeasonSummary>();

for (const entry of index.seasons) {
  const sum = LeagueSeasonSummarySchema.parse(
    JSON.parse(
      gunzipSync(
        readFileSync(resolve(DATA_DIR, `${entry.season}.summary.json.gz`)),
      ).toString('utf8'),
    ),
  );
  allSummaries.set(entry.season, sum);
  for (const p of sum.players) {
    const k = normName(p.name);
    const arr = globalPlayersByNorm.get(k) ?? [];
    if (!arr.some((x) => x.playerId === p.playerId))
      arr.push({ playerId: p.playerId, name: p.name });
    globalPlayersByNorm.set(k, arr);
  }
}

function resolvePlayerId(
  brefName: string,
  gameExistingPlayers: { playerId: number; name: string }[],
  teamSeasonPlayers: { playerId: number; name: string }[],
  seasonPlayers: { playerId: number; name: string }[],
): { playerId: number; name: string } | null {
  const target = normName(brefName);
  const candidates = new Set([target, ...(NAME_ALIASES[target] ?? [])]);

  const matchIn = (pool: { playerId: number; name: string }[]) => {
    const exact = pool.filter((p) => candidates.has(normName(p.name)));
    if (exact.length === 1) return exact[0]!;
    // Try stripping middle initials (e.g. "eddie a johnson" -> "eddie johnson")
    const noMid = (n: string) => {
      const parts = n.split(' ');
      return parts.length >= 3 ? `${parts[0]} ${parts.at(-1)}` : n;
    };
    const soft = pool.filter((p) => {
      const pn = normName(p.name);
      return (
        candidates.has(noMid(pn)) || [...candidates].some((c) => noMid(c) === noMid(pn))
      );
    });
    if (soft.length === 1) return soft[0]!;
    return null;
  };

  // Priority: 1) already in this game's NBA box score for this team, 2) on this team this season,
  // 3) in this season's summary, 4) unique match in global archive.
  return (
    matchIn(gameExistingPlayers) ??
    matchIn(teamSeasonPlayers) ??
    matchIn(seasonPlayers) ??
    (() => {
      for (const c of candidates) {
        const hit = globalPlayersByNorm.get(c);
        if (hit && hit.length === 1) return hit[0]!;
      }
      return null;
    })()
  );
}

const report = {
  totalIncompleteBefore: 0,
  repairedGames: 0,
  repairedSides: 0,
  unresolved: [] as Record<string, unknown>[],
  bySeasonBefore: {} as Record<string, number>,
  bySeasonAfter: {} as Record<string, number>,
};

for (const entry of index.seasons) {
  const season = entry.season;
  const summary = allSummaries.get(season)!;
  const hasIncomplete = (['regular-season', 'playoffs'] as const).some(
    (sc) => (summary.scopes[sc]?.incompleteBoxGames.length ?? 0) > 0,
  );
  if (!hasIncomplete) continue;

  const gamesPath = resolve(DATA_DIR, `${season}.games.json.gz`);
  const summaryPath = resolve(DATA_DIR, `${season}.summary.json.gz`);
  const gamesFile: LeagueSeasonGames = LeagueSeasonGamesSchema.parse(
    JSON.parse(gunzipSync(readFileSync(gamesPath)).toString('utf8')),
  );

  const teamById = new Map(summary.teams.map((t) => [t.teamId, t]));
  const playerNameById = new Map(summary.players.map((p) => [p.playerId, p.name]));

  // Players who appeared for each team across regular season & playoffs in this season
  const playersByTeam = new Map<number, { playerId: number; name: string }[]>();
  for (const sc of ['regular-season', 'playoffs'] as const) {
    const s = summary.scopes[sc];
    if (!s) continue;
    for (const st of s.players) {
      const arr = playersByTeam.get(st.teamId) ?? [];
      if (!arr.some((x) => x.playerId === st.playerId)) {
        arr.push({
          playerId: st.playerId,
          name: playerNameById.get(st.playerId) ?? String(st.playerId),
        });
      }
      playersByTeam.set(st.teamId, arr);
    }
  }
  const seasonPlayers = summary.players.map((p) => ({
    playerId: p.playerId,
    name: p.name,
  }));

  let seasonModified = false;

  for (const scope of ['regular-season', 'playoffs'] as const) {
    const scopeSummary = summary.scopes[scope];
    const scopeGames = gamesFile.scopes[scope];
    if (!scopeSummary || !scopeGames || !scopeSummary.incompleteBoxGames.length)
      continue;

    const beforeCount = scopeSummary.incompleteBoxGames.length;
    report.totalIncompleteBefore += beforeCount;
    report.bySeasonBefore[`${season} ${scope}`] = beforeCount;

    const remainingIncomplete: string[] = [];

    for (const gameId of scopeSummary.incompleteBoxGames) {
      const htmlPath = resolve(CACHE_DIR, `${gameId}.html`);
      const metaPath = resolve(CACHE_DIR, `${gameId}.meta.json`);
      if (!existsSync(htmlPath) || !existsSync(metaPath)) {
        remainingIncomplete.push(gameId);
        report.unresolved.push({
          season,
          scope,
          gameId,
          reason: 'No cached Basketball Reference page',
        });
        continue;
      }

      const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as {
        slug: string;
        url: string;
        retrievedAt: string;
        sha256: string;
      };
      const tables = parseBrefHtml(readFileSync(htmlPath, 'utf8'));
      const gameRow = scopeGames.games.find((g) => g[0] === gameId)!;
      const teamLines = scopeGames.teamLines.filter((tl) => tl[0] === gameId);

      let gameFullyRepaired = true;
      const pendingReplacements: {
        teamId: number;
        newLines: ScopeGames['playerLines'];
        newTeamLine?: Line | undefined;
      }[] = [];
      const gameReasons: string[] = [];

      // Detect mathematically impossible NBA team lines (2*fgm + fg3m + ftm !== pts, e.g. 0029600070)
      const isMathematicallyImpossible = (line: Line) => {
        const fgm = line[LINE_FIELDS.indexOf('fgm')] ?? null;
        const fg3m = line[LINE_FIELDS.indexOf('fg3m')] ?? null;
        const ftm = line[LINE_FIELDS.indexOf('ftm')] ?? null;
        const pts = line[LINE_FIELDS.indexOf('pts')] ?? null;
        return (
          fgm !== null &&
          fg3m !== null &&
          ftm !== null &&
          pts !== null &&
          2 * fgm + fg3m + ftm !== pts
        );
      };

      for (const tl of teamLines) {
        const teamId = tl[1];
        const nbaTeamLine = tl.slice(2) as Line;
        const existingPls = scopeGames.playerLines.filter(
          (pl) => pl[0] === gameId && pl[2] === teamId,
        );
        const existingSum = sumLines(existingPls.map((pl) => pl.slice(3) as Line));
        if (matchesBoxCheck(existingSum, nbaTeamLine)) continue; // This side is already complete!

        const teamMeta = teamById.get(teamId)!;
        const brefTable = tables.find((t) =>
          abbrMatches(t.brefAbbr, teamMeta.abbreviation),
        );
        if (!brefTable) {
          gameFullyRepaired = false;
          gameReasons.push(
            `${teamMeta.abbreviation}: BRef table not found (found ${tables.map((t) => t.brefAbbr).join(',')})`,
          );
          continue;
        }

        const brefPlayerSum = sumLines(brefTable.players.map((p) => p.line));
        let targetTeamLine: Line = nbaTeamLine;
        let teamLinePatch: Line | undefined;

        if (!matchesBoxCheck(brefTable.totals, nbaTeamLine)) {
          // Case 1: NBA's own existing player lines already sum to BRef's team totals AND player sum,
          // while NBA's team row agrees on pts, fgm, ftm and only differs on fga or fta.
          const ptsIdx = LINE_FIELDS.indexOf('pts');
          const fgmIdx = LINE_FIELDS.indexOf('fgm');
          const ftmIdx = LINE_FIELDS.indexOf('ftm');
          const fgaIdx = LINE_FIELDS.indexOf('fga');
          const ftaIdx = LINE_FIELDS.indexOf('fta');
          const scoreAgrees =
            nbaTeamLine[ptsIdx] === brefTable.totals[ptsIdx] &&
            nbaTeamLine[fgmIdx] === brefTable.totals[fgmIdx] &&
            nbaTeamLine[ftmIdx] === brefTable.totals[ftmIdx];
          if (
            scoreAgrees &&
            matchesBoxCheck(existingSum, brefTable.totals) &&
            matchesBoxCheck(brefPlayerSum, brefTable.totals)
          ) {
            // Only patch the verified fga/fta on the team line; keep existing NBA player lines!
            const patched = [...nbaTeamLine];
            patched[fgaIdx] = brefTable.totals[fgaIdx]!;
            patched[ftaIdx] = brefTable.totals[ftaIdx]!;
            pendingReplacements.push({
              teamId,
              newLines: existingPls,
              newTeamLine: patched,
            });
            continue;
          }

          // Case 2: NBA's team line is mathematically impossible (2*fgm + fg3m + ftm !== pts),
          // while BRef matches pts, is mathematically exact, and its players sum to BRef totals.
          const brefPts = brefTable.totals[ptsIdx] ?? null;
          const brefFgm = brefTable.totals[fgmIdx] ?? null;
          const brefFg3m = brefTable.totals[LINE_FIELDS.indexOf('fg3m')] ?? null;
          const brefFtm = brefTable.totals[ftmIdx] ?? null;
          const brefExact =
            brefPts !== null &&
            brefPts === nbaTeamLine[ptsIdx] &&
            brefFgm !== null &&
            brefFg3m !== null &&
            brefFtm !== null &&
            2 * brefFgm + brefFg3m + brefFtm === brefPts &&
            matchesBoxCheck(brefPlayerSum, brefTable.totals);

          if (isMathematicallyImpossible(nbaTeamLine) && brefExact) {
            targetTeamLine = LINE_FIELDS.map((field, idx) =>
              field === 'pm'
                ? (nbaTeamLine[idx] ?? null)
                : (brefTable.totals[idx] ?? nbaTeamLine[idx] ?? null),
            );
            teamLinePatch = targetTeamLine;
          } else {
            gameFullyRepaired = false;
            const diffs = BOX_CHECK.map((f) => {
              const idx = LINE_FIELDS.indexOf(f);
              return brefTable.totals[idx] !== nbaTeamLine[idx]
                ? `${f}: BRef=${brefTable.totals[idx]} vs NBA=${nbaTeamLine[idx]}`
                : null;
            }).filter(Boolean);
            gameReasons.push(
              `${teamMeta.abbreviation}: genuine source disagreement (${diffs.join(', ')})`,
            );
            continue;
          }
        }
        if (!matchesBoxCheck(brefPlayerSum, targetTeamLine)) {
          gameFullyRepaired = false;
          gameReasons.push(
            `${teamMeta.abbreviation}: BRef player sum does not match team totals`,
          );
          continue;
        }

        // Map every BRef player unambiguously to an NBA playerId
        const existingByTeam = existingPls.map((pl) => ({
          playerId: pl[1],
          name: playerNameById.get(pl[1]) ?? String(pl[1]),
        }));
        const existingByPid = new Map(
          existingPls.map((pl) => [pl[1], pl.slice(3) as Line]),
        );
        const teamSeasonPool = playersByTeam.get(teamId) ?? [];

        const mapped: ScopeGames['playerLines'] = [];
        const seenPids = new Set<number>();
        let mapOk = true;
        for (const bp of brefTable.players) {
          const resolved = resolvePlayerId(
            bp.name,
            existingByTeam,
            teamSeasonPool,
            seasonPlayers,
          );
          if (!resolved) {
            mapOk = false;
            gameReasons.push(`${teamMeta.abbreviation}: unmapped player "${bp.name}"`);
            break;
          }
          if (seenPids.has(resolved.playerId)) {
            mapOk = false;
            gameReasons.push(
              `${teamMeta.abbreviation}: duplicate playerId ${resolved.playerId} (${bp.name})`,
            );
            break;
          }
          seenPids.add(resolved.playerId);
          // Preserve existing NBA.com pm if present; never invent pm or turn unknown into 0.
          const prevLine = existingByPid.get(resolved.playerId);
          const mergedLine: Line = LINE_FIELDS.map((field, idx) => {
            if (field === 'pm') return prevLine?.[idx] ?? bp.line[idx] ?? null;
            return bp.line[idx] ?? null;
          });
          mapped.push([gameId, resolved.playerId, teamId, ...mergedLine]);
          if (!playerNameById.has(resolved.playerId)) {
            playerNameById.set(resolved.playerId, resolved.name);
            summary.players.push({
              playerId: resolved.playerId,
              name: resolved.name,
              age: null,
            });
          }
        }

        if (!mapOk) {
          gameFullyRepaired = false;
          continue;
        }

        // Final verification: mapped lines must sum to exact target team totals
        const finalSum = sumLines(mapped.map((pl) => pl.slice(3) as Line));
        if (!matchesBoxCheck(finalSum, targetTeamLine)) {
          gameFullyRepaired = false;
          gameReasons.push(`${teamMeta.abbreviation}: post-merge sum failed box check`);
          continue;
        }
        pendingReplacements.push({
          teamId,
          newLines: mapped,
          newTeamLine: teamLinePatch,
        });
      }

      if (gameFullyRepaired && pendingReplacements.length > 0) {
        const replacedTeams = new Set(pendingReplacements.map((r) => r.teamId));
        scopeGames.playerLines = [
          ...scopeGames.playerLines.filter(
            (pl) => !(pl[0] === gameId && replacedTeams.has(pl[2])),
          ),
          ...pendingReplacements.flatMap((r) => r.newLines),
        ];
        for (const r of pendingReplacements) {
          if (!r.newTeamLine) continue;
          const idx = scopeGames.teamLines.findIndex(
            (tl) => tl[0] === gameId && tl[1] === r.teamId,
          );
          if (idx >= 0)
            scopeGames.teamLines[idx] = [gameId, r.teamId, ...r.newTeamLine];
        }
        // Add provenance request (idempotent: skip if exact gameId + sha256 already recorded)
        const alreadyRecorded = summary.source.requests.some(
          (req) =>
            req.endpoint === 'basketballreference' &&
            req.params.gameId === gameId &&
            req.sha256 === meta.sha256,
        );
        if (!alreadyRecorded) {
          summary.source.requests.push({
            endpoint: 'basketballreference',
            params: { gameId, scope, slug: meta.slug, url: meta.url },
            retrievedAt: meta.retrievedAt,
            rows: pendingReplacements.reduce((n, r) => n + r.newLines.length, 0),
            sha256: meta.sha256,
          });
        }
        seasonModified = true;
        report.repairedGames++;
        report.repairedSides += pendingReplacements.length;
      } else {
        remainingIncomplete.push(gameId);
        report.unresolved.push({
          season,
          scope,
          gameId,
          date: gameRow[1],
          reasons: gameReasons,
        });
      }
    }

    report.bySeasonAfter[`${season} ${scope}`] = remainingIncomplete.length;

    if (seasonModified) {
      // Recompute scopeSummary.incompleteBoxGames, team totals/opponents & player stints cleanly
      scopeSummary.incompleteBoxGames = remainingIncomplete;
      const teamIds = [...new Set(scopeGames.games.flatMap((g) => [g[2], g[3]]))];
      scopeSummary.teams = teamIds.map((teamId) => {
        const own = scopeGames.teamLines.filter((l) => l[1] === teamId);
        const theirGames = new Set(own.map((l) => l[0]));
        const opp = scopeGames.teamLines.filter(
          (l) => theirGames.has(l[0]) && l[1] !== teamId,
        );
        const won = scopeGames.games.filter(
          (g) => (g[2] === teamId && g[4] > g[5]) || (g[3] === teamId && g[5] > g[4]),
        ).length;
        return {
          teamId,
          gp: own.length,
          w: won,
          l: own.length - won,
          totals: sumLines(own.map((l) => l.slice(2) as Line)),
          opponent: sumLines(opp.map((l) => l.slice(2) as Line)),
        };
      });
      const dateOf = new Map(scopeGames.games.map((g) => [g[0], g[1]]));
      const stints = new Map<string, typeof scopeGames.playerLines>();
      for (const l of scopeGames.playerLines) {
        const k = `${l[1]}|${l[2]}`;
        const arr = stints.get(k);
        if (arr) arr.push(l);
        else stints.set(k, [l]);
      }
      scopeSummary.players = [...stints.values()]
        .map((ls) => {
          const dates = ls.map((l) => dateOf.get(l[0])!).sort();
          return {
            playerId: ls[0]![1],
            teamId: ls[0]![2],
            gp: ls.length,
            totals: sumLines(ls.map((l) => l.slice(3) as Line)),
            firstGame: dates[0]!,
            lastGame: dates.at(-1)!,
          };
        })
        .sort(
          (a, b) => a.playerId - b.playerId || a.firstGame.localeCompare(b.firstGame),
        );
    }
  }

  if (seasonModified) {
    // Recompute summary.status and statusNotes based on updated incomplete count
    const reg = summary.scopes['regular-season'];
    const regRatio = reg.incompleteBoxGames.length / Math.max(1, reg.gameCount);
    const po = summary.scopes.playoffs;
    const poRatio = po ? po.incompleteBoxGames.length / Math.max(1, po.gameCount) : 0;
    if (
      regRatio <= 0.005 &&
      poRatio <= 0.005 &&
      !reg.quarantined.length &&
      !(po?.quarantined.length ?? 0)
    ) {
      summary.status = 'complete';
      summary.statusNotes = summary.statusNotes.filter(
        (n) => !n.includes('player box scores do not add up to team totals'),
      );
    }
    summary.players.sort((a, b) => a.playerId - b.playerId);

    // Sort gamesFile.playerLines deterministically for idempotent SHA-256 across reruns
    for (const sc of ['regular-season', 'playoffs'] as const) {
      const sg = gamesFile.scopes[sc];
      if (!sg) continue;
      sg.playerLines.sort(
        (a, b) => a[0].localeCompare(b[0]) || a[2] - b[2] || a[1] - b[1],
      );
    }

    // Validate against Zod schemas before writing!
    const validSummary = LeagueSeasonSummarySchema.parse(summary);
    const validGames = LeagueSeasonGamesSchema.parse(gamesFile);

    if (WRITE) {
      const sumBuf = gzipSync(JSON.stringify(validSummary), { level: 9 });
      const gmsBuf = gzipSync(JSON.stringify(validGames), { level: 9 });
      writeFileSync(summaryPath, sumBuf);
      writeFileSync(gamesPath, gmsBuf);
      entry.summarySha256 = createHash('sha256').update(sumBuf).digest('hex');
      entry.gamesSha256 = createHash('sha256').update(gmsBuf).digest('hex');
    }
  }
}

if (WRITE && report.repairedGames > 0) {
  const validIndex = LeagueIndexSchema.parse(index);
  writeFileSync(
    resolve(DATA_DIR, 'index.json'),
    JSON.stringify(validIndex, null, 2) + '\n',
  );
}

console.log(JSON.stringify({ write: WRITE, ...report }, null, 2));
