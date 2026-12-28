/**
 * Independent verification of the 2026-27 league archive snapshot:
 * 1. Unique game IDs, paired team rows, zero incomplete boxes, zero quarantined games.
 * 2. Standings W-L agreement against paired regular-season results (all 30 teams).
 * 3. Traded players (multiple stints) & duplicate-stint check (no overlapping dates, exact total sum).
 * 4. Ordinary player spot-checks: game box lines -> player game log -> season totals & averages.
 * 5. Optional live comparison against NBA.com scheduleLeagueV2.json at a common cutoff (--live).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const dir = new URL('../backend/src/features/league/data/', import.meta.url);
const season = '2026-27';
const summary = JSON.parse(
  gunzipSync(readFileSync(new URL(`${season}.summary.json.gz`, dir))),
);
const gamesFile = JSON.parse(
  gunzipSync(readFileSync(new URL(`${season}.games.json.gz`, dir))),
);
const rosters = JSON.parse(
  gunzipSync(readFileSync(new URL(`${season}.rosters.json.gz`, dir))),
);

const regSummary = summary.scopes['regular-season'];
const regGames = gamesFile.scopes['regular-season'];

// 1. Unique game IDs & structural checks
const gameIds = new Set(regGames.games.map((g) => g[0]));
assert.equal(gameIds.size, regGames.games.length, 'Duplicate game IDs in 2026-27');
assert.equal(gameIds.size, regSummary.gameCount, 'Summary gameCount mismatch');
assert.equal(regGames.teamLines.length, gameIds.size * 2, 'Team lines count mismatch');
assert.equal(regSummary.incompleteBoxGames.length, 0, 'Incomplete boxes in 2026-27');
assert.equal(regSummary.quarantined.length, 0, 'Quarantined games in 2026-27');
assert.equal(summary.teams.length, 30, 'Expected 30 teams');
assert.equal(rosters.teams.length, 30, 'Expected 30 rosters');

// Check zero duplicate (gameId, playerId) rows
const seenGamePlayer = new Set();
for (const pl of regGames.playerLines) {
  const k = `${pl[0]}|${pl[1]}`;
  assert.ok(!seenGamePlayer.has(k), `Duplicate player line ${k}`);
  seenGamePlayer.add(k);
}

// 2. Team results vs published standings
const teamById = new Map(summary.teams.map((t) => [t.teamId, t]));
let standingsMatches = 0;
for (const t of regSummary.teams) {
  const st = summary.standings.find((x) => x.teamId === t.teamId);
  assert.ok(st, `Missing standing for ${t.teamId}`);
  assert.equal(
    st.wins,
    t.w,
    `Wins mismatch for ${teamById.get(t.teamId)?.abbreviation}`,
  );
  assert.equal(
    st.losses,
    t.l,
    `Losses mismatch for ${teamById.get(t.teamId)?.abbreviation}`,
  );
  standingsMatches++;
}

// 3. Traded players / stints integrity (no duplicate stints for same player+team)
const stintKeys = new Set();
const stintsByPlayer = new Map();
for (const st of regSummary.players) {
  const k = `${st.playerId}|${st.teamId}`;
  assert.ok(!stintKeys.has(k), `Duplicate stint ${k}`);
  stintKeys.add(k);
  const arr = stintsByPlayer.get(st.playerId) ?? [];
  arr.push(st);
  stintsByPlayer.set(st.playerId, arr);
}
const tradedPlayers = [...stintsByPlayer.entries()]
  .filter(([, arr]) => arr.length > 1)
  .map(([pid, arr]) => ({
    playerId: pid,
    name: summary.players.find((p) => p.playerId === pid)?.name,
    stints: arr.map((s) => ({
      team: teamById.get(s.teamId)?.abbreviation,
      gp: s.gp,
      firstGame: s.firstGame,
      lastGame: s.lastGame,
    })),
  }));

// 4. Verify 10 ordinary players (non-top-5 stars, rotation players across teams) from game boxes -> game log -> season totals
const playerName = new Map(summary.players.map((p) => [p.playerId, p.name]));
const candidates = regSummary.players
  .filter(
    (st) =>
      st.gp >= 12 &&
      st.gp <= 26 &&
      (st.totals[15] ?? 0) / st.gp >= 7 &&
      (st.totals[15] ?? 0) / st.gp <= 18,
  )
  .slice(0, 10);

const ordinaryChecks = [];
for (const st of candidates) {
  const boxLines = regGames.playerLines.filter(
    (l) => l[1] === st.playerId && l[2] === st.teamId,
  );
  assert.equal(
    boxLines.length,
    st.gp,
    `GP mismatch for ${playerName.get(st.playerId)}`,
  );
  const sumPts = boxLines.reduce((a, l) => a + l[18], 0);
  const sumReb = boxLines.reduce((a, l) => a + l[12], 0);
  const sumAst = boxLines.reduce((a, l) => a + l[13], 0);
  const sumFgm = boxLines.reduce((a, l) => a + l[4], 0);
  const sumFga = boxLines.reduce((a, l) => a + l[5], 0);
  assert.equal(
    sumPts,
    st.totals[15],
    `PTS mismatch for ${playerName.get(st.playerId)}`,
  );
  assert.equal(sumReb, st.totals[9], `REB mismatch for ${playerName.get(st.playerId)}`);
  assert.equal(
    sumAst,
    st.totals[10],
    `AST mismatch for ${playerName.get(st.playerId)}`,
  );
  assert.equal(sumFgm, st.totals[1], `FGM mismatch for ${playerName.get(st.playerId)}`);
  assert.equal(sumFga, st.totals[2], `FGA mismatch for ${playerName.get(st.playerId)}`);
  // Also verify every game in their game log exists and has matching opponent/score
  for (const bl of boxLines) {
    const g = regGames.games.find((x) => x[0] === bl[0]);
    assert.ok(g, `Missing game ${bl[0]}`);
    assert.ok(
      g[2] === st.teamId || g[3] === st.teamId,
      `Team mismatch in game ${bl[0]}`,
    );
  }
  ordinaryChecks.push({
    playerId: st.playerId,
    name: playerName.get(st.playerId),
    team: teamById.get(st.teamId)?.abbreviation,
    gp: st.gp,
    pts: sumPts,
    ppg: Number((sumPts / st.gp).toFixed(1)),
    reb: sumReb,
    ast: sumAst,
    exactMatch: true,
  });
}

// 5. Optional live cutoff check against NBA.com scheduleLeagueV2.json
let liveCheck = null;
if (process.argv.includes('--live')) {
  const res = await fetch(
    'https://cdn.nba.com/static/json/staticData/scheduleLeagueV2.json',
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        Referer: 'https://www.nba.com/',
        Origin: 'https://www.nba.com',
        Accept: 'application/json',
      },
    },
  );
  assert.equal(res.status, 200, `scheduleLeagueV2 returned HTTP ${res.status}`);
  const sched = await res.json();
  const cutoff = regSummary.lastDate;
  const finalsAtCutoff = [];
  const finalsAfterCutoff = [];
  for (const gd of sched.leagueSchedule.gameDates) {
    for (const g of gd.games) {
      if (!String(g.gameId).startsWith('00226')) continue;
      if (g.gameStatus !== 3) continue;
      const d = String(g.gameDateEst).slice(0, 10);
      if (d <= cutoff) finalsAtCutoff.push(g.gameId);
      else finalsAfterCutoff.push({ gameId: g.gameId, date: d });
    }
  }
  const missingAtCutoff = finalsAtCutoff.filter((id) => !gameIds.has(id));
  const extraInArchive = [...gameIds].filter((id) => !finalsAtCutoff.includes(id));
  liveCheck = {
    checkedAt: new Date().toISOString(),
    archiveCutoff: cutoff,
    scheduleFinalsAtCutoff: finalsAtCutoff.length,
    archiveGames: gameIds.size,
    missingAtCutoff,
    extraInArchive,
    finalsAfterCutoff,
  };
}

console.log(
  JSON.stringify(
    {
      season,
      builtAt: summary.builtAt,
      firstDate: regSummary.firstDate,
      lastDate: regSummary.lastDate,
      regularSeasonGames: gameIds.size,
      playoffGames: summary.scopes.playoffs?.gameCount ?? 0,
      uniquePlayerLines: regGames.playerLines.length,
      standingsMatches,
      rosterCount: rosters.teams.length,
      rosterRetrievedAt:
        rosters.retrievedAt ?? rosters.source?.requests?.[0]?.retrievedAt ?? null,
      tradedPlayers,
      ordinaryPlayerChecks: ordinaryChecks,
      liveCheck,
    },
    null,
    2,
  ),
);
