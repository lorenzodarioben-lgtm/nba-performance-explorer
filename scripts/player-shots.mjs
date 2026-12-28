import { shotColumns } from '../backend/dist/features/event-archive/shot-row.js';

// Keep the full directory and coverage for denominators, but load attempts only
// for the selected players. Source order within each player is significant.
export function writePlayerShots(events, provider, season, writeJson) {
  const table = events.shots(season);
  const directories = {};
  for (const scope of events.scopes(season)) {
    const { teams, players } = provider.directory(season, scope);
    directories[scope] = { teams, players: players.map(({ id }) => ({ id })) };
  }
  const { sources, shots, shotCoverage } = events.entry(season);
  const teams = new Map();
  for (const dir of Object.values(directories)) {
    for (const { sourceId, abbreviation, name } of dir.teams)
      teams.set(sourceId, { teamId: Number(sourceId), abbreviation, name });
  }
  const prefix = 'shots/attempts/' + season;
  writeJson(prefix + '/index.json', {
    header: table.header,
    directories,
    teams: [...teams.values()],
    entry: { sources, shots, shotCoverage },
  });
  const shards = Array.from({ length: 32 }, () => ({}));
  for (let i = 0; i < table.count; i++) {
    const id = table.header.players[table.player[i]][0];
    const rows = (shards[id % 32][id] ??= []);
    for (const key of shotColumns) rows.push(table[key][i]);
  }
  shards.forEach((shard, i) => writeJson(prefix + '/' + i + '.json', shard));
}
