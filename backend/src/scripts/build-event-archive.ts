// Builds the event archive: every field-goal attempt, play-by-play line and lineup stint.
//
//   npx tsx backend/src/scripts/build-event-archive.ts --sources <dir> [--seasons 2015-16,...]
//       [--write] [--index] [--fill-stints] [--output <dir>] [--skip-plays] [--skip-stints]
//
// Sources (downloaded into --sources when missing, then reused):
//   shots and plays  github.com/shufinskiy/nba_data at a pinned commit: NBA.com's own
//                    shotchartdetail and playbyplayv3 responses, one file per season and type
//   lineup stints    github.com/ramirobentes/nba_data releases, worked out from NBA.com's plays
//   missing lineups  stats.nba.com's own game rotations, joined to its plays
//   the season in progress and every play-in game: stats.nba.com directly
// Nothing is taken on trust: shots are compared player by player with the archived box scores,
// plays with the final score, and stints with five-a-side, clock, points and minutes checks.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNbaStatsHttpClient } from '../features/players/nba-stats/nba-stats-http-client.js';
import { encodePlays, type PlayRow } from '../features/event-archive/play-file.js';
import {
  EventManifestSchema,
  EVENT_SCOPES,
  scopeOfGame,
  type EventManifest,
  type EventSeason,
} from '../features/event-archive/event-manifest.js';
import {
  placeShot,
  reconcileGame,
  rimConvention,
  type BoxShooting,
  type RawShot,
} from '../features/event-archive/shot-reconcile.js';
import {
  encodeShots,
  POSITION,
  SHOT_ZONES,
  ShotTable,
  type ShotGame,
  type ShotRow,
} from '../features/event-archive/shot-table.js';
import { encodeStints, type Stint } from '../features/event-archive/stint-table.js';
import { EventArchive } from '../features/event-archive/event-archive.js';
import {
  indexPlayers,
  packPlayerIndex,
} from '../features/event-archive/player-index.js';
import { shotsFromPlays } from '../features/event-archive/play-shots.js';
import {
  readRotation,
  stintsFromRotation,
} from '../features/event-archive/rotation-stints.js';
import {
  informative,
  resultSet,
  shotFrom,
  shotParams,
} from '../features/event-archive/nba-rows.js';
import { stintProblem } from '../features/event-archive/stint-check.js';
import { LeagueArchive, value } from '../features/league/league-archive.js';
import { LeagueExtras } from '../features/league/league-extras.js';
import { analyse, readV3Actions, toEvents } from '../features/league/league-pbp.js';

const PLAYS_COMMIT = '46488f0f8e1cab58fc1256511ea808166a443a15';
const FIRST_SEASON = 1996;
const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const sources = resolve(flag('--sources') ?? 'test-results/event-sources');
const write = argv.includes('--write');
const dataDir = resolve(
  flag('--output') ??
    fileURLToPath(new URL('../features/event-archive/data/', import.meta.url)).replace(
      /([\\/])dist([\\/])/,
      '$1src$2',
    ),
);
mkdirSync(sources, { recursive: true });
const sha256 = (b: string | Uint8Array) => createHash('sha256').update(b).digest('hex');
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const client = createNbaStatsHttpClient({ timeoutMs: 60_000 });

type Source = EventSeason['sources'][number];
async function download(
  name: string,
  url: string,
): Promise<{ file: string; source: Source } | null> {
  const file = join(sources, name);
  if (!existsSync(file)) {
    const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    writeFileSync(`${file}.part`, bytes);
    renameSync(`${file}.part`, file);
  }
  return {
    file,
    source: {
      name,
      url,
      sha256: sha256(readFileSync(file)),
      retrievedAt: statSync(file).mtime.toISOString(),
    },
  };
}

/** One NBA.com Stats request, kept on disk so an interrupted build resumes. */
async function stats(endpoint: string, params: Record<string, string>, fresh = false) {
  const file = join(
    sources,
    `${endpoint}-${sha256(JSON.stringify(params)).slice(0, 20)}.json`,
  );
  if (!fresh && existsSync(file))
    return JSON.parse(readFileSync(file, 'utf8')) as {
      retrievedAt: string;
      json: unknown;
    };
  for (let attempt = 1; ; attempt++) {
    try {
      const json = await client.fetchEndpoint(endpoint, params);
      const body = { retrievedAt: new Date().toISOString(), json };
      writeFileSync(file, JSON.stringify(body));
      await pause(300);
      return body;
    } catch (error) {
      if (attempt >= 4) throw error;
      await pause(attempt * 4_000);
    }
  }
}

/** RFC 4180 line: the source files have no line breaks inside fields. */
function fields(line: string) {
  if (!line.includes('"')) return line.split(',');
  const out: string[] = [];
  let field = '',
    quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c !== '"') field += c;
      else if (line[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      out.push(field);
      field = '';
    } else field += c;
  }
  if (quoted) throw new Error('Unclosed quote in a source file.');
  out.push(field);
  return out;
}
/** Streams the one CSV inside a tar.xz: nothing is extracted, and only one line is held. */
async function* tarCsv(
  file: string,
  columns: readonly string[],
): AsyncGenerator<Record<string, string>> {
  const tar = spawn('tar', ['-xJOf', basename(file)], {
    cwd: dirname(file),
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const closed = once(tar, 'close');
  let at: number[] | null = null;
  let width = 0;
  for await (const line of createInterface({ input: tar.stdout })) {
    if (!line) continue;
    const row = fields(line);
    if (!at) {
      width = row.length;
      at = columns.map((c) => row.indexOf(c));
      if (at.includes(-1)) throw new Error(`Unexpected columns in ${file}`);
      continue;
    }
    if (row.length !== width) throw new Error(`Malformed row in ${file}`);
    const out: Record<string, string> = {};
    for (let i = 0; i < at.length; i++) out[columns[i]!] = row[at[i]!]!;
    yield out;
  }
  const [code] = (await closed) as [number];
  if (code !== 0 || !at) throw new Error(`tar could not read ${file}`);
}
/** One copy of each repeated string, detached from the source line it was cut from. */
class Pool {
  private readonly seen = new Map<string, string>();
  keep(text: string) {
    const hit = this.seen.get(text);
    if (hit !== undefined) return hit;
    const copy = Buffer.from(text).toString('utf8');
    this.seen.set(copy, copy);
    return copy;
  }
}
const SHOT_COLUMNS = [
  'GAME_ID',
  'GAME_EVENT_ID',
  'PLAYER_ID',
  'PLAYER_NAME',
  'TEAM_ID',
  'PERIOD',
  'MINUTES_REMAINING',
  'SECONDS_REMAINING',
  'ACTION_TYPE',
  'SHOT_TYPE',
  'SHOT_ZONE_BASIC',
  'SHOT_ZONE_AREA',
  'SHOT_ZONE_RANGE',
  'SHOT_DISTANCE',
  'LOC_X',
  'LOC_Y',
  'SHOT_MADE_FLAG',
  'GAME_DATE',
];
const PLAY_COLUMNS = [
  'gameId',
  'actionId',
  'actionNumber',
  'clock',
  'period',
  'teamId',
  'personId',
  'playerNameI',
  'xLegacy',
  'yLegacy',
  'shotResult',
  'isFieldGoal',
  'scoreHome',
  'scoreAway',
  'pointsTotal',
  'location',
  'description',
  'actionType',
  'subType',
];
const gameIdOf = (raw: string) => raw.padStart(10, '0');
type Action = Record<string, unknown>;
const archive = new LeagueArchive();
const extras = new LeagueExtras();
const playIns = extras.postseason()?.playIn ?? [];
const latest = archive.seasons.at(-1)!;
const wanted = (flag('--seasons')?.split(',') ?? archive.seasons).filter(
  (s) => Number(s.slice(0, 4)) >= FIRST_SEASON,
);
const manifestFile = join(dataDir, 'index.json');

/** Lineups from NBA.com's own rotation for a game whose published stints are missing or failed. */
async function fromRotation(id: string, plays: readonly PlayRow[] | undefined) {
  if (!plays?.length) return null;
  try {
    const r = await stats('gamerotation', { GameID: id, LeagueID: '00' });
    const stints = stintsFromRotation(id, readRotation(r.json), plays);
    return stints ? { stints, retrievedAt: r.retrievedAt } : null;
  } catch {
    return null;
  }
}
const rotationSource = (count: number, retrievedAt: string): Source => ({
  name: `NBA.com rotations, ${count} games`,
  url: 'https://stats.nba.com/stats/gamerotation',
  sha256: null,
  retrievedAt,
});
// --fill-stints: revisit only the games a built season has no lineups for.
if (argv.includes('--fill-stints')) {
  const events = new EventArchive(new URL(`file:///${dataDir.replaceAll('\\', '/')}/`));
  for (const season of wanted.filter((s) => events.entry(s)?.stints)) {
    const entry = structuredClone(events.entry(season)!);
    const built = events.stints(season)!;
    const box = archive.seasonGames(season).scopes;
    const finals = new Map<string, readonly [number, number]>();
    for (const p of playIns) finals.set(p.gameId, [p.homeScore, p.awayScore]);
    const lines = new Map<string, Parameters<typeof stintProblem>[1][number][]>();
    const missing = new Set(built.header.games.filter((g) => g[4]).map((g) => g[0]));
    const homes = new Map(built.header.games.map((g) => [g[0], g[2]]));
    const put = (
      id: string,
      playerId: number,
      teamId: number,
      minutes: number | null,
    ) => {
      if (!missing.has(id)) return;
      const list = lines.get(id) ?? [];
      list.push({ playerId, teamIsHome: homes.get(id) === teamId, minutes });
      lines.set(id, list);
    };
    for (const scope of ['regular-season', 'playoffs'] as const) {
      for (const g of box[scope]?.games ?? []) finals.set(g[0], [g[4], g[5]]);
      for (const l of box[scope]?.playerLines ?? [])
        put(l[0], l[1], l[2], value(l.slice(3) as (number | null)[], 'min'));
    }
    const names = new Map(built.header.players);
    for (const p of archive.summary(season).players) names.set(p.playerId, p.name);
    if ([...missing].some((id) => scopeOfGame(id) === 'play-in')) {
      const log = await stats('leaguegamelog', {
        Counter: '0',
        DateFrom: '',
        DateTo: '',
        Direction: 'ASC',
        LeagueID: '00',
        PlayerOrTeam: 'P',
        Season: season,
        SeasonType: 'PlayIn',
        Sorter: 'DATE',
      });
      for (const r of resultSet(log.json, 'LeagueGameLog'))
        put(String(r.GAME_ID), Number(r.PLAYER_ID), Number(r.TEAM_ID), Number(r.MIN));
    }
    const added: Stint[] = [];
    let at = '';
    const left: string[] = [];
    const list = built.header.games.map(([id, date, homeId, awayId, excluded]) => ({
      id,
      date,
      homeId,
      awayId,
      excluded,
    }));
    for (const g of list.filter((x) => x.excluded)) {
      const official = await fromRotation(g.id, events.plays(g.id) ?? undefined);
      const problem = official
        ? stintProblem(official.stints, lines.get(g.id) ?? [], finals.get(g.id)!)
        : 'no usable rotation';
      if (!official || problem) {
        left.push(`${g.id}: ${g.excluded}; rotation: ${problem}`);
        continue;
      }
      g.excluded = null;
      const real = official.stints.filter(informative);
      added.push(...real);
      const c = entry.stintCoverage[scopeOfGame(g.id)!]!;
      c.verified++;
      c.excluded--;
      c.stints += real.length;
      if (official.retrievedAt > at) at = official.retrievedAt;
    }
    console.log(
      season,
      `${list.filter((x) => missing.has(x.id) && !x.excluded).length} of ${missing.size} filled`,
      left.join(' | '),
    );
    if (!added.length || !write) continue;
    const filled = missing.size - left.length;
    const bytes = encodeStints(season, list, names, [...built.stints, ...added]);
    entry.stints = { sha256: sha256(bytes), bytes: bytes.length };
    entry.sources = [
      ...entry.sources.filter((x) => !/gamerotation/.test(x.url)),
      rotationSource(filled, at),
    ];
    writeFileSync(join(dataDir, `${season}.stints`), bytes);
    writeFileSync(join(dataDir, `${season}.entry.json`), JSON.stringify(entry));
  }
  wanted.length = 0;
}

for (const season of wanted) {
  const started = Date.now();
  const year = Number(season.slice(0, 4));
  const current = season === latest;
  const used: Source[] = [];
  const box = archive.seasonGames(season).scopes;
  const names = new Map(
    archive.summary(season).players.map((p) => [p.playerId, p.name] as const),
  );

  // --- the games and box lines every event must agree with
  const games = new Map<string, ShotGame & { hs: number; as: number }>();
  const lines = new Map<
    string,
    (BoxShooting & { teamId: number; minutes: number | null })[]
  >();
  for (const scope of ['regular-season', 'playoffs'] as const) {
    const s = box[scope];
    if (!s) continue;
    for (const g of s.games)
      games.set(g[0], {
        id: g[0],
        date: g[1],
        homeId: g[2],
        awayId: g[3],
        hs: g[4],
        as: g[5],
      });
    for (const l of s.playerLines) {
      const line = l.slice(3) as (number | null)[];
      const list = lines.get(l[0]) ?? [];
      list.push({
        playerId: l[1],
        teamId: l[2],
        minutes: value(line, 'min'),
        freeThrows: value(line, 'ftm'),
        points: value(line, 'pts'),
        tally: [
          value(line, 'fgm') ?? 0,
          value(line, 'fga') ?? 0,
          value(line, 'fg3m') ?? 0,
          value(line, 'fg3a') ?? 0,
        ],
      });
      lines.set(l[0], list);
    }
  }
  const seasonPlayIns = playIns.filter((p) => p.season === season);
  if (seasonPlayIns.length) {
    for (const p of seasonPlayIns)
      games.set(p.gameId, {
        id: p.gameId,
        date: p.date,
        homeId: p.homeId,
        awayId: p.awayId,
        hs: p.homeScore,
        as: p.awayScore,
      });
    const log = await stats('leaguegamelog', {
      Counter: '0',
      DateFrom: '',
      DateTo: '',
      Direction: 'ASC',
      LeagueID: '00',
      PlayerOrTeam: 'P',
      Season: season,
      SeasonType: 'PlayIn',
      Sorter: 'DATE',
    });
    for (const r of resultSet(log.json, 'LeagueGameLog')) {
      const id = String(r.GAME_ID);
      const list = lines.get(id) ?? [];
      const n = (k: string) => Number(r[k] ?? 0);
      list.push({
        playerId: n('PLAYER_ID'),
        teamId: n('TEAM_ID'),
        minutes: n('MIN'),
        freeThrows: n('FTM'),
        points: n('PTS'),
        tally: [n('FGM'), n('FGA'), n('FG3M'), n('FG3A')],
      });
      lines.set(id, list);
      if (!names.has(n('PLAYER_ID'))) names.set(n('PLAYER_ID'), String(r.PLAYER_NAME));
    }
  }

  // --- raw shots
  const pool = new Pool();
  const chart: ReturnType<typeof shotFrom>[] = [];
  const fromNba = async (type: string, fresh: boolean) => {
    const r = await stats('shotchartdetail', shotParams(season, type), fresh);
    for (const row of resultSet(r.json, 'Shot_Chart_Detail')) chart.push(shotFrom(row));
    used.push({
      name: `NBA.com shot chart, ${season} ${type}`,
      url: 'https://stats.nba.com/stats/shotchartdetail',
      sha256: sha256(JSON.stringify(r.json)),
      retrievedAt: r.retrievedAt,
    });
  };
  if (current) {
    await fromNba('Regular Season', argv.includes('--fresh'));
    if (box.playoffs?.games.length) await fromNba('Playoffs', argv.includes('--fresh'));
  } else
    for (const part of ['', 'po_']) {
      const name = `shotdetail_${part}${year}.tar.xz`;
      const got = await download(
        name,
        `https://raw.githubusercontent.com/shufinskiy/nba_data/${PLAYS_COMMIT}/datasets/${name}`,
      );
      if (!got) throw new Error(`Missing ${name}`);
      used.push(got.source);
      for await (const row of tarCsv(got.file, SHOT_COLUMNS)) {
        const shot = shotFrom(row);
        for (const k of ['gameId', 'action', 'date', 'name'] as const)
          shot[k] = pool.keep(shot[k]);
        for (const k of ['zone', 'area', 'range'] as const)
          if (shot[k] !== null) shot[k] = pool.keep(shot[k]);
        chart.push(shot);
      }
    }
  if (seasonPlayIns.length) await fromNba('PlayIn', false);

  // --- raw plays: each game is reduced to its rows and its field-goal attempts as it is read
  const playRows = new Map<string, PlayRow[]>();
  const playShots = new Map<string, RawShot[]>();
  const settle = (id: string, list: Action[]) => {
    if (playRows.has(id)) throw new Error(`Game ${id} appears twice in the plays.`);
    list.sort((a, b) => Number(a.actionId) - Number(b.actionId));
    const rows = readV3Actions(list);
    for (const r of rows) {
      r.description = pool.keep(r.description);
      if (r.player !== null) r.player = pool.keep(r.player);
      if (r.playerId !== null) r.playerId = pool.keep(r.playerId);
    }
    playRows.set(id, rows);
    const shots = shotsFromPlays(id, list);
    for (const x of shots) x.action = pool.keep(x.action);
    playShots.set(id, shots);
  };
  if (!current)
    for (const part of ['', 'po_']) {
      const name = `nbastatsv3_${part}${year}.tar.xz`;
      const got = await download(
        name,
        `https://raw.githubusercontent.com/shufinskiy/nba_data/${PLAYS_COMMIT}/datasets/${name}`,
      );
      if (!got) throw new Error(`Missing ${name}`);
      used.push(got.source);
      let id = '';
      let list: Action[] = [];
      for await (const row of tarCsv(got.file, PLAY_COLUMNS)) {
        const next = gameIdOf(row.gameId!);
        if (next !== id) {
          if (list.length) settle(id, list);
          id = pool.keep(next);
          list = [];
        }
        list.push(Object.assign(row, { personId: Number(row.personId) }) as Action);
      }
      if (list.length) settle(id, list);
    }
  const single = [...games.keys()].filter((id) => !playRows.has(id));
  if (single.length) {
    let at = '';
    const queue = [...single];
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
          const r = await stats('playbyplayv3', {
            EndPeriod: '0',
            GameID: id,
            StartPeriod: '0',
          });
          if (r.retrievedAt > at) at = r.retrievedAt;
          const list =
            (r.json as { game?: { actions?: Action[] } }).game?.actions ?? [];
          if (list.length) settle(id, list);
        }
      }),
    );
    used.push({
      name: `NBA.com play-by-play, ${single.length} games`,
      url: 'https://stats.nba.com/stats/playbyplayv3',
      sha256: null,
      retrievedAt: at,
    });
  }

  // A few games are cut short in the compiled files. Ask NBA.com for those again, and use its
  // answer only when it reaches the official final score.
  const finish = (rows: PlayRow[]) => {
    for (let i = rows.length - 1; i >= 0; i--)
      if (rows[i]!.score) return rows[i]!.score!;
    return [0, 0];
  };
  const short = [...games.values()].filter((g) => {
    const rows = playRows.get(g.id);
    if (!rows) return false;
    const [h, a] = finish(rows);
    return h !== g.hs || a !== g.as;
  });
  let repaired = 0;
  for (const g of short) {
    const r = await stats('playbyplayv3', {
      EndPeriod: '0',
      GameID: g.id,
      StartPeriod: '0',
    });
    const list = (r.json as { game?: { actions?: Action[] } }).game?.actions ?? [];
    const [h, a] = finish(readV3Actions(list));
    if (h !== g.hs || a !== g.as) continue;
    playRows.delete(g.id);
    settle(g.id, list);
    repaired++;
  }

  // --- shots: reconcile game by game
  const convention = rimConvention(chart);
  const zones = new Map<string, RawShot>();
  const byGame = new Map<string, RawShot[]>();
  const seen = new Set<string>();
  const duplicates = new Map<string, number>();
  let outside = 0;
  for (const s of chart) {
    const g = games.get(s.gameId);
    if (!g) {
      outside++;
      continue;
    }
    if (
      s.date !== g.date.replaceAll('-', '') ||
      ![g.homeId, g.awayId].includes(s.teamId)
    )
      throw new Error(`Shot ${s.gameId}:${s.eventId} does not belong to its game.`);
    const key = `${s.gameId}:${s.eventId}`;
    if (seen.has(key)) {
      duplicates.set(s.gameId, (duplicates.get(s.gameId) ?? 0) + 1);
      continue;
    }
    seen.add(key);
    if (!names.has(s.playerId)) names.set(s.playerId, s.name);
    const list = byGame.get(s.gameId) ?? [];
    list.push(s);
    byGame.set(s.gameId, list);
    zones.set(`${s.x}:${s.y}:${s.three}`, s);
  }
  const rows: ShotRow[] = [];
  const disputes: EventSeason['shotDisputes'] = [];
  const shotCoverage: EventSeason['shotCoverage'] = {};
  for (const [id, g] of games) {
    const scope = scopeOfGame(id)!;
    const c = (shotCoverage[scope] ??= {
      eligible: 0,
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
      duplicates: 0,
      zones: SHOT_ZONES.map(() => [0, 0] as [number, number]),
      from: g.date,
      to: g.date,
    });
    c.eligible++;
    c.duplicates += duplicates.get(id) ?? 0;
    if (g.date < c.from) c.from = g.date;
    if (g.date > c.to) c.to = g.date;
    const own = byGame.get(id) ?? [];
    if (own.length) c.withShots++;
    const plays = playShots.get(id) ?? [];
    const result = reconcileGame(own, plays, lines.get(id) ?? [], (x, y, three) =>
      zones.get(`${x}:${y}:${three}`),
    );
    const sums = (lines.get(id) ?? []).every(
      (l) =>
        l.points === null ||
        l.freeThrows === null ||
        l.points === 2 * l.tally[0] + l.tally[2] + l.freeThrows,
    );
    if (result.status === 'disputed' || !sums)
      disputes.push({
        gameId: id,
        detail:
          result.detail ??
          'Box score points do not equal field goals plus free throws.',
      });
    else {
      c.reconciled++;
      if (result.status === 'corrected') c.corrected++;
    }
    const measured = new Map(plays.map((p) => [p.eventId, p.distance]));
    for (const { shot, recovered } of result.shots) {
      const row = placeShot(
        shot,
        shot.teamId === g.homeId,
        convention,
        recovered,
        measured.get(shot.eventId) ?? null,
      );
      rows.push(row);
      c.attempts++;
      if (row.made) c.makes++;
      if (row.three) c.threes++;
      if (row.three && row.made) c.threeMakes++;
      if (row.recovered) c.recovered++;
      if (row.position === POSITION.located) c.located++;
      else if (row.position === POSITION.rim) c.atRim++;
      else c.unlocated++;
      const z = row.zone ? SHOT_ZONES.indexOf(row.zone) : -1;
      if (z >= 0) {
        c.zones[z]![0]++;
        if (row.made) c.zones[z]![1]++;
      }
    }
  }
  const gameList: ShotGame[] = [...games.values()]
    .map(({ id, date, homeId, awayId }) => ({ id, date, homeId, awayId }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const shotBytes = encodeShots(season, gameList, names, rows);

  // --- plays
  const playCoverage: EventSeason['playCoverage'] = {};
  const playIssues: EventSeason['playIssues'] = [];
  for (const [id, g] of games) {
    const scope = scopeOfGame(id)!;
    const c = (playCoverage[scope] ??= {
      eligible: 0,
      withPlays: 0,
      finalMatches: 0,
      events: 0,
    });
    c.eligible++;
    const raw = playRows.get(id);
    if (!raw?.length) {
      playIssues.push({
        gameId: id,
        detail: 'NBA.com publishes no play-by-play',
      });
      continue;
    }
    c.withPlays++;
    c.events += raw.length;
    const { events, corrections } = toEvents(raw);
    const { periodScores } = analyse(events, corrections);
    const end = events.at(-1)!;
    const periods = Math.max(...events.map((e) => e.period));
    if (end.home !== g.hs || end.away !== g.as)
      playIssues.push({
        gameId: id,
        detail: `Plays end ${end.home}-${end.away}; the final was ${g.hs}-${g.as}`,
      });
    else if (periods < 4 || periodScores.length !== periods)
      playIssues.push({
        gameId: id,
        detail: `Only ${periodScores.length} periods recorded`,
      });
    else c.finalMatches++;
  }
  const playBytes = argv.includes('--skip-plays')
    ? null
    : encodePlays(season, playRows);

  // --- lineup stints
  let stintBytes: Buffer | null = null;
  const stintCoverage: EventSeason['stintCoverage'] = {};
  const reasons: Record<string, number> = {};
  if (!argv.includes('--skip-stints')) {
    const { parquetReadObjects, asyncBufferFromFile } = await import('hyparquet');
    const { compressors } = await import('hyparquet-compressors');
    const stints = new Map<string, Stint[]>();
    for (const type of ['regular', 'playoffs']) {
      const name = `lineup_stats_${type}_${year + 1}.parquet`;
      const got = await download(
        name,
        `https://github.com/ramirobentes/nba_data/releases/download/lineup_stats/${name}`,
      );
      if (!got) continue;
      used.push(got.source);
      const five = (v: unknown) =>
        String(v)
          .split(', ')
          .map((p) => Number(p.split(' ')[0]))
          .sort((a, b) => a - b);
      for (const r of await parquetReadObjects({
        file: await asyncBufferFromFile(got.file),
        compressors,
      })) {
        if (r.location_team !== 'home') continue;
        const id = String(r.game_id);
        const list = stints.get(id) ?? [];
        const start = Math.round(Number(r.secs_game_start) * 10);
        list.push({
          gameId: id,
          period: Number(r.period),
          start,
          tenths: Math.round(Number(r.secs_game_end) * 10) - start,
          home: five(r.lineup_team),
          away: five(r.lineup_opp),
          homePoints: Number(r.pts_team),
          awayPoints: Number(r.pts_opp),
          homePossessions: Number(r.poss_team),
          awayPossessions: Number(r.poss_opp),
        });
        stints.set(id, list);
      }
    }
    const verified: Stint[] = [];
    let rotations = 0,
      rotationAt = '';
    const stintGames = [];
    for (const g of gameList) {
      const scope = scopeOfGame(g.id)!;
      const c = (stintCoverage[scope] ??= {
        eligible: 0,
        verified: 0,
        excluded: 0,
        stints: 0,
      });
      c.eligible++;
      let own = stints.get(g.id) ?? [];
      const full = games.get(g.id)!;
      const boxLines = (lines.get(g.id) ?? []).map((l) => ({
        playerId: l.playerId,
        teamIsHome: l.teamId === g.homeId,
        minutes: l.minutes,
      }));
      const final = [full.hs, full.as] as const;
      let problem = stintProblem(own, boxLines, final);
      if (problem) {
        const official = await fromRotation(g.id, playRows.get(g.id));
        if (official && !stintProblem(official.stints, boxLines, final)) {
          own = official.stints;
          problem = null;
          rotations++;
          if (official.retrievedAt > rotationAt) rotationAt = official.retrievedAt;
        }
      }
      stintGames.push({ ...g, excluded: problem });
      if (problem) {
        c.excluded++;
        reasons[problem] = (reasons[problem] ?? 0) + 1;
        continue;
      }
      c.verified++;
      // A zero-length stint with no points or possessions carries no information.
      const real = own.filter(informative);
      c.stints += real.length;
      verified.push(...real);
    }
    if (rotations) used.push(rotationSource(rotations, rotationAt));
    if (verified.length) stintBytes = encodeStints(season, stintGames, names, verified);
  }

  const file = (b: Buffer) => ({ sha256: sha256(b), bytes: b.length });
  const entry: EventSeason = {
    season,
    shots: file(shotBytes),
    plays: playBytes ? file(playBytes) : { sha256: '0'.repeat(64), bytes: 0 },
    stints: stintBytes ? file(stintBytes) : null,
    shotCoverage,
    playCoverage,
    stintCoverage,
    shotDisputes: disputes,
    playIssues,
    rimConvention: [...convention].sort(),
    sources: used,
  };
  console.log(
    JSON.stringify({
      season,
      seconds: Math.round((Date.now() - started) / 1000),
      outside,
      short: `${repaired}/${short.length} repaired`,
      bytes: [shotBytes.length, playBytes?.length ?? 0, stintBytes?.length ?? 0],
      shots: Object.fromEntries(
        EVENT_SCOPES.flatMap((s) => {
          const c = shotCoverage[s];
          return c
            ? [
                [
                  s,
                  `${c.reconciled}/${c.eligible} games (${c.corrected} corrected), ${c.attempts} att, ${c.located} located, ${c.atRim} rim, ${c.unlocated} unknown, ${c.recovered} recovered, ${c.duplicates} dup`,
                ],
              ]
            : [];
        }),
      ),
      plays: playCoverage,
      stints: stintCoverage,
      reasons,
      disputes: disputes.slice(0, 3),
      playIssues: playIssues.slice(0, 3),
      issueCounts: [disputes.length, playIssues.length],
    }),
  );
  if (!write) continue;
  if (!playBytes || (!stintBytes && !argv.includes('--allow-no-stints')))
    throw new Error('A written season needs plays and stints.');
  mkdirSync(dataDir, { recursive: true });
  const put = (name: string, bytes: Buffer) => {
    writeFileSync(join(dataDir, `${name}.part`), bytes);
    renameSync(join(dataDir, `${name}.part`), join(dataDir, name));
  };
  put(`${season}.shots`, shotBytes);
  put(`${season}.plays`, playBytes);
  if (stintBytes) put(`${season}.stints`, stintBytes);
  // Each season writes its own fragment, so several builders can run side by side.
  put(`${season}.entry.json`, Buffer.from(JSON.stringify(entry)));
}

if (argv.includes('--index')) {
  const { readdirSync, unlinkSync } = await import('node:fs');
  const prior: EventManifest = existsSync(manifestFile)
    ? EventManifestSchema.parse(JSON.parse(readFileSync(manifestFile, 'utf8')))
    : { kind: 'nba-event-archive', version: 1, seasons: [] };
  const fragments = readdirSync(dataDir).filter((n) => n.endsWith('.entry.json'));
  const next = new Map(prior.seasons.map((s) => [s.season, s]));
  for (const name of fragments) {
    const entry = JSON.parse(readFileSync(join(dataDir, name), 'utf8')) as EventSeason;
    next.set(entry.season, entry);
  }
  function* tables() {
    for (const s of [...next.keys()].sort())
      yield new ShotTable(readFileSync(join(dataDir, `${s}.shots`)));
  }
  const players = packPlayerIndex(indexPlayers(tables()));
  writeFileSync(join(dataDir, 'players.index'), players);
  const manifest = EventManifestSchema.parse({
    ...prior,
    players: { sha256: sha256(players), bytes: players.length },
    seasons: [...next.values()].sort((a, b) => a.season.localeCompare(b.season)),
  });
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 1) + '\n');
  for (const name of fragments) unlinkSync(join(dataDir, name));
  console.log(`Indexed ${manifest.seasons.length} seasons.`);
}
