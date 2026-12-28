// Offline audit. Redirect stdout to retain the season, scope, team and player detail.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
const dir = new URL('../backend/src/features/league/data/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', dir)));
const metrics =
  'min fgm fga fg3m fg3a ftm fta oreb dreb reb ast stl blk tov pf pts pm'.split(' ');
let games = 0,
  incomplete = 0,
  teamOnly = 0,
  rows = 0;
for (const entry of index.seasons) {
  const read = (kind) => {
    const b = readFileSync(new URL(`${entry.season}.${kind}.json.gz`, dir));
    if (createHash('sha256').update(b).digest('hex') !== entry[kind + 'Sha256'])
      throw Error(entry.season);
    return JSON.parse(gunzipSync(b));
  };
  const summary = read('summary'),
    boxes = read('games');
  const reg = summary.scopes['regular-season'];
  if (reg.incompleteBoxGames.length / reg.gameCount > 0.005) teamOnly++;
  for (const [scope, data] of Object.entries(boxes.scopes)) {
    if (!data) continue;
    const info = summary.scopes[scope];
    const ids = new Set(data.games.map((g) => g[0]));
    if (
      ids.size !== info.gameCount ||
      ids.size !== data.games.length ||
      data.teamLines.length !== ids.size * 2
    )
      throw Error(entry.season + scope);
    const counts = (lines, offset) => {
      const result = {};
      for (const l of lines) {
        if (!ids.has(l[0])) throw Error('Orphan ' + l[0]);
        const c = (result[l[1]] ??= { games: 0, missing: {} });
        c.games++;
        metrics.forEach((m, i) => {
          if (l[offset + i] == null) c.missing[m] = (c.missing[m] ?? 0) + 1;
        });
      }
      return result;
    };
    games += ids.size;
    rows += data.playerLines.length;
    incomplete += info.incompleteBoxGames.length;
    console.log(
      JSON.stringify({
        season: entry.season,
        scope,
        games: ids.size,
        through: info.lastDate,
        incomplete: info.incompleteBoxGames,
        quarantined: info.quarantined,
        teams: counts(data.teamLines, 2),
        players: counts(data.playerLines, 3),
      }),
    );
  }
  console.error(
    JSON.stringify({ through: entry.season, games, rows, incomplete, teamOnly }),
  );
}
