import { LeagueService } from '../backend/dist/features/league/league-service.js';
import { LeagueGames } from '../backend/dist/features/league/league-games.js';
import { createTeamsRouter } from '../backend/dist/features/teams/teams-router.js';
import { LeagueGamesResponseSchema } from '@nba-performance-explorer/contracts';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';

const out = resolve(process.argv[2] || 'scorefast');
const dir = join(out, 'public', 'score-days');
mkdirSync(dir, { recursive: true });
const app = express().use('/api/teams', createTeamsRouter());
const directory = (await request(app).get('/api/teams').expect(200)).body;
assert.equal(directory.teams.length, 30);
const detail = (
  await request(app)
    .get('/api/teams/' + directory.teams[0].id)
    .expect(200)
).body;
writeFileSync(
  join(out, 'directory.json'),
  JSON.stringify({ ...directory, availability: detail.availability }),
);

// Run the actual scoreboard response builder offline. Index the line arrays
// by date once instead of allocating two full seasons on every click.
const league = new LeagueService(),
  archive = league.archive,
  games = new LeagueGames(league);
const lines = archive.playerLines.bind(archive),
  indexes = new Map();
let date;
archive.playerLines = (season, scope, player) => {
  if (player !== undefined) return lines(season, scope, player);
  const key = season + '/' + scope;
  if (!indexes.has(key)) {
    const byDay = new Map();
    for (const l of lines(season, scope)) {
      if (!byDay.has(l.date)) byDay.set(l.date, []);
      byDay.get(l.date).push(l);
    }
    indexes.set(key, byDay);
  }
  return indexes.get(key).get(date) ?? [];
};
let days = 0,
  count = 0,
  months = 0;
const latest = archive.seasons.at(-1);
const last = league.seasonInfo(latest).lastDate;
const first = league.seasonInfo(archive.seasons[0]).firstDate;
const data = new Map();
for (const season of [...archive.seasons].reverse()) {
  const info = league.seasonInfo(season);
  for (const day of games.seasonDates(season).keys()) {
    date = day;
    const row = await games.games(day);
    if (
      !row.games.length ||
      !row.games.every((g) => g.status === 'final' && g.source === 'archive')
    )
      continue;
    const month = day.slice(0, 7);
    if (!data.has(month)) data.set(month, {});
    row.coverage = 'Archived NBA.com results for ' + season + '.';
    row.provenance.coverage = row.coverage;
    row.provenance.retrievedAt = info.retrievedAt;
    data.get(month)[day] = LeagueGamesResponseSchema.parse(row);
    days++;
    count += row.games.length;
  }
  for (const key of [...indexes.keys()])
    if (key.slice(0, 7) >= season) indexes.delete(key);
  for (const [month, rows] of data) {
    if (month.slice(0, 4) < season.slice(0, 4)) continue;
    writeFileSync(join(dir, month + '.json'), JSON.stringify(rows));
    months++;
    data.delete(month);
  }
  for (const s of archive.summaries.keys()) if (s > season) archive.summaries.delete(s);
  for (const s of games.dateIndex.keys()) if (s > season) games.dateIndex.delete(s);
}
assert.equal(data.size, 0);
writeFileSync(join(out, 'archive-bounds.json'), JSON.stringify({ first, last }));
console.log({ first, last, days, count, months });
