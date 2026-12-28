// Works out every number the project page uses, from the committed archives and the saved evaluation.
//   npm run build --workspace backend && node scripts/readme/facts.mjs <work>
// The season forecast is the one thing a clone does not hold, so it is read from the live site once
// and kept with its date in season.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EventArchive } from '../../backend/dist/features/event-archive/event-archive.js';

const work = resolve(process.argv[2] ?? '.readme');
mkdirSync(work, { recursive: true });
const site = 'https://nba-explorer.lorenzodarioben.workers.dev';
const archive = new EventArchive();
const save = (name, value) => {
  writeFileSync(join(work, `${name}.json`), JSON.stringify(value));
  console.log(name);
};
const clock = (s) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// Thirty seasons of regular-season shots on one grid of hexagons, 2.5 feet across the flats.
const FLAT = 25;
const STEP = (FLAT * Math.sqrt(3)) / 2;
const totals = { bytes: 0 };
const seasons = [];
const grids = [];
for (const s of archive.manifest.seasons) {
  for (const c of Object.values(s.shotCoverage))
    for (const k of ['eligible', 'reconciled', 'corrected', 'attempts', 'recovered'])
      totals[k] = (totals[k] ?? 0) + c[k];
  for (const c of Object.values(s.playCoverage)) {
    totals.events = (totals.events ?? 0) + c.events;
    totals.finals = (totals.finals ?? 0) + c.finalMatches;
  }
  for (const c of Object.values(s.stintCoverage)) {
    totals.stints = (totals.stints ?? 0) + c.stints;
    totals.verified = (totals.verified ?? 0) + c.verified;
  }
  totals.bytes += s.shots.bytes;
  if (s.season === '2026-27') continue;
  const t = archive.shots(s.season);
  const regular = t.header.games.map((g) => g[0][2] === '2');
  const cells = new Map();
  const tally = { all: 0, mid: 0, midPoints: 0, three: 0, threePoints: 0, rim: 0 };
  for (let i = 0; i < t.count; i++) {
    if (!regular[t.game[i]]) continue;
    const row = t.row(i);
    const kind = row.three
      ? 'three'
      : row.zone === 'Mid-Range'
        ? 'mid'
        : row.zone === 'Restricted Area'
          ? 'rim'
          : null;
    tally.all++;
    if (kind) tally[kind]++;
    if (row.made && kind && kind !== 'rim')
      tally[`${kind}Points`] += kind === 'three' ? 3 : 2;
    // Older seasons put every layup and dunk at exactly 0,0, so the rim cannot be compared by spot.
    if (row.x === null || row.y > 330 || Math.abs(row.x) > 250) continue;
    if (Math.hypot(row.x, row.y) < 40) continue;
    const j = Math.round(row.y / STEP);
    const q = Math.round(row.x / FLAT - (j & 1) / 2);
    const key = `${q},${j}`;
    if (!cells.has(key)) cells.set(key, [0, 0]);
    cells.get(key)[row.three ? 1 : 0]++;
  }
  seasons.push({
    season: s.season,
    attempts: tally.all,
    mid: tally.mid / tally.all,
    three: tally.three / tally.all,
    rim: tally.rim / tally.all,
    midPoints: tally.midPoints / tally.mid,
    threePoints: tally.threePoints / tally.three,
  });
  grids.push(
    Object.fromEntries(
      [...cells].map(([k, [two, three]]) => [k, [two / tally.all, three / tally.all]]),
    ),
  );
}
save('totals', { ...totals, seasons: archive.manifest.seasons.length });
save('seasons', seasons);
save('grids', { flat: FLAT, step: STEP, grids });

// One player's attempts in one game.
const shotsOf = (season, game, player) => {
  const t = archive.shots(season);
  const g = t.gameAt(game);
  const out = [];
  for (let i = 0; i < t.count; i++)
    if (t.game[i] === g && t.header.players[t.player[i]][0] === player)
      out.push(t.row(i));
  return out;
};
save(
  'kawhi',
  shotsOf('2018-19', '0041800217', 202695).map((r) => ({
    period: r.period,
    clock: clock(r.clock),
    made: r.made,
    three: r.three,
    x: r.x,
    y: r.y,
    action: r.action,
  })),
);

// 22 January 2006, one scoring play at a time. The archive lists the home side first.
const game = [];
let before = [0, 0];
for (const e of archive.plays('0020500591')) {
  if (!e.score) continue;
  const [home, away] = [e.score[0] - before[0], e.score[1] - before[1]];
  before = e.score;
  if (home <= 0 && away <= 0) continue;
  game.push({
    at: (e.period - 1) * 720 + 720 - e.remaining,
    period: e.period,
    clock: clock(e.remaining),
    points: home || away,
    side: home ? 'LAL' : 'TOR',
    bryant: e.playerId === '977',
    score: e.score,
  });
}
save('eightyone', game);

const study = JSON.parse(readFileSync('ml/PASS_5D_RESULTS.json', 'utf8'));
save('calibration', study.game.stack.deciles);

if (!existsSync(join(work, 'season.json'))) {
  const live = await (await fetch(`${site}/api/predictions/season`)).json();
  save('season', { through: live.through, paths: live.paths, titles: live.titles });
}
if (!existsSync(join(work, 'champions.json'))) {
  const { champions } = await (await fetch(`${site}/api/league/honours`)).json();
  save(
    'champions',
    champions
      .map((c) => ({
        season: c.season,
        team: c.champion.abbreviation,
        name: c.champion.name,
      }))
      .reverse(),
  );
}
