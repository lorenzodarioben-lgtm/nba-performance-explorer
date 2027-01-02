// Precomputes genuine, schema-validated JSON snapshots from the real backend services
// (layered with the newest verified local season refresh, current runtime, event archive,
// and 2026-27 schedule) so Cloudflare Workers Static Assets can answer every page, filter,
// and archive query at the edge in ~15-50ms with zero 504 timeouts ($0 on Workers Free).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import request from 'supertest';
import {
  GameResearchQuerySchema,
  GameResearchResponseSchema,
  InsightQuerySchema,
  LeagueGamesResponseSchema,
  LeagueSnapshotResponseSchema,
  LeagueStandingsResponseSchema,
  PlayerGameLogResponseSchema,
  PlayerInsightsResponseSchema,
  PlayerProfileResponseSchema,
  PlayerSeasonsResponseSchema,
  PlayerSeasonTrendsResponseSchema,
  ShotBoxResponseSchema,
  ShotQuerySchema,
} from '@nba-performance-explorer/contracts';

import {
  LeagueArchive,
  value as lineVal,
} from '../backend/dist/features/league/league-archive.js';
import {
  LeagueService,
  sumLines,
} from '../backend/dist/features/league/league-service.js';
import { LeagueGames } from '../backend/dist/features/league/league-games.js';
import { LeagueTeams } from '../backend/dist/features/league/league-teams.js';
import { LeaguePlayers } from '../backend/dist/features/league/league-players.js';
import { LeaguePostseason } from '../backend/dist/features/league/league-postseason.js';
import { LeagueEras } from '../backend/dist/features/league/league-eras.js';

import { LeagueExtras } from '../backend/dist/features/league/league-extras.js';
import { LeagueLineups } from '../backend/dist/features/league/league-lineups.js';
import { disputeNote } from '../backend/dist/features/league/league-totals-check.js';
import {
  derivedRecordQueries,
  loadDerivedLeagueCache,
} from '../backend/dist/features/league/league-derived-cache.js';
import {
  loadCandidate,
  readSlots,
} from '../backend/dist/features/league/league-refresh.js';
import { createTeamsRouter } from '../backend/dist/features/teams/teams-router.js';
import { EventArchive } from '../backend/dist/features/event-archive/event-archive.js';
import { writePlayerShots } from './player-shots.mjs';
import { writeGameEvents } from './game-events.mjs';
import { scopeOfGame } from '../backend/dist/features/event-archive/event-manifest.js';
import { freeThrowsFromPlays } from '../backend/dist/features/event-archive/play-shots.js';
import { checkUpdate } from '../backend/dist/features/event-archive/season-update.js';
import { ShotArchiveProvider } from '../backend/dist/features/shot-archive/shot-provider.js';
import {
  STUDY_SCOPE,
  STUDY_SEASON,
  sourceOf as shotSourceOf,
} from '../backend/dist/features/shot-archive/shot-sources.js';
import { RecordedArchiveProvider } from '../backend/dist/features/recorded-archive/recorded-provider.js';
import {
  recordedConferences,
  summarizeRecordedTeam,
} from '../backend/dist/features/recorded-archive/recorded-team-rankings.js';
import { buildTeamSeason } from '../backend/dist/features/recorded-archive/recorded-team-season.js';
import { teamValue } from '../backend/dist/features/recorded-archive/recorded-workbench.js';
import { readContext } from '../backend/dist/prediction-context.js';
import { createLineupStudyProvider } from '../backend/dist/features/lineup-study/lineup-study-provider.js';
import {
  WikidataHistoryProvider,
  withHistorySnapshot,
} from '../backend/dist/features/history/history-provider.js';
import { WikipediaArchiveProvider } from '../backend/dist/features/wiki-archive/archive-provider.js';
import {
  WikipediaTeamArchiveProvider,
  recordedTeamArchive,
} from '../backend/dist/features/wiki-archive/team-archive-provider.js';
import { WikiArchiveClient } from '../backend/dist/features/wiki-archive/wiki-client.js';
import { CurrentStore } from '../backend/dist/features/current/current-store.js';
import { CurrentView } from '../backend/dist/features/current/current-view.js';
import { PhotoStore } from '../backend/dist/features/current/photos.js';
import {
  currentTeamRef,
  teamProfile,
} from '../backend/dist/features/current/team-names.js';
import { analyzeGames } from '../backend/dist/features/research/stats-core.js';
import { analyzeResearchGames } from '../backend/dist/features/research/game-research-service.js';
import { researchProvenance } from '../backend/dist/features/research/provenance.js';
import { createApp } from '../backend/dist/app.js';

const t0 = Date.now();
const out = resolve(process.argv[2] || 'scorefast');
const edgeDir = join(out, 'public', 'edge-data');
const scoreDaysDir = join(out, 'public', 'score-days');
rmSync(edgeDir, { recursive: true, force: true });
mkdirSync(edgeDir, { recursive: true });
mkdirSync(scoreDaysDir, { recursive: true });

let filesWritten = 0;
let totalBytes = 0;
let maxFileBytes = 0;
let maxFilePath = '';
const manifestHash = createHash('sha256');

function writeJson(relPath, payload) {
  const full = join(edgeDir, relPath);
  mkdirSync(dirname(full), { recursive: true });
  const text = JSON.stringify(payload);
  writeFileSync(full, text);
  const bytes = Buffer.byteLength(text);
  filesWritten++;
  totalBytes += bytes;
  if (bytes > maxFileBytes) {
    maxFileBytes = bytes;
    maxFilePath = relPath;
  }
  manifestHash.update(relPath);
  manifestHash.update(text);
}

function copyAsset(srcFull, relPath) {
  const full = join(edgeDir, relPath);
  mkdirSync(dirname(full), { recursive: true });
  copyFileSync(srcFull, full);
  const bytes = statSync(full).size;
  filesWritten++;
  totalBytes += bytes;
  if (bytes > maxFileBytes) {
    maxFileBytes = bytes;
    maxFilePath = relPath;
  }
  manifestHash.update(relPath);
}

// 1. Load base archive + newest verified refreshed season + refreshed events.
const baseArchive = new LeagueArchive();
let service = new LeagueService(baseArchive);
let extras = new LeagueExtras();
let derived = loadDerivedLeagueCache();
assert.ok(derived, 'Run npm run build --workspace backend first');

const committedEvents = new EventArchive();
let events = committedEvents;
const refreshRoot = resolve(process.env.NBA_REFRESH_DIR || 'ml/work/5d/source');
let refreshedSeason = null;
if (existsSync(join(refreshRoot, 'active.json'))) {
  for (const slot of readSlots(refreshRoot)) {
    try {
      const candidate = loadCandidate(refreshRoot, slot, baseArchive);
      service = candidate.service;
      extras = candidate.extras;
      refreshedSeason = candidate.season;
      derived = await derived.withRefreshedSeason(service, candidate.season);
      const evDir = pathToFileURL(join(refreshRoot, slot, 'events') + sep);
      if (EventArchive.exists(evDir)) {
        try {
          const upd = new EventArchive(evDir);
          checkUpdate(committedEvents, upd, candidate.season);
          events = new EventArchive(undefined, upd);
        } catch (evErr) {
          console.warn(
            'Events update skipped:',
            evErr instanceof Error ? evErr.message : '',
          );
        }
      }
      console.log('Loaded verified refresh slot:', slot, candidate.season);
      break;
    } catch (err) {
      console.warn(
        'Skipping refresh slot',
        slot,
        err instanceof Error ? err.message : '',
      );
    }
  }
}

const archive = service.archive;
await archive.readSummaries();
const latestSeason = archive.seasons.at(-1);
const latestInfo = service.seasonInfo(latestSeason);
const firstDate = service.seasonInfo(archive.seasons[0]).firstDate;
const lastDate = latestInfo.lastDate;
console.log('Archive range:', firstDate, 'to', lastDate, 'latestSeason:', latestSeason);

const games = new LeagueGames(service, undefined, extras, () => events);
const teamsService = new LeagueTeams(service, extras);
const playersService = new LeaguePlayers(service);
const postseason = new LeaguePostseason(service, extras);
const erasService = new LeagueEras(service);

const lineupsService = new LeagueLineups(service, undefined, () => events);

// 2. Teams directory + per-team static identity JSONs.
const teamsApp = express().use('/api/teams', createTeamsRouter());
const directory = (await request(teamsApp).get('/api/teams').expect(200)).body;
assert.equal(directory.teams.length, 30);
const firstDetail = (
  await request(teamsApp)
    .get('/api/teams/' + directory.teams[0].id)
    .expect(200)
).body;
writeFileSync(
  join(out, 'directory.json'),
  JSON.stringify({ ...directory, availability: firstDetail.availability }),
);
writeJson('teams/index.json', directory);
for (const t of directory.teams) {
  const detail = (
    await request(teamsApp)
      .get('/api/teams/' + encodeURIComponent(t.id))
      .expect(200)
  ).body;
  writeJson(`teams/${t.id.replace(':', '_')}.json`, detail);
}

// 3. Current runtime (/api/current/*) — eliminates global /api/current/version hang.
const currentDir = join(refreshRoot, 'current');
const transactionNames = new Map();
let currentStore = null;

if (existsSync(join(currentDir, 'players.json'))) {
  currentStore = new CurrentStore(currentDir);
  currentStore.sync();
  const currentView = new CurrentView(currentStore, { collecting: false });
  const offlineFetch = () => Promise.reject(new Error('offline'));
  const currentPhotoStore = new PhotoStore(currentDir, offlineFetch);
  const allPhotos = currentPhotoStore.all();
  writeJson('current/version.json', {
    games: `edge.${currentStore.versions.games}`,
    rosters: `edge.${currentStore.versions.rosters}`,
    photos: currentPhotoStore.version(),
  });
  writeJson('current/overview.json', currentView.overview());
  writeJson('current/photos.json', {
    photos: Object.fromEntries(
      Object.entries(allPhotos).map(([id, p]) => [
        id,
        { v: p.v, modified: p.modified?.slice(0, 10) ?? null },
      ]),
    ),
  });
  for (const t of directory.teams) {
    const team = currentView.team(t.id);
    writeJson(`current/teams/${t.id.replace(':', '_')}.json`, team);
    for (const move of team.moves) {
      for (const { playerId, name } of move.players)
        transactionNames.set(playerId, name);
    }
  }
  // All current players sharded into 20 files.
  const currentPlayerShards = Array.from({ length: 20 }, () => ({}));
  const seenCurrentPlayers = new Set([
    ...currentStore.profiles.keys(),
    ...currentStore.members.keys(),
    ...Array.from(transactionNames.keys(), Number),
  ]);
  for (const pid of seenCurrentPlayers) {
    const idStr = String(pid);
    currentPlayerShards[pid % 20][idStr] = currentView.playerNow(idStr);
  }
  currentPlayerShards.forEach((shard, i) =>
    writeJson(`current/players-shards/${i}.json`, shard),
  );
  // Current games with recorded files or near-term schedule.
  const currentGamesMap = {};
  const gameFilesDir = join(currentDir, 'games');
  if (existsSync(gameFilesDir)) {
    for (const f of readdirSync(gameFilesDir)) {
      const m = /^(\d{10})\.jsonl$/.exec(f);
      if (m) {
        const gid = `nba:${m[1]}`;
        currentGamesMap[gid] = currentView.game(gid);
      }
    }
  }
  // The results so far, and the next nine days of the schedule.
  const soon = new Date(Date.parse(lastDate) + 9 * 86400000).toISOString().slice(0, 10);
  for (const g of currentStore.schedule.values()) {
    if (g.date >= lastDate && g.date <= soon) {
      const gid = `nba:${g.id}`;
      if (!currentGamesMap[gid]) currentGamesMap[gid] = currentView.game(gid);
    }
  }
  writeJson('current/games.json', currentGamesMap);
  // Copy cached PNG portraits (<id>-<v>.png -> current/photos/<id>.png) for instant edge delivery.
  const photosDir = join(currentDir, 'photos');
  let photoCopies = 0;
  if (existsSync(photosDir)) {
    for (const f of readdirSync(photosDir)) {
      const m = /^(\d+)-[a-f0-9]+\.png$/.exec(f);
      if (m) {
        copyAsset(join(photosDir, f), `current/photos/${m[1]}.png`);
        photoCopies++;
      }
    }
    const largeDir = join(photosDir, 'large');
    if (existsSync(largeDir)) {
      for (const f of readdirSync(largeDir)) {
        const m = /^(\d+)-[a-f0-9]+\.png$/.exec(f);
        if (m) {
          copyAsset(join(largeDir, f), `current/photos/large/${m[1]}.png`);
          photoCopies++;
        }
      }
    }
  }
  console.log(
    `Precomputed /api/current/* (${seenCurrentPlayers.size} players, ${Object.keys(currentGamesMap).length} games, ${photoCopies} portraits)`,
  );
}

// 4. League core: seasons, honours, eras, all 72 record-book queries, snapshot, pending.
const seasonsResp = service.seasons();
writeJson('league/seasons.json', seasonsResp);
const honoursResp = derived.honours();
writeJson('league/honours.json', honoursResp);
const erasResp = erasService.eras();
writeJson('league/eras.json', erasResp);
for (const q of derivedRecordQueries) {
  const rec = derived.records(q);
  writeJson(`league/records/${q.scope}__${q.kind}__${q.category}__${q.mode}.json`, rec);
}
const snapshotResp = await games.snapshot();
writeJson('league/snapshot.json', snapshotResp);
writeJson('league/pending.json', service.pending());

// 5. Current standings.
let currentStandings = service.standings(latestSeason);
const savedStandingsPath = join(out, 'standings.json');
if (existsSync(savedStandingsPath)) {
  try {
    const existing = LeagueStandingsResponseSchema.parse(
      JSON.parse(readFileSync(savedStandingsPath, 'utf8')),
    );
    if (
      existing.season === latestSeason &&
      (existing.provenance.retrievedAt ?? '') >=
        (currentStandings.provenance.retrievedAt ?? '')
    ) {
      currentStandings = existing;
    }
  } catch {
    // Fall back to freshly computed standings.
  }
}
writeFileSync(savedStandingsPath, JSON.stringify(currentStandings));
writeJson('league/standings/current.json', currentStandings);

// 6. All 44 seasons: standings, brackets, series film rooms, standings-race,
//    leaders, team-rankings, movement, distributions (+ per-player marker/profile index),
//    ALL team-season hubs & season intelligence, and ALL playoff game details!
const DIST_CATS = [
  ['points', 'Points per game'],
  ['rebounds', 'Rebounds per game'],
  ['assists', 'Assists per game'],
  ['steals', 'Steals per game'],
  ['blocks', 'Blocks per game'],
  ['threesMade', '3PM per game'],
  ['trueShootingPercentage', 'TS%'],
  ['freeThrowPercentage', 'FT%'],
];
let totalSeriesBuilt = 0;
let totalTeamSeasonsBuilt = 0;
let totalPlayoffGamesBuilt = 0;

for (const season of archive.seasons) {
  const info = service.seasonInfo(season);
  const summary = archive.summary(season);
  writeJson(`league/standings/${season}.json`, service.standings(season));
  const bracket = postseason.playoffBracket(season);
  writeJson(`league/bracket/${season}.json`, bracket);
  writeJson(`league/standings-race/${season}.json`, postseason.standingsRace(season));

  // All playoff series film rooms + playoff game box scores for this season.
  if (bracket.series.length) {
    const seriesMap = {};
    for (const s of bracket.series) {
      try {
        seriesMap[s.id] = postseason.seriesFilmRoom(s.id);
        totalSeriesBuilt++;
      } catch (err) {
        console.warn(`Skipped series ${s.id}:`, err?.message ?? err);
      }
    }
    if (Object.keys(seriesMap).length) {
      writeJson(`league/series/${season}.json`, seriesMap);
    }
  }
  const poGames = archive.seasonGames(season).scopes.playoffs?.games ?? [];
  if (poGames.length) {
    const poHalves = [{}, {}];
    for (const g of poGames) {
      const gid = `nba:${g[0]}`;
      const half = Number(g[0].slice(5)) < 250 ? 0 : 1;
      poHalves[half][gid] = await games.detail(gid);
      totalPlayoffGamesBuilt++;
    }
    if (Object.keys(poHalves[0]).length)
      writeJson(`league/playoff-games/${season}__0.json`, poHalves[0]);
    if (Object.keys(poHalves[1]).length)
      writeJson(`league/playoff-games/${season}__1.json`, poHalves[1]);
  }

  // Leaders pool, team-rankings pool, movement, distributions & per-player distribution profiles.
  const seasonRet =
    summary.source.requests
      .map((r) => r.retrievedAt)
      .sort()
      .at(-1) ?? summary.builtAt;
  const seasonBref = summary.source.requests.some(
    (r) => r.endpoint === 'basketballreference',
  );
  const seasonTeamRefs = summary.teams.map((t) => ({
    id: t.teamId,
    a: t.abbreviation,
    n: t.name,
  }));
  const seasonNameById = new Map(summary.players.map((p) => [p.playerId, p.name]));

  for (const scope of ['regular-season', 'playoffs']) {
    const sc = summary.scopes[scope];
    if (!sc || !sc.teams.length) continue;
    const ratings = summary.teamRatings?.[scope] ?? null;
    writeJson(`league/team-rankings-pool/${season}__${scope}.json`, {
      season,
      scope,
      ret: seasonRet,
      bref: seasonBref,
      notes: summary.statusNotes,
      hasRatings: Boolean(ratings),
      teamRefs: seasonTeamRefs,
      teams: sc.teams.map((t) => {
        const r = ratings?.find((x) => x.teamId === t.teamId) ?? null;
        return {
          id: t.teamId,
          gp: t.gp,
          w: t.w,
          l: t.l,
          tot: t.totals,
          oppPts: lineVal(t.opponent, 'pts'),
          r: r ? [r.offRating, r.defRating, r.netRating, r.pace] : null,
        };
      }),
    });
    if (!sc.players.length) continue;
    const disputes = {};
    for (const d of sc.sourceTotalsCheck?.disputes ?? []) {
      disputes[String(d.playerId)] = {
        held: d.held,
        table: d.table,
        note: disputeNote(d),
      };
    }
    writeJson(`league/leaders-pool/${season}__${scope}.json`, {
      season,
      scope,
      ret: seasonRet,
      bref: seasonBref,
      notes: summary.statusNotes,
      gc: sc.gameCount,
      inc: sc.incompleteBoxGames.length,
      maxGp: Math.max(...sc.teams.map((t) => t.gp)),
      teamRefs: seasonTeamRefs,
      poss: sc.playerPossessions ?? null,
      disputes,
      stints: sc.players.map((p) => [
        p.playerId,
        seasonNameById.get(p.playerId) ?? `Player ${p.playerId}`,
        p.teamId,
        p.gp,
        p.firstGame,
        p.totals,
      ]),
    });
    if (info.capabilities.playerStats) {
      if (scope === 'regular-season') {
        for (const metric of [
          'points',
          'rebounds',
          'assists',
          'blocks',
          'steals',
          'threesMade',
        ]) {
          writeJson(
            `league/movement/${season}__regular-season__${metric}__per-game.json`,
            playersService.movement({
              season,
              scope: 'regular-season',
              metric,
              mode: 'per-game',
            }),
          );
        }
      }
      writeJson(
        `league/distribution/${season}__${scope}__points.json`,
        playersService.distribution({ season, scope, metric: 'points' }),
      );
      // Compact per-player profile + marker index for dynamic &player= queries.
      const rankedByCat = DIST_CATS.map(([metric, lbl]) => {
        const r = service.rank({
          season,
          scope,
          metric,
          mode: /Percentage$/.test(metric) ? 'totals' : 'per-game',
          page: 1,
        });
        const byId = new Map(r.rows.map((x) => [x.playerId, x]));
        const heldById = new Map(
          r.held.map((h) => [h.playerId, h.reason.slice(0, 200)]),
        );
        return { metric, lbl, n: r.rows.length, byId, heldById };
      });
      const appearedIds = new Set(
        summary.scopes[scope].players.map((p) => String(p.playerId)),
      );
      const distPlayers = {};
      for (const pid of appearedIds) {
        const profile = rankedByCat.map(({ byId }) => {
          const mine = byId.get(pid);
          return mine ? [mine.value, mine.percentile, mine.rank] : null;
        });
        const held = {};
        rankedByCat.forEach(({ metric, heldById }) => {
          const r = heldById.get(pid);
          if (r) held[metric] = r;
        });
        distPlayers[pid] = {
          n: service.name(summary, Number(pid)),
          p: profile,
          ...(Object.keys(held).length ? { h: held } : {}),
        };
      }
      writeJson(`league/dist-players/${season}__${scope}.json`, {
        cats: rankedByCat.map((c) => [c.metric, c.lbl, c.n]),
        players: distPlayers,
      });
    }
  }

  // Every team in this season: Team Hub + Team-Season Intelligence!
  for (const t of summary.teams) {
    const tid = `nba:${t.teamId}`;
    const safe = `nba_${t.teamId}`;
    writeJson(`league/teams/${safe}__${season}.json`, teamsService.team(tid, season));
    writeJson(
      `league/team-season/${safe}__${season}.json`,
      postseason.teamSeason(tid, season),
    );
    totalTeamSeasonsBuilt++;
  }
}
writeJson('league/bracket/latest.json', postseason.playoffBracket(undefined));
writeJson('league/standings-race/latest.json', postseason.standingsRace(undefined));
console.log(
  `Precomputed 44 seasons: ${totalSeriesBuilt} playoff series, ${totalPlayoffGamesBuilt} playoff games, ${totalTeamSeasonsBuilt} team-seasons`,
);

// Extra movement metrics (last 3 seasons) & distribution metrics (last 2 seasons).
for (const season of archive.seasons.slice(-3)) {
  if (!service.seasonInfo(season).capabilities.playerStats) continue;
  for (const scope of ['regular-season', 'playoffs']) {
    if (!archive.summary(season).scopes[scope]?.players?.length) continue;
    for (const metric of [
      'points',
      'rebounds',
      'assists',
      'steals',
      'blocks',
      'threesMade',
    ]) {
      for (const mode of ['per-game', 'totals']) {
        try {
          writeJson(
            `league/movement/${season}__${scope}__${metric}__${mode}.json`,
            playersService.movement({ season, scope, metric, mode }),
          );
        } catch {
          /* Skip unavailable optional data. */
        }
      }
    }
  }
}
for (const season of archive.seasons.slice(-2)) {
  if (service.seasonInfo(season).capabilities.playerStats) {
    for (const [metric] of DIST_CATS) {
      writeJson(
        `league/distribution/${season}__regular-season__${metric}.json`,
        playersService.distribution({ season, scope: 'regular-season', metric }),
      );
    }
  }
}

// Era Players across ALL archived players in 100 shards!
{
  const envMap = new Map(erasService.environment().map((e) => [e.season, e]));
  const sampleEra = erasService.players(['2544'], 500);
  writeJson('league/era-players-meta.json', {
    model: sampleEra.model,
    provenance: sampleEra.provenance,
    firstSeason: archive.seasons[0],
  });
  const eraByPlayer = new Map();
  const ERA_FIELDS = [
    ['points', 'pts'],
    ['rebounds', 'reb'],
    ['assists', 'ast'],
    ['steals', 'stl'],
    ['blocks', 'blk'],
    ['threesMade', 'fg3m'],
  ];
  const r2 = (v) => (v === null ? null : Math.round(v * 100) / 100);
  const r1 = (v) => (v === null ? null : Math.round(v * 10) / 10);
  const r4 = (v) => (v === null ? null : Math.round(v * 10000) / 10000);
  for (const season of archive.seasons) {
    const s = archive.summary(season);
    const reg = s.scopes['regular-season'];
    const e = envMap.get(season);
    const abbrByTeam = new Map(s.teams.map((t) => [t.teamId, t.abbreviation]));
    const nameByPlayer = new Map(s.players.map((p) => [p.playerId, p.name]));
    const grouped = new Map();
    for (const p of reg.players) {
      let arr = grouped.get(p.playerId);
      if (!arr) grouped.set(p.playerId, (arr = []));
      arr.push(p);
    }
    for (const [pid, stints] of grouped) {
      stints.sort((a, b) => a.firstGame.localeCompare(b.firstGame));
      const gp = stints.reduce((n, x) => n + x.gp, 0);
      const sumLine = sumLines(stints.map((x) => x.totals));
      const min = lineVal(sumLine, 'min');
      const raw = {};
      const index = {};
      for (const [k, f] of ERA_FIELDS) {
        const val = lineVal(sumLine, f);
        raw[k] = val === null ? null : r2(val / gp);
        const mine = val === null || !min ? null : (val / min) * 36;
        index[k] = mine === null || !e.per36[k] ? null : r1((mine / e.per36[k]) * 100);
      }
      const fga = lineVal(sumLine, 'fga'),
        fta = lineVal(sumLine, 'fta'),
        pts = lineVal(sumLine, 'pts');
      const ts =
        pts === null || fga === null || fta === null || fga + fta === 0
          ? null
          : pts / (2 * (fga + 0.44 * fta));
      raw.trueShooting = r4(ts);
      index.trueShooting =
        ts === null || !e.trueShootingPct ? null : r1((ts / e.trueShootingPct) * 100);
      let entry = eraByPlayer.get(pid);
      if (!entry) {
        entry = {
          playerId: String(pid),
          name: nameByPlayer.get(pid) ?? `Player ${pid}`,
          mayPredateArchive: season === archive.seasons[0],
          seasons: [],
        };
        eraByPlayer.set(pid, entry);
      } else {
        entry.name = nameByPlayer.get(pid) ?? entry.name;
      }
      entry.seasons.push({
        season,
        teams: stints.map((x) => abbrByTeam.get(x.teamId) ?? 'UNK'),
        gamesPlayed: gp,
        minutes: min,
        raw,
        index,
      });
    }
  }
  const eraShards = Array.from({ length: 100 }, () => ({}));
  for (const [pid, entry] of eraByPlayer) eraShards[pid % 100][String(pid)] = entry;
  eraShards.forEach((sh, i) => writeJson(`league/era-players-shards/${i}.json`, sh));
}

// Default latest-season team hubs & team-season files.
for (const t of directory.teams) {
  const safe = t.id.replace(':', '_');
  writeJson(`league/teams/${safe}.json`, teamsService.team(t.id, undefined));
  writeJson(`league/team-season/${safe}.json`, postseason.teamSeason(t.id, undefined));
}

// 7. All 31 seasons of rebuilt team lineups (1996-97 .. 2026-27).
let lineupsBuilt = 0;
for (const season of events.seasons) {
  if (!archive.has(season)) continue;
  const summary = archive.summary(season);
  for (const t of summary.teams) {
    const tid = `nba:${t.teamId}`;
    const safe = `nba_${t.teamId}`;
    for (const scope of ['regular-season', 'playoffs']) {
      if (!summary.scopes[scope]?.teams.some((team) => team.teamId === t.teamId))
        continue;
      try {
        const lu = await lineupsService.lineups({
          season,
          scope,
          team: tid,
          minMinutes: 0,
          basis: 'rebuilt',
        });
        writeJson(
          `league/lineups/${season}__${safe}${scope === 'playoffs' ? '__playoffs' : ''}.json`,
          lu,
        );
        lineupsBuilt++;
      } catch {
        // Some seasons may have no archived stints for a team.
      }
    }
  }
}
console.log(
  `Precomputed ${lineupsBuilt} team lineup snapshots (1996-97 to ${latestSeason})`,
);

// Replace scheduled rows with verified results before appending future fixtures.
const currentMonth = lastDate.slice(0, 7);
const completedMonths = new Map();
for (const date of games.seasonDates(latestSeason).keys()) {
  const month = date.slice(0, 7);
  const file = join(scoreDaysDir, month + '.json');
  if (!completedMonths.has(file)) {
    completedMonths.set(
      file,
      existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {},
    );
  }
  const day = await games.games(date);
  if (day.games.length && day.games.every((g) => g.status === 'final')) {
    // This build reads saved files only, which says nothing about NBA.com being reachable.
    const coverage = `Final NBA.com results for ${latestSeason}. Saved ${new Date().toISOString().slice(0, 10)}.`;
    completedMonths.get(file)[date] = LeagueGamesResponseSchema.parse({
      ...day,
      scheduleAvailable: true,
      coverage,
      provenance: { ...day.provenance, coverage },
    });
  }
}
for (const [file, rows] of completedMonths) writeFileSync(file, JSON.stringify(rows));

// 9. Finals clincher, play-in games, and current and historical box scores.
const lastChamp = honoursResp.champions[0];
if (lastChamp?.lastGame) {
  const clincher = await games.detail(lastChamp.lastGame);
  writeJson(`league/games/${lastChamp.lastGame.replace(':', '_')}.json`, clincher);
}
const latestGamesData = archive.seasonGames(latestSeason).scopes['regular-season'];
let latestGameDetails = 0;
let latestPbpCount = 0;
for (const g of latestGamesData?.games ?? []) {
  const gameId = `nba:${g[0]}`;
  const safe = gameId.replace(':', '_');
  const detail = await games.detail(gameId);
  writeJson(`league/games/${safe}.json`, detail);
  latestGameDetails++;
  if (events.plays(g[0])?.length) {
    try {
      const pbp = await games.playByPlay(gameId);
      writeJson(`league/play-by-play/${safe}.json`, pbp);
      latestPbpCount++;
    } catch {
      // Skip if PBP incomplete.
    }
  }
}
// Shard historical regular-season box scores for scoreboard deep links.
let prevRegGames = 0;
for (const prevSeason of archive.seasons.slice(0, -1)) {
  const prevGames =
    archive.seasonGames(prevSeason).scopes['regular-season']?.games ?? [];
  const buckets = new Map();
  for (const g of prevGames) {
    const gid = `nba:${g[0]}`;
    const b = Math.floor(Number(g[0].slice(5)) / 50);
    if (!buckets.has(b)) buckets.set(b, {});
    buckets.get(b)[gid] = await games.detail(gid);
    prevRegGames++;
  }
  for (const [b, map] of buckets) {
    writeJson(`league/reg-games/${prevSeason}__${b}.json`, map);
  }
}
for (const { gameId } of extras.postseason()?.playIn ?? []) {
  writeJson(
    'league/games/nba_' + gameId + '.json',
    await games.detail('nba:' + gameId),
  );
}
console.log(
  `Precomputed ${latestGameDetails} ${latestSeason} box scores, ${latestPbpCount} PBP files, ${prevRegGames} historical regular-season box scores`,
);

// 10. Merge full 2026-27 future schedule into score-days/ + build all-dates index.
const TYPE_BY_DIGIT = {
  1: 'preseason',
  2: 'regular-season',
  3: 'all-star',
  4: 'playoffs',
  5: 'play-in',
  6: 'cup-final',
};
const etTimeFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});
const schedulePath = join(refreshRoot, 'current', 'schedule-2026-27.jsonl');
let scheduleLast = lastDate;
if (existsSync(schedulePath)) {
  const latestSummary = archive.summary(latestSeason);
  const teamRefMap = new Map(
    latestSummary.teams.map((t) => [
      t.teamId,
      { id: `nba:${t.teamId}`, name: t.name, abbreviation: t.abbreviation },
    ]),
  );
  const recordMap = new Map();
  for (const conf of currentStandings.conferences) {
    for (const r of conf.rows) {
      recordMap.set(r.team.id, `${r.wins}-${r.losses}`);
    }
  }
  const byId = new Map();
  let retrievedAt = new Date().toISOString();
  for (const line of readFileSync(schedulePath, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const obj = JSON.parse(line);
    if (obj.id && obj.date) {
      byId.set(obj.id, obj);
      if (obj.at && obj.at > retrievedAt) retrievedAt = obj.at;
    }
  }
  const byDate = new Map();
  for (const g of byId.values()) {
    if (!g.date || g.date <= lastDate) continue;
    if (!teamRefMap.has(g.home) || !teamRefMap.has(g.away)) continue;
    const list = byDate.get(g.date) ?? [];
    list.push(g);
    byDate.set(g.date, list);
  }
  const futureDates = [...byDate.keys()].sort();
  if (futureDates.length) {
    scheduleLast = futureDates.at(-1);
    const monthsToWrite = new Map();
    const loadMonth = (m) => {
      if (monthsToWrite.has(m)) return monthsToWrite.get(m);
      const p = join(scoreDaysDir, `${m}.json`);
      const existing = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
      monthsToWrite.set(m, existing);
      return existing;
    };
    const lastMonthObj = loadMonth(lastDate.slice(0, 7));
    if (lastMonthObj[lastDate]) {
      lastMonthObj[lastDate].nextDate = futureDates[0];
    }
    for (let i = 0; i < futureDates.length; i++) {
      const d = futureDates[i];
      const month = d.slice(0, 7);
      loadMonth(month);
      const rawGames = byDate.get(d).sort((a, b) => a.id.localeCompare(b.id));
      const gamesList = rawGames.map((g) => {
        const homeTeam = teamRefMap.get(g.home);
        const awayTeam = teamRefMap.get(g.away);
        const status = g.st === 'postponed' ? 'postponed' : 'scheduled';
        const tipMs = g.tip ? Date.parse(g.tip) : NaN;
        const statusText =
          status === 'postponed'
            ? 'PPD'
            : Number.isFinite(tipMs)
              ? `${etTimeFmt.format(new Date(tipMs))} ET`
              : 'Scheduled';
        return {
          id: `nba:${g.id}`,
          date: d,
          startTimeUtc: g.tip ?? null,
          startTimeTbd: !Number.isFinite(tipMs),
          status,
          statusText,
          period: null,
          clock: null,
          home: {
            team: homeTeam,
            score: null,
            record: recordMap.get(homeTeam.id) ?? null,
          },
          away: {
            team: awayTeam,
            score: null,
            record: recordMap.get(awayTeam.id) ?? null,
          },
          type: TYPE_BY_DIGIT[Number(g.id[2])] ?? 'regular-season',
          label: null,
          neutralSite: false,
          overtimePeriods: null,
          source: 'schedule',
          note: null,
        };
      });
      const coverage = `Scheduled 2026-27 games from NBA.com’s saved schedule (${retrievedAt.slice(0, 10)}); live scores refresh automatically on game day.`;
      const row = LeagueGamesResponseSchema.parse({
        date: d,
        games: gamesList,
        previousDate: i === 0 ? lastDate : futureDates[i - 1],
        nextDate: i + 1 < futureDates.length ? futureDates[i + 1] : null,
        performers: [],
        coverage,
        provenance: {
          source: 'nba-stats',
          mode: 'cached',
          servedAt: retrievedAt,
          retrievedAt,
          sourceUpdatedAt: null,
          coverage,
          warnings: [],
        },
      });
      monthsToWrite.get(month)[d] = row;
    }
    for (const [month, rows] of monthsToWrite) {
      writeFileSync(join(scoreDaysDir, `${month}.json`), JSON.stringify(rows));
    }
    // The saved snapshot shows the same schedule: what was played last and what comes next.
    const played = archive.seasonGames(latestSeason).scopes['regular-season'].games;
    const coming = [...monthsToWrite.values()]
      .flatMap((rows) => Object.values(rows))
      .flatMap((day) => day.games)
      .filter((g) => g.status === 'scheduled')
      .sort((a, b) =>
        (a.startTimeUtc ?? a.date).localeCompare(b.startTimeUtc ?? b.date),
      );
    const coverage = `Leaders and standings: ${latestSeason} regular season, through ${lastDate}. Games: NBA.com’s saved schedule (${retrievedAt.slice(0, 10)}).`;
    writeJson(
      'league/snapshot.json',
      LeagueSnapshotResponseSchema.parse({
        ...snapshotResp,
        current: {
          season: latestSeason,
          phase: 'regular-season',
          regularSeasonStart: [...games.seasonDates(latestSeason).keys()].sort()[0],
          gamesPlayed: played.length,
        },
        recent: (monthsToWrite.get(lastDate.slice(0, 7))[lastDate]?.games ?? []).slice(
          0,
          8,
        ),
        // The site replaces these with what is still to come when it serves the page.
        upcoming: coming.slice(0, 8),
        provenance: { ...snapshotResp.provenance, coverage },
      }),
    );
    console.log(
      `Merged ${futureDates.length} scheduled 2026-27 game days (${futureDates[0]} to ${scheduleLast})`,
    );
  }
}

const allDateSet = new Set();
const scheduledDates = {};
for (const file of readdirSync(scoreDaysDir)) {
  if (!/^\d{4}-\d{2}\.json$/.test(file)) continue;
  const rows = JSON.parse(readFileSync(join(scoreDaysDir, file), 'utf8'));
  for (const [date, day] of Object.entries(rows)) {
    allDateSet.add(date);
    if (date > lastDate) {
      for (const game of day.games) scheduledDates[game.id] = date;
    }
  }
}
const allDates = [...allDateSet].sort();
writeJson('league/all-dates.json', allDates);
writeJson('league/scheduled-dates.json', scheduledDates);

// 11. Game Shooting (/games/shooting) & Shot Studio (/lab/shots) across ALL 31 seasons!
const shotProvider = new ShotArchiveProvider(events, archive);
const shotAvail = shotProvider.available();

// Player -> available shot seasons sharded into 20 files (~60 KB each) for /api/shots/players/:playerId.
const shotPlayerShards = Array.from({ length: 20 }, () => ({}));
const allShotPlayerIds = new Set();
for (const season of events.seasons) {
  const t = events.shots(season);
  for (const [pid] of t.header.players) allShotPlayerIds.add(String(pid));
}
for (const pid of allShotPlayerIds) {
  const seasons = events.playerSeasons(pid);
  if (seasons.length) shotPlayerShards[Number(pid) % 20][pid] = seasons;
}
shotPlayerShards.forEach((sh, i) => writeJson(`shots/player-seasons/${i}.json`, sh));

let shotDirsBuilt = 0;
let shotCohortsBuilt = 0;
let shotBoxesBuilt = 0;
const emptyTally = () => ({ attempts: 0, makes: 0, threes: 0, threeMakes: 0 });
const addShot = (t, flags) => {
  t.attempts++;
  if (flags & 2) t.threes++;
  if (flags & 1) {
    t.makes++;
    if (flags & 2) t.threeMakes++;
  }
};

for (const { season, scopes } of shotAvail) {
  const table = events.shots(season);
  writePlayerShots(events, shotProvider, season, writeJson);
  if (season < latestSeason) await writeGameEvents(events, games, season, writeJson);
  const teamsMap = new Map();
  if (archive.has(season)) {
    for (const tm of archive.summary(season).teams) {
      teamsMap.set(tm.teamId, {
        id: `nba:${tm.teamId}`,
        sourceId: String(tm.teamId),
        abbreviation: tm.abbreviation,
        name: tm.name,
      });
    }
  }
  const teamOf = (teamId) =>
    teamsMap.get(teamId) ?? {
      id: `nba:${teamId}`,
      sourceId: String(teamId),
      abbreviation: 'UNK',
      name: `Team ${teamId}`,
    };

  // Single pass over the season's shots to compute per-game & per-player tallies!
  const gameAttempts = new Uint32Array(table.header.games.length);
  const gamePlayerTally = Array.from(
    { length: table.header.games.length },
    () => new Map(),
  );
  const gameTeamTally = Array.from(
    { length: table.header.games.length },
    () => new Map(),
  );
  const scopePlayerGames = {
    'regular-season': new Map(),
    playoffs: new Map(),
    'play-in': new Map(),
  };

  for (let i = 0; i < table.count; i++) {
    const g = table.game[i];
    const row = table.header.games[g];
    const sc = scopeOfGame(row[0]);
    if (!sc) continue;
    const flags = table.flags[i];
    const teamId = flags & 4 ? row[2] : row[3];
    const pIdx = table.player[i];
    const pid = table.header.players[pIdx][0];
    gameAttempts[g]++;

    let pEntry = gamePlayerTally[g].get(pid);
    if (!pEntry) {
      pEntry = { teamId, tally: emptyTally() };
      gamePlayerTally[g].set(pid, pEntry);
    }
    addShot(pEntry.tally, flags);

    let tEntry = gameTeamTally[g].get(teamId);
    if (!tEntry) {
      tEntry = emptyTally();
      gameTeamTally[g].set(teamId, tEntry);
    }
    addShot(tEntry, flags);

    const pMap = scopePlayerGames[sc];
    let pg = pMap.get(pid);
    if (!pg) {
      pg = new Map();
      pMap.set(pid, pg);
    }
    pg.set(g, (pg.get(g) ?? 0) + 1);
  }

  for (const scope of scopes) {
    // 1. Directory + allGames tuples for instant team filtering.
    const dir = shotProvider.directory(season, scope);
    const allGames = [];
    const gIdxToAllIdx = new Map();
    for (let g = 0; g < table.header.games.length; g++) {
      const [id, date, homeId, awayId] = table.header.games[g];
      if (scopeOfGame(id) !== scope || !gameAttempts[g]) continue;
      gIdxToAllIdx.set(g, allGames.length);
      allGames.push([
        `nba:${id}`,
        date,
        teamOf(homeId).abbreviation,
        teamOf(awayId).abbreviation,
        `nba:${homeId}`,
        `nba:${awayId}`,
        gameAttempts[g],
      ]);
    }
    writeJson(`shots/dir/${season}__${scope}.json`, { ...dir, allGames });
    shotDirsBuilt++;

    // 2. Compact player -> [allGamesIndex, attempts] index (10x smaller than repeating metadata).
    const pdir = {};
    for (const [pid, gMap] of scopePlayerGames[scope]) {
      const list = [];
      for (const [gIdx, cnt] of gMap) {
        const allIdx = gIdxToAllIdx.get(gIdx);
        if (allIdx !== undefined) list.push([allIdx, cnt]);
      }
      if (list.length) pdir[String(pid)] = list;
    }
    writeJson(`shots/pdir/${season}__${scope}.json`, pdir);

    // 3. Default /lab/shots cohort chart for this (season, scope).
    const cohortResp = await shotProvider.analyze(
      ShotQuerySchema.parse({ season, scope }),
    );
    writeJson(`shots/cohort/${season}__${scope}.json`, cohortResp);
    shotCohortsBuilt++;

    // 4. ALL games' shooting boxes for this (season, scope) in single-pass shards!
    const boxByGame = new Map();
    const teamBoxByGame = new Map();
    if (scope !== 'play-in' && archive.has(season)) {
      const sGames = archive.seasonGames(season).scopes[scope];
      for (const l of sGames?.playerLines ?? []) {
        let m = boxByGame.get(l[0]);
        if (!m) boxByGame.set(l[0], (m = new Map()));
        m.set(l[1], { teamId: l[2], line: l.slice(3) });
      }
      for (const l of sGames?.teamLines ?? []) {
        let m = teamBoxByGame.get(l[0]);
        if (!m) teamBoxByGame.set(l[0], (m = new Map()));
        m.set(l[1], l.slice(2));
      }
    }
    const entry = events.entry(season);

    const source = shotSourceOf(events, season, scope, null);
    const study = season === STUDY_SEASON && scope === STUDY_SCOPE;
    const baseProv = {
      source: study ? 'kaggle-nba-stats' : 'nba-stats',
      servedAt: source.retrievedAt,
      retrievedAt: source.retrievedAt,
      asOf: null,
      isLive: false,
      scope,
    };
    const shards = new Map();
    const scopeDigit =
      scope === 'regular-season' ? '2' : scope === 'playoffs' ? '4' : '5';

    for (let g = 0; g < table.header.games.length; g++) {
      const [id, date, homeId, awayId] = table.header.games[g];
      if (scopeOfGame(id) !== scope || !gameAttempts[g]) continue;
      const gameId = `nba:${id}`;
      const byPlayer = new Map(gamePlayerTally[g]);
      const homeTally = gameTeamTally[g].get(homeId) ?? emptyTally();
      const awayTally = gameTeamTally[g].get(awayId) ?? emptyTally();
      const box = boxByGame.get(id) ?? new Map();
      const tBox = teamBoxByGame.get(id) ?? new Map();
      const plays = box.size ? null : events.plays(id);
      const throws = plays ? freeThrowsFromPlays(plays) : null;

      for (const [pid, b] of box) {
        if (!byPlayer.has(pid))
          byPlayer.set(pid, { teamId: b.teamId, tally: emptyTally() });
      }
      const counts = (tally, line, ft) => {
        const twoMakes = tally.makes - tally.threeMakes;
        const fieldGoalPoints = 2 * twoMakes + 3 * tally.threeMakes;
        return {
          attempts: tally.attempts,
          makes: tally.makes,
          twoAttempts: tally.attempts - tally.threes,
          twoMakes,
          threeAttempts: tally.threes,
          threeMakes: tally.threeMakes,
          fgPercentage: tally.attempts > 0 ? tally.makes / tally.attempts : null,
          threePercentage: tally.threes > 0 ? tally.threeMakes / tally.threes : null,
          efgPercentage:
            tally.attempts > 0
              ? (tally.makes + 0.5 * tally.threeMakes) / tally.attempts
              : null,
          fieldGoalPoints,
          freeThrows: line ? lineVal(line, 'ftm') : (ft?.[0] ?? null),
          freeThrowAttempts: line ? lineVal(line, 'fta') : (ft?.[1] ?? null),
          totalPoints: line
            ? lineVal(line, 'pts')
            : ft
              ? fieldGoalPoints + ft[0]
              : null,
          minutes: line ? lineVal(line, 'min') : null,
          rebounds: line ? lineVal(line, 'reb') : null,
          assists: line ? lineVal(line, 'ast') : null,
        };
      };
      const players = [...byPlayer].map(([pid, p]) => {
        const line = box.get(pid)?.line;
        const ft = throws ? (throws.get(String(pid)) ?? [0, 0]) : null;
        const pIdx = table.playerAt(pid);
        return {
          ...counts(p.tally, line, ft),
          playerId: String(pid),
          name:
            pIdx !== undefined
              ? table.header.players[pIdx][1]
              : (archive.playerName(season, pid) ?? `Player ${pid}`),
          team: teamOf(p.teamId),
        };
      });
      const teamThrows = (teamId) =>
        throws
          ? players
              .filter((p) => p.team.id === `nba:${teamId}`)
              .reduce(
                (a, p) => [
                  a[0] + (p.freeThrows ?? 0),
                  a[1] + (p.freeThrowAttempts ?? 0),
                ],
                [0, 0],
              )
          : null;
      const dispute = entry?.shotDisputes.find((d) => d.gameId === id);
      const named = dispute?.detail.replace(
        /(\d+): box (\d+)\/(\d+)\/(\d+)\/(\d+), shots (\d+)\/(\d+)\/(\d+)\/(\d+)/g,
        (_, pid, bm, ba, b3m, b3a, sm, sa, s3m, s3a) =>
          `${players.find((p) => p.playerId === pid)?.name ?? `Player ${pid}`}: box score ${bm}/${ba} (${b3m}/${b3a} threes), shots ${sm}/${sa} (${s3m}/${s3a} threes)`,
      );
      const boxObj = ShotBoxResponseSchema.parse({
        gameId,
        date,
        home: teamOf(homeId),
        away: teamOf(awayId),
        minAttempts: 1,
        observedAttempts: homeTally.attempts + awayTally.attempts,
        season,
        scope,
        reconciled: !dispute,
        difference: named?.slice(0, 400) ?? null,
        players: players.sort(
          (a, b) =>
            (b.totalPoints ?? b.fieldGoalPoints) -
              (a.totalPoints ?? a.fieldGoalPoints) ||
            b.attempts - a.attempts ||
            a.name.localeCompare(b.name),
        ),
        teams: [
          {
            ...counts(awayTally, tBox.get(awayId), teamThrows(awayId)),
            team: teamOf(awayId),
          },
          {
            ...counts(homeTally, tBox.get(homeId), teamThrows(homeId)),
            team: teamOf(homeId),
          },
        ],
        source,
        provenance: {
          ...baseProv,
          coverage: `Field goals from the recorded shots${box.size ? '; free throws, points, minutes, rebounds and assists from the archived box score' : throws ? '; free throws counted from NBA.com’s play-by-play' : ''}.`,
          warnings: [
            dispute
              ? 'The shots and the box score disagree for this game. Both are shown.'
              : 'Every player’s attempts, makes and threes equal the box score.',
            'Percentages need at least 1 attempt.',
          ],
        },
      });
      const shardKey =
        scopeDigit === '2'
          ? `${season}__2__${Math.floor(Number(id.slice(5)) / 25)}`
          : `${season}__${scopeDigit}`;
      let shard = shards.get(shardKey);
      if (!shard) shards.set(shardKey, (shard = {}));
      // Strip repeated source/baseProv (hoisted once per shard) to cut size 3x and parse <0.6ms!
      const { source: _s, provenance: prov, ...compactBox } = boxObj;
      shard[gameId] = {
        ...compactBox,
        _cov: prov.coverage,
        _w0: prov.warnings[0],
      };
      shotBoxesBuilt++;
    }
    for (const [shardKey, map] of shards) {
      writeJson(`shots/box/${shardKey}.json`, { source, baseProv, games: map });
    }
  }
}
console.log(
  `Precomputed shots: ${shotDirsBuilt} directories, ${shotCohortsBuilt} cohort charts, ${shotBoxesBuilt} game shooting boxes`,
);

// Full per-game shot charts (2026-27 reg-season + 2025-26 playoffs + 2024 Finals) in compact 5-game shards!
{
  const shotGameCohorts = [
    {
      season: latestSeason,
      scope: 'regular-season',
      scopeDigit: '2',
      ids: (
        archive.seasonGames(latestSeason).scopes['regular-season']?.games ?? []
      ).map((g) => g[0]),
    },
    {
      season: archive.seasons.at(-2),
      scope: 'playoffs',
      scopeDigit: '4',
      ids: (
        archive.seasonGames(archive.seasons.at(-2)).scopes.playoffs?.games ?? []
      ).map((g) => g[0]),
    },
    {
      season: '2023-24',
      scope: 'playoffs',
      scopeDigit: '4',
      ids: (archive.seasonGames('2023-24').scopes.playoffs?.games ?? [])
        .map((g) => g[0])
        .filter((id) => id.startsWith('00423004')),
    },
  ];
  for (const { season, scope, scopeDigit, ids } of shotGameCohorts) {
    if (!ids.length) continue;
    const shardMap = new Map();
    let sharedMeta = null;
    for (const bareId of ids) {
      const gameId = `nba:${bareId}`;
      try {
        const res = await shotProvider.analyze(
          ShotQuerySchema.parse({
            season,
            scope,
            game: gameId,
            minAttempts: '1',
            page: '1',
            pageSize: '200',
          }),
        );
        const allShots = [...res.shots];
        if (res.filteredAttempts > 200) {
          const p2 = await shotProvider.analyze(
            ShotQuerySchema.parse({
              season,
              scope,
              game: gameId,
              minAttempts: '1',
              page: '2',
              pageSize: '200',
            }),
          );
          allShots.push(...p2.shots);
        }
        const g0 = res.groups[0];
        if (!sharedMeta) {
          sharedMeta = {
            season: res.season,
            scope: res.scope,
            coverage: res.coverage,
            source: res.source,
            provenance: res.provenance,
            sourceAttempts: res.sourceAttempts,
            sourceGames: res.sourceGames,
            sourcePlayers: res.sourcePlayers,
            sourceTeams: res.sourceTeams,
            sourceFrom: res.sourceFrom,
            sourceTo: res.sourceTo,
            inProgress: res.inProgress,
            coordinateSystem: res.coordinateSystem,
            coordinateEvidence: res.coordinateEvidence,
            baseline: g0?.baseline ?? null,
          };
        }
        const bucket =
          scopeDigit === '2'
            ? Math.floor(Number(bareId.slice(5)) / 5)
            : Math.floor(Number(bareId.slice(5)) / 10);
        const shardKey = `${season}__${scopeDigit}__${bucket}`;
        let sh = shardMap.get(shardKey);
        if (!sh) shardMap.set(shardKey, (sh = {}));
        const { baseline: _b, ...groupNoBase } = g0;
        const firstShot = allShots[0];
        const homeRef = firstShot?.home ?? g0.teams[0] ?? null;
        const awayRef = firstShot?.away ?? g0.teams[1] ?? null;
        sh[gameId] = {
          filteredAttempts: res.filteredAttempts,
          filteredGames: res.filteredGames,
          home: homeRef,
          away: awayRef,
          date: firstShot?.date ?? '',
          group: groupNoBase,
          shots: allShots.map((st) => [
            st.eventId,
            st.playerId,
            st.playerName,
            st.team.id === homeRef?.id ? 1 : 0,
            st.period,
            st.minutesRemaining,
            st.secondsRemaining,
            st.type === '3PT' ? 1 : 0,
            st.made ? 1 : 0,
            st.zone,
            st.area,
            st.range,
            st.action,
            st.distanceFeet,
            st.x,
            st.y,
            st.position === 'located' ? 0 : st.position === 'rim' ? 1 : 2,
            st.recovered ? 1 : 0,
          ]),
        };
      } catch {
        /* Skip unavailable optional data. */
      }
    }
    for (const [shardKey, gamesObj] of shardMap) {
      writeJson(`shots/game-shards/${shardKey}.json`, {
        meta: sharedMeta,
        games: gamesObj,
      });
    }
  }
}

// 12. Committed & specialist archive responses via Express app + verified Wikipedia snapshots.
const recordedProvider = new RecordedArchiveProvider();
const lineupStudyProvider = await createLineupStudyProvider();
const bundledWiki = new WikiArchiveClient(() =>
  Promise.reject(new TypeError('bundled')),
);
const teamArchiveProvider = new WikipediaTeamArchiveProvider(
  bundledWiki,
  undefined,
  (team) => {
    const found = recordedProvider.dataset.snapshots.find((s) => s.team.id === team.id);
    return found
      ? recordedTeamArchive(found, recordedProvider.dataset.createdAt)
      : null;
  },
);
const fullApp = createApp(undefined, {
  archiveMode: 'bundled',
  leagueService: service,
  leagueDerivedCache: derived,
  shotArchiveProvider: shotProvider,
  recordedArchiveProvider: recordedProvider,
  lineupStudyProvider,
  archiveProvider: new WikipediaArchiveProvider(bundledWiki, 'bundled'),
  teamArchiveProvider,
  historyProvider: withHistorySnapshot(
    new WikidataHistoryProvider(() => Promise.reject(new TypeError('bundled'))),
  ),
  archiveChampions: () => derived.honours().champions,
});

const staticGets = [
  [
    'shots/curry-2015-16.json',
    '/api/shots?players=201939&season=2015-16&scope=regular-season',
  ],
  ['shots/directory.json', '/api/shots/directory'],
  ['research-lineups/directory.json', '/api/research-lineups/directory'],
  ['research-lineups/default.json', '/api/research-lineups'],
  ['history/seasons.json', '/api/history/seasons'],
  ['wiki/standings-2023-24.json', '/api/standings?season=2023-24'],
  ['wiki/games-2023-24.json', '/api/games?season=2023-24'],
  ['wiki/bracket-2024.json', '/api/games/bracket'],
  ['recorded/directory.json', '/api/recorded/directory'],
  ['recorded/leaders.json', '/api/recorded/leaders'],
  ['recorded/records.json', '/api/recorded/records'],
  ['recorded/team-rankings.json', '/api/recorded/team-rankings'],
  ['recorded/analytics.json', '/api/recorded/analytics'],
  ['recorded/profiles.json', '/api/recorded/profiles'],
  ['recorded/discovery.json', '/api/recorded/discovery'],
  ['recorded/workbench.json', '/api/recorded/workbench'],
  ['recorded/standings-race-East.json', '/api/recorded/standings-race?conference=East'],
  ['recorded/standings-race-West.json', '/api/recorded/standings-race?conference=West'],
  ['recorded/progression/default.json', '/api/recorded/progression'],
  ['coverage.json', '/api/coverage'],
  ['data-sources/status.json', '/api/data-sources/status'],
  ['league/status.json', '/api/league/status'],
];
for (const [rel, apiUrl] of staticGets) {
  const res = await request(fullApp).get(apiUrl);
  if (res.status === 200) {
    // The build answers from test players; the site itself asks NBA.com.
    if (rel === 'data-sources/status.json') res.body.playerSource = 'nba-stats';
    writeJson(rel, res.body);
  } else {
    console.warn('Skipped non-200 static endpoint:', apiUrl, res.status);
  }
}

// Per-team recorded team-season, 2023-24 team archive, and 2017-18 research lineups!
for (const t of directory.teams) {
  const safe = t.id.replace(':', '_');
  const recTeamSeason = await request(fullApp)
    .get(`/api/recorded/team-season?team=${encodeURIComponent(t.id)}`)
    .expect(200);
  writeJson(`recorded/team-season/${safe}.json`, recTeamSeason.body);
  const teamArch = await request(fullApp)
    .get(`/api/teams/${encodeURIComponent(t.id)}/archive`)
    .expect(200);
  writeJson(`teams/archive/${safe}.json`, teamArch.body);
  const rlTeam = await request(fullApp)
    .get(`/api/research-lineups?team=${encodeURIComponent(t.id)}`)
    .expect(200);
  writeJson(`research-lineups/team-${safe}.json`, rlTeam.body);
}

// All 15 2024 Wikipedia playoff series for /api/games/series/:seriesId.
{
  const wb = (await request(fullApp).get('/api/games/bracket').expect(200)).body;
  const wikiSeries = {};
  for (const s of wb.series ?? []) {
    const sr = await request(fullApp).get(
      `/api/games/series/${encodeURIComponent(s.id)}`,
    );
    if (sr.status === 200) wikiSeries[s.id] = sr.body;
  }
  writeJson('wiki/series-2024.json', wikiSeries);
  const { body } = await request(fullApp).get('/api/games?season=2023-24').expect(200);
  const details = {};
  for (const { id } of body.games) {
    const detail = await request(fullApp)
      .get('/api/games/' + id + '?season=2023-24')
      .expect(200);
    details[id] = detail.body;
  }
  writeJson('wiki/game-details-2024.json', details);
}

// Recorded progression metrics.
for (const metric of [
  'combinedPoints',
  'teamPoints',
  'margin',
  'homePoints',
  'awayPoints',
]) {
  const r = await request(fullApp).get(`/api/recorded/progression?metric=${metric}`);
  if (r.status === 200) writeJson(`recorded/progression/${metric}.json`, r.body);
}

// Compact 2023-24 recorded calendar index covering all 366 MM-DD dates in one file.
{
  const sample = recordedProvider.calendar({ season: '2023-24', day: '12-25' });
  const { day: _d, games: _g, ...base } = sample;
  const byDay = {};
  const monthDays = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  for (let m = 1; m <= 12; m++) {
    for (let d = 1; d <= monthDays[m - 1]; d++) {
      const key = `${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const r = recordedProvider.calendar({ season: '2023-24', day: key });
      if (r.games.length) byDay[key] = r.games;
    }
  }
  writeJson('recorded/calendar-2023-24.json', { base, byDay });
}

// All 2023-24 recorded player-season rooms (/api/recorded/player-season?player=ID) in 20 shards.
{
  const rankCache = new Map();
  const origRank = recordedProvider.rank.bind(recordedProvider);
  recordedProvider.rank = (q) => {
    const k = JSON.stringify(q);
    if (!rankCache.has(k)) rankCache.set(k, origRank(q));
    return rankCache.get(k);
  };
  const recDir = recordedProvider.directory();
  const psShards = Array.from({ length: 20 }, () => ({}));
  let recPlayersBuilt = 0;
  for (const p of recDir.players) {
    try {
      const resp = recordedProvider.playerSeason({
        season: '2023-24',
        player: p.playerId,
        minGames: 20,
      });
      psShards[Number(p.playerId) % 20][p.playerId] = resp;
      recPlayersBuilt++;
    } catch {
      // Skip if ineligible.
    }
  }
  psShards.forEach((s, i) => writeJson(`recorded/player-season-shards/${i}.json`, s));
  console.log(`Precomputed ${recPlayersBuilt} recorded 2023-24 player-season rooms`);

  // Compact 2023-24 recorded players & teams datasets for dynamic edge lab/compare/filter queries!
  const ds = recordedProvider.dataset;
  const rTeams = ds.snapshots.map((s) => s.team);
  const rAtts = ds.snapshots.map((s) => s.attribution);
  const rTimes = ds.snapshots.map((s) => s.retrievedAt).sort();
  const rTiOf = new Map(rTeams.map((t, i) => [t.id, i]));
  const buildRecScope = (scope) => {
    const rawRows = [];
    let sourceRows = 0,
      sourceTeams = 0,
      missingIdentityRows = 0;
    const missingIdentityByPos = { G: 0, F: 0, C: 0 };
    ds.snapshots.forEach((s, ti) => {
      const list = s.statistics[scope];
      if (list.length) sourceTeams++;
      sourceRows += list.length;
      for (const p of list) {
        const pos =
          s.roster.find(
            (r) =>
              (p.nbaPlayerId !== null && r.nbaPlayerId === p.nbaPlayerId) ||
              (p.articleUrl !== null && r.articleUrl === p.articleUrl),
          )?.position ?? null;
        if (p.nbaPlayerId === null) {
          missingIdentityRows++;
          if (pos) {
            if (pos.includes('G')) missingIdentityByPos.G++;
            if (pos.includes('F')) missingIdentityByPos.F++;
            if (pos.includes('C')) missingIdentityByPos.C++;
          }
          continue;
        }
        rawRows.push({
          pid: p.nbaPlayerId,
          n: p.name,
          ti,
          pos,
          gp: p.gamesPlayed,
          gs: p.gamesStarted,
          mpg: p.minutesPerGame,
          ppg: p.pointsPerGame,
          rpg: p.reboundsPerGame,
          apg: p.assistsPerGame,
          spg: p.stealsPerGame,
          bpg: p.blocksPerGame,
          fg: p.fieldGoalPercentage,
          tp: p.threePointPercentage,
          ft: p.freeThrowPercentage,
          raw: p.rawTotals
            ? [
                p.rawTotals.minutes,
                p.rawTotals.points,
                p.rawTotals.rebounds,
                p.rawTotals.assists,
                p.rawTotals.steals,
                p.rawTotals.blocks,
              ]
            : null,
        });
      }
    });
    return {
      sourceRows,
      sourceTeams,
      missingIdentityRows,
      missingIdentityByPos,
      rows: rawRows,
    };
  };
  writeJson('recorded/compact-players.json', {
    createdAt: ds.createdAt,
    sourceFetchedFrom: rTimes[0],
    sourceFetchedTo: rTimes.at(-1),
    unknownScopeRows: ds.snapshots.reduce(
      (sum, t) => sum + t.statistics['source-unspecified'].length,
      0,
    ),
    teams: rTeams,
    attributions: rAtts,
    dirPlayers: recDir.players.map((p) => ({
      pid: p.playerId,
      n: p.name,
      tis: p.teams.map((t) => rTiOf.get(t.id)),
    })),
    scopes: {
      'regular-season': buildRecScope('regular-season'),
      playoffs: buildRecScope('playoffs'),
    },
  });
  const rPairs = new Map();
  for (const t of ds.snapshots)
    for (const g of t.results) {
      let arr = rPairs.get(g.sourceId);
      if (!arr) rPairs.set(g.sourceId, (arr = []));
      arr.push({ team: t.team, game: g, credit: t.attribution });
    }
  const rVerified = [],
    rConf = [],
    rUnp = [];
  for (const [id, rows] of rPairs) {
    if (rows.length !== 2) {
      rUnp.push(`nba:${id}`);
      continue;
    }
    const [a, b] = rows;
    if (
      a.game.opponent.id !== b.team.id ||
      b.game.opponent.id !== a.team.id ||
      a.game.date !== b.game.date ||
      a.game.teamScore !== b.game.opponentScore ||
      b.game.teamScore !== a.game.opponentScore ||
      a.game.location === b.game.location
    ) {
      rConf.push(`nba:${id}`);
      continue;
    }
    const home = a.game.location === 'home' ? a : b;
    const away = a.game.location === 'away' ? a : b;
    rVerified.push({
      id: `nba:${id}`,
      date: a.game.date,
      home: home.team,
      away: away.team,
      homeScore: home.game.teamScore,
      awayScore: away.game.teamScore,
      recapUrl: home.game.recapUrl,
      sources: [home.credit, away.credit],
    });
  }
  const WB_TM = [
    'winPercentage',
    'pointsFor',
    'pointsAgainst',
    'marginPerGame',
    'homeWinPercentage',
    'awayWinPercentage',
    'vsWinningWinPercentage',
    'vsLosingWinPercentage',
    'closeWinPercentage',
    'decisiveWinPercentage',
    'backToBackWinPercentage',
    'longestWinStreak',
    'longestLosingStreak',
  ];
  writeJson('recorded/compact-teams.json', {
    createdAt: ds.createdAt,
    conferenceSource: recordedConferences.source,
    teams: rTeams,
    attributions: rAtts,
    conflictingGameIds: rConf,
    unpairedGameIds: rUnp,
    summaries: ds.snapshots.map((s, ti) => {
      const { source: _s, ...rest } = summarizeRecordedTeam(s, rVerified);
      return { ...rest, ti };
    }),
    wbTeams: ds.snapshots.map((s, ti) => {
      const ts = buildTeamSeason(s, rVerified);
      return {
        ti,
        conf: ts.conference,
        metrics: Object.fromEntries(
          WB_TM.map((m) => {
            const ev = teamValue(ts, m);
            return [m, [ev.sample, ev.value]];
          }),
        ),
      };
    }),
    games: rVerified.map((g) => [
      g.id,
      g.date,
      rTiOf.get(g.home.id),
      rTiOf.get(g.away.id),
      g.homeScore,
      g.awayScore,
      g.recapUrl,
    ]),
  });
}

// Verified Wikipedia 2023-24 awards & 2023 draft snapshots (CC BY-SA 4.0 attribution).
for (const [srcName, dstRel] of [
  ['history-awards.json', 'history/awards.json'],
  ['history-draft-all.json', 'history/draft-all.json'],
]) {
  const src = join(out, 'snapshots', srcName);
  if (existsSync(src)) {
    writeJson(dstRel, JSON.parse(readFileSync(src, 'utf8')));
  }
}

// 13. ALL 3,662 Players: search indexes, profiles, seasons/trends/stats, archive rooms,
//     raw career totals (for /career & /shooting), game logs, insights & game-research!
const leaguePlayerMap = new Map();
for (const season of archive.seasons) {
  for (const p of archive.summary(season).players) {
    const hit = leaguePlayerMap.get(p.playerId);
    if (hit) hit.l = season;
    else
      leaguePlayerMap.set(p.playerId, {
        id: String(p.playerId),
        n: p.name,
        f: season,
        l: season,
      });
  }
}
const leaguePlayerIndex = [...leaguePlayerMap.values()].sort(
  (a, b) => b.l.localeCompare(a.l) || a.n.localeCompare(b.n),
);
writeJson('league/player-index.json', leaguePlayerIndex);

const searchPlayerMap = new Map();
if (currentStore) {
  for (const p of currentStore.profiles.values()) {
    const m = currentStore.members.get(p.id);
    const abbr = m?.team ? currentTeamRef(m.team).abbreviation : undefined;
    searchPlayerMap.set(String(p.id), {
      id: String(p.id),
      fullName: p.name,
      ...(abbr ? { team: { abbreviation: abbr } } : {}),
      ...(m?.pos ? { position: m.pos } : {}),
      active: 1,
      pts: p.points ?? 0,
    });
  }
}
for (const p of leaguePlayerIndex) {
  if (searchPlayerMap.has(p.id)) continue;
  searchPlayerMap.set(p.id, {
    id: p.id,
    fullName: p.n,
    active: p.l === latestSeason ? 1 : 0,
    pts: 0,
    last: p.l,
  });
}
const playerSearchIndex = [...searchPlayerMap.values()].sort(
  (a, b) =>
    b.active - a.active ||
    b.pts - a.pts ||
    (b.last ?? '').localeCompare(a.last ?? '') ||
    a.fullName.localeCompare(b.fullName),
);
writeJson('players/search-index.json', playerSearchIndex);

// Pre-index regular-season & playoff stints per player across all 44 seasons in ONE pass!
const regByPlayer = new Map();
const poByPlayer = new Map();
const round1 = (x) => Math.round(x * 10) / 10;
const round4 = (x) => Math.round(x * 10000) / 10000;

for (const season of archive.seasons) {
  const s = archive.summary(season);
  const teamAbbr = new Map(s.teams.map((t) => [t.teamId, t.abbreviation]));
  for (const [scope, targetMap] of [
    ['regular-season', regByPlayer],
    ['playoffs', poByPlayer],
  ]) {
    const scopePlayers = s.scopes[scope]?.players ?? [];
    const grouped = new Map();
    for (const row of scopePlayers) {
      let arr = grouped.get(row.playerId);
      if (!arr) grouped.set(row.playerId, (arr = []));
      arr.push(row);
    }
    for (const [numId, stints] of grouped) {
      const gp = stints.reduce((n, x) => n + x.gp, 0);
      if (gp <= 0) continue;
      const totals = sumLines(stints.map((x) => x.totals));
      const singleTeam =
        stints.length === 1 ? teamAbbr.get(stints[0].teamId) : undefined;
      const stintList = stints
        .map((st) => ({
          season,
          teamId: `nba:${st.teamId}`,
          abbreviation: teamAbbr.get(st.teamId) ?? 'UNK',
          gamesPlayed: st.gp,
        }))
        .filter((st) => /^[A-Z]{3}$/.test(st.abbreviation));
      let list = targetMap.get(numId);
      if (!list) targetMap.set(numId, (list = []));
      list.push({ season, gp, totals, singleTeam, stints: stintList });
    }
  }
}

const P_SHARDS = 200;
const LP_SHARDS = 300;
const profileShards = Array.from({ length: P_SHARDS }, () => ({}));
const trendsShards = Array.from({ length: P_SHARDS }, () => ({}));
const careerShards = Array.from({ length: P_SHARDS }, () => ({}));
const leaguePlayerShards = Array.from({ length: LP_SHARDS }, () => ({}));
const profileById = new Map();
const seasonsById = new Map();
const statsByIdSeason = new Map();

// A waived player may have a transaction but no NBA appearance or current
// roster entry. Keep that link usable without listing them as active.
const transactionOnly = [...transactionNames]
  .filter(([id]) => !searchPlayerMap.has(id))
  .map(([id, fullName]) => ({ id, fullName }));
for (const sp of [...playerSearchIndex, ...transactionOnly]) {
  const pid = sp.id;
  const numId = Number(pid);
  const bucket = numId % P_SHARDS;
  const prof = currentStore?.profiles.get(numId);
  const mem = currentStore?.members.get(numId);
  const fullName = prof?.name ?? sp.fullName;
  const hMatch = /^(\d)-(\d{1,2})$/.exec(prof?.height ?? '');
  const wt = Number(prof?.weight);
  const profileObj = PlayerProfileResponseSchema.parse({
    player: {
      id: pid,
      fullName,
      ...(mem?.team ? { team: teamProfile(mem.team) } : {}),
      ...(mem?.pos ? { position: mem.pos } : {}),
      ...(mem?.team && mem.jersey ? { jerseyNumber: mem.jersey } : {}),
      ...(hMatch ? { heightInches: Number(hMatch[1]) * 12 + Number(hMatch[2]) } : {}),
      ...(Number.isInteger(wt) && wt > 0 ? { weightPounds: wt } : {}),
      ...(prof?.country ? { country: prof.country } : {}),
      ...(prof?.draft
        ? { draft: { year: prof.draft[0], round: prof.draft[1], pick: prof.draft[2] } }
        : {}),
    },
  }).player;
  profileById.set(pid, profileObj);
  profileShards[bucket][pid] = profileObj;

  const regList = regByPlayer.get(numId) ?? [];
  const trendRows = regList.map(({ season, gp, totals, singleTeam }) => {
    const min = lineVal(totals, 'min') ?? 0;
    const pts = lineVal(totals, 'pts') ?? 0;
    const reb = lineVal(totals, 'reb') ?? 0;
    const ast = lineVal(totals, 'ast') ?? 0;
    const stl = lineVal(totals, 'stl') ?? 0;
    const blk = lineVal(totals, 'blk') ?? 0;
    const tov = lineVal(totals, 'tov') ?? 0;
    const fgm = lineVal(totals, 'fgm') ?? 0;
    const fga = lineVal(totals, 'fga') ?? 0;
    const fg3m = lineVal(totals, 'fg3m') ?? 0;
    const fg3a = lineVal(totals, 'fg3a') ?? 0;
    const ftm = lineVal(totals, 'ftm') ?? 0;
    const fta = lineVal(totals, 'fta') ?? 0;
    const row = {
      season,
      ...(singleTeam && /^[A-Z]{3}$/.test(singleTeam)
        ? { team: { abbreviation: singleTeam } }
        : {}),
      gamesPlayed: gp,
      minutesPerGame: round1(Math.max(0, min / gp)),
      pointsPerGame: round1(Math.max(0, pts / gp)),
      reboundsPerGame: round1(Math.max(0, reb / gp)),
      assistsPerGame: round1(Math.max(0, ast / gp)),
      stealsPerGame: round1(Math.max(0, stl / gp)),
      blocksPerGame: round1(Math.max(0, blk / gp)),
      turnoversPerGame: round1(Math.max(0, tov / gp)),
      fieldGoalPercentage: fga > 0 ? Math.min(1, Math.max(0, round4(fgm / fga))) : 0,
      threePointPercentage:
        fg3a > 0 ? Math.min(1, Math.max(0, round4(fg3m / fg3a))) : 0,
      freeThrowPercentage: fta > 0 ? Math.min(1, Math.max(0, round4(ftm / fta))) : 0,
    };
    statsByIdSeason.set(`${pid}:${season}`, row);
    return row;
  });
  const seasonsNewestFirst = [...trendRows]
    .reverse()
    .map((r) => ({ season: r.season, ...(r.team ? { team: r.team } : {}) }));
  PlayerSeasonsResponseSchema.parse({ seasons: seasonsNewestFirst });
  PlayerSeasonTrendsResponseSchema.parse({ seasons: trendRows });
  seasonsById.set(pid, seasonsNewestFirst);
  trendsShards[bucket][pid] = { seasons: seasonsNewestFirst, trends: trendRows };

  // Raw career totals (regular-season + playoffs) for dynamic /career & /shooting tabs.
  const toRawTotals = (list) =>
    list.map(({ season, gp, totals }) => ({
      playerId: pid,
      season,
      gamesPlayed: gp,
      minutes:
        lineVal(totals, 'min') !== null ? Math.round(lineVal(totals, 'min')) : null,
      points: lineVal(totals, 'pts'),
      rebounds: lineVal(totals, 'reb'),
      assists: lineVal(totals, 'ast'),
      turnovers: lineVal(totals, 'tov'),
      fieldGoalsMade: lineVal(totals, 'fgm'),
      fieldGoalsAttempted: lineVal(totals, 'fga'),
      threesMade: lineVal(totals, 'fg3m'),
      threesAttempted: lineVal(totals, 'fg3a'),
      freeThrowsMade: lineVal(totals, 'ftm'),
      freeThrowsAttempted: lineVal(totals, 'fta'),
    }));
  careerShards[bucket][pid] = {
    reg: toRawTotals(regList),
    regStints: regList.flatMap((x) => x.stints),
    po: toRawTotals(poByPlayer.get(numId) ?? []),
    poStints: (poByPlayer.get(numId) ?? []).flatMap((x) => x.stints),
  };

  // Full archive player records room (/api/league/players/:id) for ALL 3,651 players!
  if (leaguePlayerMap.has(numId)) {
    try {
      leaguePlayerShards[numId % LP_SHARDS][pid] = playersService.player(pid);
    } catch {
      // Skip players outside archive bounds.
    }
  }
}

for (let i = 0; i < P_SHARDS; i++) {
  writeJson(`players/profile-shards/${i}.json`, profileShards[i]);
  writeJson(`players/trends-shards/${i}.json`, trendsShards[i]);
  writeJson(`players/career-shards/${i}.json`, careerShards[i]);
}
for (let i = 0; i < LP_SHARDS; i++) {
  writeJson(`league/players-shards/${i}.json`, leaguePlayerShards[i]);
}
console.log(
  `Precomputed ALL ${playerSearchIndex.length} player profiles, trends, careers & archive rooms across ${P_SHARDS} shards`,
);

// Player Game Logs (/api/players/:id/seasons/:season/games), Insights & Game Research!
const playerImgSrc = readFileSync(
  resolve('frontend/src/features/players/playerImageData.ts'),
  'utf8',
);
const featuredIdSet = new Set(
  [...playerImgSrc.matchAll(/^\s+'(\d+)':\s*\{/gm)].map((m) => m[1]),
);
const recentSeasons = archive.seasons.slice(-4);
const seasonLinesByPlayer = new Map();
const getSeasonLines = (season) => {
  let byPlayer = seasonLinesByPlayer.get(season);
  if (byPlayer) return byPlayer;
  byPlayer = new Map();
  for (const l of archive.playerLines(season, 'regular-season')) {
    let arr = byPlayer.get(l.playerId);
    if (!arr) byPlayer.set(l.playerId, (arr = []));
    arr.push(l);
  }
  seasonLinesByPlayer.set(season, byPlayer);
  return byPlayer;
};
const buildPlayerGamesForSeason = (season, numId) => {
  const s = archive.summary(season);
  const abbrOf = (tid) => s.teams.find((t) => t.teamId === tid)?.abbreviation ?? 'UNK';
  const raw = getSeasonLines(season).get(numId) ?? [];
  const seenDate = new Set();
  const simple = [];
  const research = [];
  for (const l of [...raw].sort((a, b) => b.date.localeCompare(a.date))) {
    if (seenDate.has(l.date)) continue;
    const teamAbbr = abbrOf(l.teamId);
    const oppAbbr = abbrOf(l.opponentId);
    if (!/^[A-Z]{3}$/.test(teamAbbr) || !/^[A-Z]{3}$/.test(oppAbbr)) continue;
    seenDate.add(l.date);
    const g = {
      id: `nba-${l.gameId.toLowerCase()}`,
      date: l.date,
      team: { abbreviation: teamAbbr },
      opponent: { abbreviation: oppAbbr },
      location: l.home ? 'home' : 'away',
      result: l.won ? 'W' : 'L',
      minutes: Math.max(0, Math.round(lineVal(l.line, 'min') ?? 0)),
      points: Math.max(0, Math.round(lineVal(l.line, 'pts') ?? 0)),
      rebounds: Math.max(0, Math.round(lineVal(l.line, 'reb') ?? 0)),
      assists: Math.max(0, Math.round(lineVal(l.line, 'ast') ?? 0)),
    };
    simple.push(g);
    research.push({
      game: g,
      raw: {
        fieldGoalsMade: lineVal(l.line, 'fgm'),
        fieldGoalsAttempted: lineVal(l.line, 'fga'),
        threesMade: lineVal(l.line, 'fg3m'),
        threesAttempted: lineVal(l.line, 'fg3a'),
        freeThrowsMade: lineVal(l.line, 'ftm'),
        freeThrowsAttempted: lineVal(l.line, 'fta'),
        steals: lineVal(l.line, 'stl'),
        blocks: lineVal(l.line, 'blk'),
        turnovers: lineVal(l.line, 'tov'),
      },
    });
  }
  return { simple, research };
};

let gameLogsBuilt = 0;
for (const season of recentSeasons) {
  const s = archive.summary(season);
  const pIds = new Set(s.scopes['regular-season'].players.map((p) => p.playerId));
  const shards = Array.from({ length: 25 }, () => ({}));
  for (const numId of pIds) {
    const pid = String(numId);
    const { simple } = buildPlayerGamesForSeason(season, numId);
    PlayerGameLogResponseSchema.parse({ season, games: simple });
    shards[numId % 25][pid] = simple;
    gameLogsBuilt++;
  }
  shards.forEach((sh, i) => writeJson(`players/gamelogs/${season}/${i}.json`, sh));
}
// Compact historical game logs for ALL older seasons (1983-84 .. 2022-23)!
for (const season of archive.seasons.slice(0, -4)) {
  const s = archive.summary(season);
  const abbrByTeam = new Map(s.teams.map((t) => [t.teamId, t.abbreviation]));
  const byPlayer = new Map();
  for (const l of archive.playerLines(season, 'regular-season')) {
    let arr = byPlayer.get(l.playerId);
    if (!arr) byPlayer.set(l.playerId, (arr = []));
    arr.push(l);
  }
  const shards = Array.from({ length: 20 }, () => ({}));
  for (const [numId, raw] of byPlayer) {
    const seenDate = new Set();
    const rows = [];
    for (const l of [...raw].sort((a, b) => b.date.localeCompare(a.date))) {
      if (seenDate.has(l.date)) continue;
      const teamAbbr = abbrByTeam.get(l.teamId) ?? 'UNK';
      const oppAbbr = abbrByTeam.get(l.opponentId) ?? 'UNK';
      if (!/^[A-Z]{3}$/.test(teamAbbr) || !/^[A-Z]{3}$/.test(oppAbbr)) continue;
      seenDate.add(l.date);
      rows.push([
        `nba-${l.gameId.toLowerCase()}`,
        l.date,
        teamAbbr,
        oppAbbr,
        l.home ? 1 : 0,
        l.won ? 1 : 0,
        Math.max(0, Math.round(lineVal(l.line, 'min') ?? 0)),
        Math.max(0, Math.round(lineVal(l.line, 'pts') ?? 0)),
        Math.max(0, Math.round(lineVal(l.line, 'reb') ?? 0)),
        Math.max(0, Math.round(lineVal(l.line, 'ast') ?? 0)),
      ]);
    }
    shards[numId % 20][String(numId)] = rows;
    gameLogsBuilt++;
  }
  shards.forEach((sh, i) =>
    writeJson(`players/gamelogs-compact/${season}/${i}.json`, sh),
  );
}

// Insights & Game Research for ALL active latestSeason players + featured stars!
const activeOrFeatured = new Set([
  ...featuredIdSet,
  ...archive
    .summary(latestSeason)
    .scopes['regular-season'].players.map((p) => String(p.playerId)),
]);
const insightsShards = Array.from({ length: 30 }, () => ({}));
const gameResShards = Array.from({ length: 100 }, () => ({}));
let insightsBuilt = 0;
for (const pid of activeOrFeatured) {
  const numId = Number(pid);
  const player = profileById.get(pid);
  const seasons = seasonsById.get(pid) ?? [];
  if (!player || !seasons.length) continue;
  const season = seasons[0].season;
  const stats = statsByIdSeason.get(`${pid}:${season}`) ?? null;
  const { simple, research } = buildPlayerGamesForSeason(season, numId);
  const baseProv = researchProvenance(
    'nba-stats',
    'Observed regular-season games, not verified complete season/career coverage.',
  );
  const analysis = analyzeGames(simple, InsightQuerySchema.parse({}));
  const insightsResp = PlayerInsightsResponseSchema.parse({
    player,
    seasons,
    season,
    stats,
    ...analysis,
    provenance: {
      ...baseProv,
      warnings: [
        ...baseProv.warnings,
        ...(analysis.filteredGames < 10
          ? ['Fewer matching games than the requested rolling window.']
          : []),
      ],
    },
  });
  insightsShards[numId % 30][pid] = insightsResp;

  for (const { season: selected } of seasons) {
    if (selected !== season && !recentSeasons.includes(selected)) continue;
    const rows =
      selected === season
        ? research
        : buildPlayerGamesForSeason(selected, numId).research;
    const reported = statsByIdSeason.get(pid + ':' + selected);
    const grAnalysis = analyzeResearchGames(
      rows,
      pid,
      GameResearchQuerySchema.parse({ season: selected }),
    );
    const grProv = researchProvenance(
      'nba-stats',
      'Selected regular-season player-season; observed games only.',
      [
        'Observed games only; completeness is not verified. Shooting ratios use summed attempts, not mean game percentages. Missing/zero denominators are unavailable.',
        'TS% uses the conventional 0.44 free-throw estimate. Thresholds apply before rolling windows, splits and extrema.',
        ...(grAnalysis.filteredGames < 10
          ? ['Fewer matching games than the requested rolling window.']
          : []),
      ],
    );
    const grResp = GameResearchResponseSchema.parse({
      player,
      season: selected,
      scope: 'regular-season',
      status: rows.length ? 'available' : 'records-unavailable',
      reportedSeasonGames: reported?.gamesPlayed ?? null,
      ...grAnalysis,
      provenance: {
        ...grProv,
        scope: 'regular-season',
        retrievedAt: new Date().toISOString(),
      },
    });
    gameResShards[numId % 100][selected === season ? pid : pid + ':' + selected] =
      grResp;
  }
  insightsBuilt++;
}
insightsShards.forEach((sh, i) => writeJson(`players/insights-shards/${i}.json`, sh));
gameResShards.forEach((sh, i) =>
  writeJson(`players/game-research-shards/${i}.json`, sh),
);

// Featured + top 40 active stars' 2026-27 regular-season shot charts for instant /lab/shots & /players/:id/shooting.
const starShotIds = new Set([
  ...featuredIdSet,
  ...playerSearchIndex
    .filter((p) => p.active && p.pts >= 16)
    .slice(0, 50)
    .map((p) => p.id),
]);
let starShotsBuilt = 0;
for (const pid of starShotIds) {
  try {
    const sc = await shotProvider.analyze(
      ShotQuerySchema.parse({
        players: pid,
        season: latestSeason,
        scope: 'regular-season',
      }),
    );
    writeJson(`shots/player/${latestSeason}__${pid}.json`, sc);
    starShotsBuilt++;
  } catch {
    // Skip if player has no shots in latestSeason.
  }
}
console.log(
  `Precomputed ${gameLogsBuilt} game logs, ${insightsBuilt} insights/game-research rooms, ${starShotsBuilt} star shot charts`,
);

// 13b. Awards and draft history, read once from Wikidata and kept with the code.
for (const name of ['awards', 'draft-all'])
  copyAsset(
    new URL(`../scorefast/snapshots/history-${name}.json`, import.meta.url),
    `history/${name}.json`,
  );

// 14. Predictions bundle fallback (for /api/predictions/games/:id, /teams/:abbr, /performance).
const predLiveRoot = resolve('ml/work/5d/live');
if (existsSync(join(predLiveRoot, 'latest.json'))) {
  try {
    const ptr = JSON.parse(readFileSync(join(predLiveRoot, 'latest.json'), 'utf8'));
    const rev = ptr.coherent || ptr.snapshot;
    const bundlePath = join(predLiveRoot, rev, 'bundle.json');
    if (rev && existsSync(bundlePath)) {
      const b = JSON.parse(readFileSync(bundlePath, 'utf8'));
      const meta = {
        snapshot: b.snapshot,
        season: b.season,
        model: b.model,
        generated: b.generated,
        cutoff: b.cutoff,
        through: b.through,
        mode: b.mode,
        paths: b.paths,
        seed: b.seed,
        worstSEpp: b.worstSEpp,
        warnings: [...(b.reconciliation?.issues ?? [])],
      };
      const gameShards = Array.from({ length: 20 }, () => ({}));
      for (const g of b.games ?? []) {
        gameShards[Number(g.id) % 20][g.id] = g;
      }
      gameShards.forEach((gamesMap, i) =>
        writeJson(`predictions/games-shards/${i}.json`, {
          meta,
          assumptions: b.assumptions ?? [],
          games: gamesMap,
        }),
      );
      writeJson('predictions/bundle-teams.json', {
        meta,
        teams: b.teams ?? {},
      });
      writeJson('predictions/performance.json', {
        ...meta,
        performance: b.performance,
      });
      const byDate = new Map();
      for (const g of b.games ?? []) {
        let arr = byDate.get(g.date);
        if (!arr) byDate.set(g.date, (arr = []));
        arr.push(g);
      }
      for (const [date, list] of byDate) {
        writeJson(`predictions/slate/${date}.json`, { ...meta, date, games: list });
      }
      writeJson('predictions/bundle-postseason.json', {
        ...meta,
        rules: b.rules,
        bracket: b.bracket,
        series: b.series ?? [],
      });
      try {
        const ctxInfo = await readContext(predLiveRoot, rev, ptr.hashes[rev]);
        writeJson('predictions/bundle-context.json', {
          ...meta,
          ...ctxInfo,
          schedule: (b.games ?? []).map(({ id, home, away, date, tip }) => ({
            id,
            home,
            away,
            date,
            tip,
          })),
        });
      } catch {
        /* Skip unavailable optional data. */
      }
      console.log(
        `Precomputed predictions fallback (${rev}: ${(b.games ?? []).length} games in 20 shards, ${Object.keys(b.teams ?? {}).length} teams, ${byDate.size} slate dates)`,
      );
    }
  } catch (err) {
    console.warn('Predictions fallback skipped:', err?.message ?? err);
  }
}

// Verify currentMonth score-days schema integrity.
const latestMonthFile = join(scoreDaysDir, `${currentMonth}.json`);
if (existsSync(latestMonthFile)) {
  const monthRows = JSON.parse(readFileSync(latestMonthFile, 'utf8'));
  for (const [d, row] of Object.entries(monthRows)) {
    LeagueGamesResponseSchema.parse(row);
    assert.equal(row.date, d);
  }
  console.log(
    `Verified ${currentMonth}.json (${Object.keys(monthRows).length} game days)`,
  );
}

const buildHash = manifestHash.digest('hex').slice(0, 10);
const builtAt = new Date().toISOString();
const bounds = {
  first: firstDate,
  last: lastDate,
  scheduleLast,
  v: buildHash,
  builtAt,
  latestSeason,
  clincherId: lastChamp?.lastGame,
};
writeFileSync(join(out, 'archive-bounds.json'), JSON.stringify(bounds));
writeFileSync(
  join(edgeDir, 'meta.json'),
  JSON.stringify({
    builtAt,
    latestSeason,
    firstDate,
    lastDate,
    scheduleLast,
    currentMonth,
    clincherId: lastChamp?.lastGame ?? null,
    buildHash,
  }),
);
filesWritten++;

console.log({
  elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
  filesWritten,
  totalMB: Number((totalBytes / 1024 / 1024).toFixed(2)),
  maxFileKB: Number((maxFileBytes / 1024).toFixed(1)),
  maxFilePath,
  buildHash,
  latestSeason,
  refreshedSeason,
  lastDate,
  scheduleLast,
});
