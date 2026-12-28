// Adds the newest finished games to a refreshed season's shots, plays and lineups:
//   node refresh-events.js --slot <season-slot folder> [--prior <folder>] [--limit 40]
// Writes <slot>/events. NBA.com is asked for each new game once: shot chart, plays, rotation.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EventArchive } from '../features/event-archive/event-archive.js';
import { scopeOfGame } from '../features/event-archive/event-manifest.js';
import { shotParams } from '../features/event-archive/nba-rows.js';
import {
  checkUpdate,
  gamesToFetch,
  updateSeason,
  type GameSources,
  type UpdateGame,
} from '../features/event-archive/season-update.js';
import { LeagueArchive, value } from '../features/league/league-archive.js';
import { createNbaStatsHttpClient } from '../features/players/nba-stats/nba-stats-http-client.js';

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const at = argv.indexOf(name);
  return at < 0 ? undefined : argv[at + 1];
};
const slot = resolve(flag('--slot') ?? '');
const prior = flag('--prior');
const limit = Number(flag('--limit') ?? 40);
if (!flag('--slot') || !Number.isInteger(limit) || limit < 1)
  throw new Error('Name a season slot and a positive limit.');
const folder = (path: string) => pathToFileURL(resolve(path) + sep);

const league = new LeagueArchive(folder(slot));
const season = league.seasons[0]!;
const committed = new EventArchive();
let base = committed;
if (prior && existsSync(join(prior, 'index.json'))) {
  const update = new EventArchive(folder(prior));
  if (update.entry(season)) base = new EventArchive(undefined, update);
}

const games: UpdateGame[] = [];
for (const scope of ['regular-season', 'playoffs'] as const) {
  const data = league.seasonGames(season).scopes[scope];
  if (!data) continue;
  const byId = new Map<string, UpdateGame>();
  for (const [id, date, homeId, awayId, homeScore, awayScore] of data.games) {
    const g = { id, date, homeId, awayId, homeScore, awayScore, lines: [] };
    byId.set(id, g);
    games.push(g);
  }
  for (const l of data.playerLines) {
    const line = l.slice(3) as (number | null)[];
    byId.get(l[0])!.lines.push({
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
  }
}
const names = new Map(league.summary(season).players.map((p) => [p.playerId, p.name]));
const wanted = gamesToFetch(base, season, games);
const client = createNbaStatsHttpClient({ timeoutMs: 20_000 });
const fetched = new Map<string, GameSources>();
let failures = 0;
for (const id of wanted.slice(0, limit)) {
  // A source that has stopped answering is not asked again for every remaining game.
  if (failures >= 3) break;
  try {
    const type = scopeOfGame(id) === 'playoffs' ? 'Playoffs' : 'Regular Season';
    const chart = await client.fetchEndpoint(
      'shotchartdetail',
      shotParams(season, type, id),
    );
    const plays = await client.fetchEndpoint('playbyplayv3', {
      EndPeriod: '0',
      GameID: id,
      StartPeriod: '0',
    });
    const rotation = await client
      .fetchEndpoint('gamerotation', { GameID: id, LeagueID: '00' })
      .catch(() => null);
    fetched.set(id, { chart, plays, rotation, retrievedAt: new Date().toISOString() });
    failures = 0;
    await new Promise((r) => setTimeout(r, 400));
  } catch (error) {
    failures++;
    console.warn('No shot data for', id, error instanceof Error ? error.message : '');
  }
}
if (!fetched.size && base === committed) {
  console.log(`Shots, plays and lineups: nothing new for ${season}.`);
} else {
  const { files, added } = updateSeason(base, committed, season, games, names, fetched);
  const out = join(slot, 'events');
  mkdirSync(out, { recursive: true });
  try {
    for (const [name, bytes] of files) writeFileSync(join(out, name), bytes);
    checkUpdate(base, new EventArchive(folder(out)), season);
  } catch (error) {
    rmSync(out, { recursive: true, force: true });
    throw error;
  }
  console.log(
    `Shots, plays and lineups: ${added.length} of ${wanted.length} waiting games added for ${season}.`,
  );
}
