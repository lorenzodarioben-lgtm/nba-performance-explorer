import { ShotQuerySchema, shotGameCohort } from '@nba-performance-explorer/contracts';
import { ShotArchiveProvider } from '../backend/dist/features/shot-archive/shot-provider.js';
import {
  shotColumns,
  shotRow,
} from '../backend/dist/features/event-archive/shot-row.js';

export async function gameEvents(id, load) {
  if (!/^00[245]\d{7}$/.test(id)) return null;
  const key = id.slice(0, 5) + '_' + Math.floor(Number(id.slice(5)) / 25);
  return (await load('/edge-data/league/events/' + key + '.json'))?.[id];
}

// The same provider as the Node API filters, groups, paginates and validates.
// Load only the selected game or the players being compared.
export async function playerShots(params, load) {
  if (new Set(params.keys()).size !== params.size) return null;
  const cohort = shotGameCohort(params.get('game') ?? '');
  const parsed = ShotQuerySchema.safeParse({
    ...cohort,
    ...Object.fromEntries(params),
  });
  if (!parsed.success || (!parsed.data.players && !parsed.data.game)) return null;
  const q = parsed.data;
  if (q.game && (q.vs || cohort?.season !== q.season || cohort.scope !== q.scope))
    return null;
  const gameId = q.game?.slice(4);
  const seasons = new Map([[q.season, new Set(q.players)]]);
  if (q.vs) {
    if (!seasons.has(q.vs.season)) seasons.set(q.vs.season, new Set());
    seasons.get(q.vs.season).add(q.vs.player);
  }
  const data = new Map();
  await Promise.all(
    [...seasons].map(async ([season, ids]) => {
      const prefix = '/edge-data/shots/attempts/' + season + '/';
      const buckets = [...new Set([...ids].map((id) => Number(id) % 32))];
      const [meta, ...parts] = await Promise.all([
        load(prefix + 'index.json'),
        ...(gameId
          ? [gameEvents(gameId, load)]
          : buckets.map((name) => load(prefix + name + '.json'))),
      ]);
      if (!meta || parts.some((part) => !part)) return;
      const table = {
        header: meta.header,
        count: 0,
        gameAt: (id) => (id === gameId ? 0 : undefined),
        playerAt: (id) => meta.header.players.findIndex(([pid]) => pid === id),
        row: (i) => shotRow(table, i),
      };
      for (const key of shotColumns) table[key] = [];
      const selections = gameId
        ? [parts[0].rows]
        : [...ids].map((id) => parts[buckets.indexOf(Number(id) % 32)][id]);
      for (const rows of selections) {
        if (!rows || rows.length % shotColumns.length) return;
        for (let i = 0; i < rows.length; i += shotColumns.length) {
          for (let k = 0; k < shotColumns.length; k++)
            table[shotColumns[k]].push(rows[i + k]);
          table.count++;
        }
      }
      data.set(season, { ...meta, table });
    }),
  );
  if (data.size !== seasons.size) return null;
  class PlayerStudy extends ShotArchiveProvider {
    directory(season, scope) {
      return data.get(season).directories[scope];
    }
  }
  const provider = new PlayerStudy(
    {
      seasonOfGame: (id) => (id === gameId ? q.season : null),
      scopes: (season) => Object.keys(data.get(season).directories),
      entry: (season) => data.get(season).entry,
      shots: (season) => data.get(season).table,
    },
    {
      has: (season) => data.has(season),
      summary: (season) => data.get(season),
    },
  );
  return provider.analyze(q);
}
