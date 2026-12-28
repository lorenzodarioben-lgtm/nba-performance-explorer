/**
 * Reproducible audit of every incomplete box-score game in the league archive.
 * Prints JSON lines (or summary with --summary) listing:
 *   season, scope, gameId, date, team, teamId, opponent, home,
 *   teamPts, sumPts, diffPts, teamFgm, sumFgm, teamFga, sumFga,
 *   teamFtm, sumFtm, teamFta, sumFta, playerCount, nullFields, reason, brefSlug
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const dir = new URL('../backend/src/features/league/data/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'));

// Map NBA archive team abbreviations to Basketball Reference boxscore slug codes
const BREF_HOME_CODE = {
  GOS: 'GSW',
  PHL: 'PHI',
  SAN: 'SAS',
  UTH: 'UTA',
  SDC: 'SDC',
  KCK: 'KCK',
  NJN: 'NJN',
  SEA: 'SEA',
  VAN: 'VAN',
  CHH: 'CHH',
  WSB: 'WSB',
  WAS: 'WAS',
  NOP: 'NOP',
  NOH: 'NOH',
  NOK: 'NOK',
  BKN: 'BRK',
  PHX: 'PHO',
  CHA: 'CHO',
};

function brefSlug(date, homeAbbr) {
  const ymd = date.replaceAll('-', '');
  const year = Number(date.slice(0, 4));
  let code = BREF_HOME_CODE[homeAbbr] ?? homeAbbr;
  if (homeAbbr === 'WAS' && year < 1997) code = 'WSB';
  if (homeAbbr === 'WAS' && date < '1997-07-01') code = 'WSB';
  if (homeAbbr === 'CHA' && date < '2014-07-01') code = 'CHA';
  return `${ymd}0${code}`;
}

const summaryOnly = process.argv.includes('--summary');
const bySeason = {};
const rows = [];

for (const entry of index.seasons) {
  const summary = JSON.parse(
    gunzipSync(readFileSync(new URL(`${entry.season}.summary.json.gz`, dir))),
  );
  const gamesFile = JSON.parse(
    gunzipSync(readFileSync(new URL(`${entry.season}.games.json.gz`, dir))),
  );
  const teamById = new Map(summary.teams.map((t) => [t.teamId, t]));

  for (const [scope, data] of Object.entries(gamesFile.scopes)) {
    if (!data) continue;
    const info = summary.scopes[scope];
    if (!info.incompleteBoxGames.length) continue;

    const incompleteSet = new Set(info.incompleteBoxGames);
    const gameById = new Map(data.games.map((g) => [g[0], g]));
    const teamLinesByGame = new Map();
    for (const tl of data.teamLines) {
      if (!incompleteSet.has(tl[0])) continue;
      if (!teamLinesByGame.has(tl[0])) teamLinesByGame.set(tl[0], []);
      teamLinesByGame.get(tl[0]).push(tl);
    }
    const playerLinesByGameTeam = new Map();
    for (const pl of data.playerLines) {
      if (!incompleteSet.has(pl[0])) continue;
      // playerLine layout: [gameId, playerId, teamId, ...LINE_FIELDS]
      const key = `${pl[0]}:${pl[2]}`;
      if (!playerLinesByGameTeam.has(key)) playerLinesByGameTeam.set(key, []);
      playerLinesByGameTeam.get(key).push(pl);
    }

    for (const gameId of info.incompleteBoxGames) {
      const g = gameById.get(gameId);
      const [, date, homeId, awayId, homeScore, awayScore] = g;
      const home = teamById.get(homeId);
      const away = teamById.get(awayId);
      const tls = teamLinesByGame.get(gameId) ?? [];

      const sideIssues = [];
      for (const tl of tls) {
        const teamId = tl[1];
        const t = teamById.get(teamId);
        const opp = teamId === homeId ? away : home;
        const pls = playerLinesByGameTeam.get(`${gameId}:${teamId}`) ?? [];
        // teamLine layout: [gameId, teamId, min, fgm, fga, fg3m, fg3a, ftm, fta, oreb, dreb, reb, ast, stl, blk, tov, pf, pts, pm]
        // playerLine layout: [gameId, teamId, playerId, min, fgm, fga, fg3m, fg3a, ftm, fta, oreb, dreb, reb, ast, stl, blk, tov, pf, pts, pm]
        const teamPts = tl[17];
        const teamFgm = tl[3];
        const teamFga = tl[4];
        const teamFtm = tl[7];
        const teamFta = tl[8];

        let sumPts = 0,
          sumFgm = 0,
          sumFga = 0,
          sumFtm = 0,
          sumFta = 0;
        let nullPts = 0,
          nullFgm = 0,
          nullFga = 0,
          nullFtm = 0,
          nullFta = 0;
        for (const pl of pls) {
          if (pl[18] == null) nullPts++;
          else sumPts += pl[18];
          if (pl[4] == null) nullFgm++;
          else sumFgm += pl[4];
          if (pl[5] == null) nullFga++;
          else sumFga += pl[5];
          if (pl[8] == null) nullFtm++;
          else sumFtm += pl[8];
          if (pl[9] == null) nullFta++;
          else sumFta += pl[9];
        }

        const issues = [];
        if (teamPts == null || nullPts > 0) issues.push(`nullPts(${nullPts})`);
        else if (sumPts !== teamPts)
          issues.push(`pts(${sumPts} vs ${teamPts}, diff=${sumPts - teamPts})`);
        if (teamFgm == null || nullFgm > 0) issues.push(`nullFgm(${nullFgm})`);
        else if (sumFgm !== teamFgm)
          issues.push(`fgm(${sumFgm} vs ${teamFgm}, diff=${sumFgm - teamFgm})`);
        if (teamFga == null || nullFga > 0) issues.push(`nullFga(${nullFga})`);
        else if (sumFga !== teamFga)
          issues.push(`fga(${sumFga} vs ${teamFga}, diff=${sumFga - teamFga})`);
        if (teamFtm == null || nullFtm > 0) issues.push(`nullFtm(${nullFtm})`);
        else if (sumFtm !== teamFtm)
          issues.push(`ftm(${sumFtm} vs ${teamFtm}, diff=${sumFtm - teamFtm})`);
        if (teamFta == null || nullFta > 0) issues.push(`nullFta(${nullFta})`);
        else if (sumFta !== teamFta)
          issues.push(`fta(${sumFta} vs ${teamFta}, diff=${sumFta - teamFta})`);

        if (issues.length) {
          sideIssues.push({
            teamId,
            abbr: t?.abbreviation ?? String(teamId),
            oppAbbr: opp?.abbreviation ?? '',
            home: teamId === homeId,
            playerCount: pls.length,
            teamPts,
            sumPts,
            diffPts: teamPts != null && nullPts === 0 ? sumPts - teamPts : null,
            issues,
          });
        }
      }

      const rec = {
        season: entry.season,
        scope,
        gameId,
        date,
        matchup: `${away?.abbreviation ?? awayId} ${awayScore} @ ${home?.abbreviation ?? homeId} ${homeScore}`,
        brefSlug: brefSlug(date, home?.abbreviation ?? ''),
        sides: sideIssues,
      };
      rows.push(rec);
      const key = `${entry.season} ${scope}`;
      bySeason[key] = (bySeason[key] ?? 0) + 1;
    }
  }
}

if (summaryOnly) {
  console.log(JSON.stringify({ total: rows.length, bySeason }, null, 2));
} else {
  for (const r of rows) console.log(JSON.stringify(r));
  console.error(JSON.stringify({ total: rows.length, bySeason }));
}
