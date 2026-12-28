import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { LeagueArchive } from '../backend/src/features/league/league-archive';
import { LeagueExtras } from '../backend/src/features/league/league-extras';
import {
  LINE_FIELDS,
  lineValue,
  LEAGUE_SCOPES,
} from '../backend/src/features/league/league-data';
import { copy, capture } from './capture';
const save = (p: string, x: unknown) =>
  writeFileSync('ml/work/' + p + '.json', JSON.stringify(x));
const update = new LeagueArchive(pathToFileURL(resolve(copy) + '/'));
const archive = new LeagueArchive(undefined, update),
  extras = new LeagueExtras();
const play = extras.postseason()!.playIn;
const shipped = new LeagueArchive().seasonGames('2026-27').scopes['regular-season']
  .games;
const accepted = new Set(
  update.seasonGames('2026-27').scopes['regular-season'].games.map((g) => g[0]),
);
assert(shipped.every((g) => accepted.has(g[0])));
for (const season of archive.seasons) {
  const summary = archive.summary(season),
    data = archive.seasonGames(season);
  assert.equal(data.season, season);
  const games = [],
    held = [],
    excluded = [];
  for (const competition of LEAGUE_SCOPES) {
    const scope = data.scopes[competition];
    if (!scope) continue;
    const info = summary.scopes[competition]!;
    assert.equal(scope.games.length, info.gameCount);
    excluded.push(...info.quarantined);
    const disputes = info.sourceTotalsCheck?.disputes ?? [];
    held.push(...disputes.filter((d) => d.held.length));
    const invalid = new Set([
      ...info.incompleteBoxGames,
      ...disputes
        .filter((d) => d.held.includes('min'))
        .flatMap((d) => (d.conflicts?.length ? d.conflicts : d.games)),
    ]);
    const boxes = new Map(),
      minutes = new Map();
    for (const [id, t, ...line] of scope.teamLines) {
      assert.equal(line.length, LINE_FIELDS.length);
      boxes.set(
        id + t,
        Object.fromEntries(LINE_FIELDS.map((k) => [k, lineValue(line, k)])),
      );
    }
    if (season >= '2023')
      for (const [id, p, t, ...line] of scope.playerLines) {
        if (!minutes.has(id + t)) minutes.set(id + t, {});
        minutes.get(id + t)[p] = lineValue(line, 'min');
      }
    for (const [id, date, h, a, hp, ap, n] of scope.games) {
      const box = [boxes.get(id + h), boxes.get(id + a)];
      assert(box[0].pts === hp && box[1].pts === ap && hp !== ap && h !== a);
      games.push({
        id,
        date,
        h,
        a,
        hp,
        ap,
        neutral: !!n,
        competition,
        box,
        minutes: invalid.has(id) ? null : [minutes.get(id + h), minutes.get(id + a)],
      });
    }
  }
  for (const g of play.filter((g) => g.season === season))
    games.push({
      id: g.gameId,
      date: g.date,
      h: g.homeId,
      a: g.awayId,
      hp: g.homeScore,
      ap: g.awayScore,
      neutral: season === '2019-20',
      competition: 'play-in',
      box: null,
      minutes: null,
    });
  save(season, {
    games,
    held,
    excluded,
    teams: Object.fromEntries(summary.teams.map((t) => [t.teamId, t.abbreviation])),
    names: Object.fromEntries(summary.players.map((p) => [p.playerId, p.name])),
  });
}
save('snapshot', {
  ...capture,
  index: archive.index,
  postseason: extras.index!.postseasonSha256,
  shippedOverlap: shipped.length,
});
console.log('exported', archive.seasons.length);
