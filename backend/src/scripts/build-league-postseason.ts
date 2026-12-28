// Opt-in build of the league archive's postseason extras from NBA.com Stats.
//
//   npx tsx backend/src/scripts/build-league-postseason.ts [--delay 350] [--cache dir] [--write]
//
// Period scores: boxscoresummaryv3 for every archived playoff game. A game is kept only when both
// team IDs match the archive and each side's periods add up to the archived final score.
// Play-in games: leaguegamelog (SeasonType=PlayIn), 2019-20 on, both team rows paired.
// Arena names in the same response are today's names for old buildings, so they are not stored.
// Two serial lanes with a pause each; responses are cached on disk, so an interrupted run resumes.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createNbaStatsHttpClient } from '../features/players/nba-stats/nba-stats-http-client.js';
import { LeagueArchive } from '../features/league/league-archive.js';
import {
  ExtrasIndexSchema,
  PostseasonExtrasSchema,
  type PostseasonExtras,
} from '../features/league/league-extras-data.js';

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const write = argv.includes('--write');
const delayMs = Number(flag('--delay') ?? 350);
const LANES = 2;
const cacheDir = resolve(flag('--cache') ?? join(tmpdir(), 'nba-league-archive-cache'));
const dataDir = fileURLToPath(
  new URL('../../../backend/src/features/league/data/', import.meta.url),
);
mkdirSync(cacheDir, { recursive: true });
const client = createNbaStatsHttpClient({ timeoutMs: 20_000 });
const sha256 = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const retrieved: string[] = [];

async function stats(endpoint: string, params: Record<string, string>) {
  const key = sha256(endpoint + JSON.stringify(params)).slice(0, 24);
  const file = join(cacheDir, `${endpoint}-${key}.json`);
  if (existsSync(file)) {
    const body = JSON.parse(readFileSync(file, 'utf8')) as {
      retrievedAt: string;
      json: unknown;
    };
    retrieved.push(body.retrievedAt);
    return body.json;
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const json = await client.fetchEndpoint(endpoint, params);
      const retrievedAt = new Date().toISOString();
      writeFileSync(file, JSON.stringify({ retrievedAt, json }));
      retrieved.push(retrievedAt);
      await pause(delayMs);
      return json;
    } catch (error) {
      if (attempt >= 4) throw error;
      await pause(attempt * 5_000);
    }
  }
}

const archive = new LeagueArchive();
type Game = {
  season: string;
  id: string;
  home: number;
  away: number;
  hs: number;
  as: number;
};
const games: Game[] = [];
const playIn: PostseasonExtras['playIn'] = [];

for (const season of archive.seasons) {
  for (const g of archive.seasonGames(season).scopes.playoffs?.games ?? [])
    games.push({ season, id: g[0], home: g[2], away: g[3], hs: g[4], as: g[5] });
  if (season < '2019-20') continue;
  const raw = (await stats('leaguegamelog', {
    Counter: '0',
    DateFrom: '',
    DateTo: '',
    Direction: 'ASC',
    LeagueID: '00',
    PlayerOrTeam: 'T',
    Season: season,
    SeasonType: 'PlayIn',
    Sorter: 'DATE',
  })) as { resultSets: { headers: string[]; rowSet: unknown[][] }[] };
  const set = raw.resultSets[0]!;
  const byGame = new Map<string, Record<string, unknown>[]>();
  for (const row of set.rowSet) {
    const r = Object.fromEntries(set.headers.map((h, i) => [h, row[i]]));
    const id = String(r.GAME_ID);
    byGame.set(id, [...(byGame.get(id) ?? []), r]);
  }
  for (const [id, rows] of byGame) {
    const home = rows.find((r) => String(r.MATCHUP).includes(' vs. '));
    const away = rows.find((r) => String(r.MATCHUP).includes(' @ '));
    if (!/^005\d{7}$/.test(id) || rows.length !== 2 || !home || !away)
      throw new Error(`Unpaired play-in game ${id}`);
    const game = {
      season,
      gameId: id,
      date: String(home.GAME_DATE),
      homeId: Number(home.TEAM_ID),
      awayId: Number(away.TEAM_ID),
      homeScore: Number(home.PTS),
      awayScore: Number(away.PTS),
    };
    if ((home.WL === 'W') !== game.homeScore > game.awayScore)
      throw new Error(`Play-in result does not match its score: ${id}`);
    playIn.push(game);
    games.push({
      season,
      id,
      home: game.homeId,
      away: game.awayId,
      hs: game.homeScore,
      as: game.awayScore,
    });
  }
}

interface SummaryTeam {
  teamId?: number;
  periods?: { period: number; score: number }[];
}
const periods: PostseasonExtras['periods'] = {};
const rejected: PostseasonExtras['rejected'] = [];
let next = 0;
async function lane() {
  while (next < games.length) {
    const at = next++;
    const g = games[at]!;
    let reason: string | null = null;
    try {
      const raw = (await stats('boxscoresummaryv3', {
        GameID: g.id,
        LeagueID: '00',
      })) as {
        boxScoreSummary?: { homeTeam?: SummaryTeam; awayTeam?: SummaryTeam };
      };
      const home = raw.boxScoreSummary?.homeTeam;
      const away = raw.boxScoreSummary?.awayTeam;
      let h = home?.periods ?? [];
      let a = away?.periods ?? [];
      const sum = (p: { score: number }[]) => p.reduce((t, x) => t + x.score, 0);
      // Two 1984 responses carry an overtime column for a game decided in regulation: the four
      // quarters alone already give the final score, so nothing after them was played.
      const [h4, a4] = [h.slice(0, 4), a.slice(0, 4)];
      if (g.hs !== g.as && sum(h4) === g.hs && sum(a4) === g.as) [h, a] = [h4, a4];
      const ordered = [h, a].every((p) => p.every((x, i) => x.period === i + 1));
      if (home?.teamId !== g.home || away?.teamId !== g.away)
        reason = 'Team IDs differ.';
      else if (h.length < 4 || h.length !== a.length || !ordered)
        reason = 'Period scores are missing.';
      else if (sum(h) !== g.hs || sum(a) !== g.as)
        reason = `Periods add up to ${sum(h)}-${sum(a)}, not the final ${g.hs}-${g.as}.`;
      else periods[g.id] = h.map((x, i) => [x.score, a[i]!.score]);
    } catch (error) {
      reason = `Request failed: ${error instanceof Error ? error.message : 'unknown'}`;
    }
    if (reason) rejected.push({ gameId: g.id, season: g.season, reason });
    if (at % 200 === 0)
      console.log(`${at}/${games.length}, rejected ${rejected.length}`);
  }
}
await Promise.all(Array.from({ length: LANES }, lane));

const sorted = Object.fromEntries(
  Object.entries(periods).sort(([a], [b]) => a.localeCompare(b)),
);
retrieved.sort();
const data = PostseasonExtrasSchema.parse({
  kind: 'nba-stats-postseason-extras',
  version: 1,
  retrievedFrom: retrieved[0],
  retrievedAt: retrieved.at(-1),
  playIn: playIn.sort((a, b) => a.gameId.localeCompare(b.gameId)),
  periods: sorted,
  rejected: rejected.sort((a, b) => a.gameId.localeCompare(b.gameId)),
});
console.log(
  `${Object.keys(sorted).length} of ${games.length} games have verified period scores; ${playIn.length} play-in games; ${rejected.length} rejected.`,
);
for (const r of data.rejected) console.log(`${r.season} ${r.gameId} ${r.reason}`);
if (write) {
  const bytes = gzipSync(JSON.stringify(data), { level: 9 });
  writeFileSync(join(dataDir, 'postseason.json.gz'), bytes);
  const indexFile = join(dataDir, 'extras-index.json');
  const index = ExtrasIndexSchema.parse(JSON.parse(readFileSync(indexFile, 'utf8')));
  index.postseasonSha256 = sha256(bytes);
  writeFileSync(indexFile, JSON.stringify(index, null, 1) + '\n');
  console.log(`Wrote postseason.json.gz (${bytes.length} bytes).`);
}
