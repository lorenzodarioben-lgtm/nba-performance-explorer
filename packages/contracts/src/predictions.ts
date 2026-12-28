import { z } from 'zod';
const p = z.number().min(0).max(1),
  id = z.string().regex(/^[a-f0-9]{20}$/);
const player = z.string().regex(/^\d{1,10}$/),
  team = z.string().regex(/^[A-Z]{3}$/),
  game = z.string().regex(/^00[245]\d{7}$/);
const time = z.iso.datetime();
const base = { snapshot: id, effective: time };
const window = z.union([
  z.strictObject({ games: z.number().int().min(1).max(82) }),
  z.strictObject({ until: time }),
]);
const roster = { ...base, player };
const variants = [
  { ...roster, kind: z.enum(['out', 'available']) },
  { ...roster, kind: z.literal('move'), team },
  { ...roster, kind: z.literal('swap'), other: player },
];
export const ScenarioRequestSchema = z.union([
  z.strictObject({ ...base, kind: z.literal('force'), game, team }),
  z.strictObject({
    ...base,
    kind: z.literal('streak'),
    team,
    games: z.number().int().min(1).max(82),
  }),
  ...variants.flatMap((v) =>
    window.options.map((w) => z.strictObject({ ...v, ...w.shape })),
  ),
]);
export type ScenarioRequest = z.infer<typeof ScenarioRequestSchema>;
const pair = z.object({
  reference: z.number(),
  counterfactual: z.number(),
  delta: z.number(),
  pairedSE: z.number().min(0),
});
export const ScenarioResultSchema = z.object({
  snapshot: id,
  cutoff: time,
  paths: z.number().int().positive(),
  depth: z.enum(['full', 'preview']),
  games: z
    .array(
      z.object({
        id: game,
        official: p,
        reference: p,
        counterfactual: p,
        deltaPP: z.number(),
      }),
    )
    .min(1),
  results: z.record(team, z.object({ wins: pair, playoffs: pair, title: pair })),
});
const estimate = z.object({
  mean: z.number(),
  interval: z.tuple([z.number(), z.number()]),
});
export const PredictionGameSchema = z.object({
  id: game,
  home: team,
  away: team,
  homeWin: p,
  awayWin: p,
  elo: p,
  tip: time,
  date: z.iso.date(),
  scores: z.object({
    home: estimate,
    away: estimate,
    total: estimate,
    margin: estimate,
    level: p,
  }),
  experimentalHome: p.nullable(),
  issued: time.nullable(),
  history: z.array(z.object({ issued: time, homeWin: p, tip: time })),
});
const series = z.object({
  round: z.string(),
  host: team,
  visitor: team,
  winner: team,
  games: z
    .array(z.tuple([team, team]))
    .min(1)
    .max(7),
});
const bracket = z.object({
  path: z.number().int(),
  champion: team,
  series: z.array(series).length(21),
});
export const ProjectionSchema = z.object({
  wins: z.number().min(0).max(82),
  losses: z.number().min(0).max(82),
  ranks: z.array(p).length(15),
  seeds: z.array(p).length(8),
  direct: p,
  playIn: p,
  topTen: p,
  playoffs: p,
  semis: p,
  confFinals: p,
  finals: p,
  title: p,
  route: bracket.nullable(),
  opponents: z.array(z.object({ team, paths: z.number().int(), givenPlayoffs: p })),
  swing: z
    .object({
      game,
      deltaPP: z.number(),
      sePP: z.number(),
      winN: z.number(),
      lossN: z.number(),
    })
    .nullable(),
});
export const PredictionBundleSchema = z.object({
  snapshot: id,
  version: z.literal('nba.predictions.v1'),
  generated: time,
  cutoff: time,
  model: z.string(),
  season: z.string(),
  through: z.iso.date(),
  paths: z.number().int(),
  games: z.array(PredictionGameSchema),
  teams: z.record(team, ProjectionSchema),
  bracket: bracket.nullable(),
  series: z.array(
    z.object({
      teams: z.array(team).length(2),
      paths: z.number().int(),
      probability: p,
      results: z.array(z.object({ winner: team, count: z.number(), givenMatch: p })),
    }),
  ),
  performance: z.object({
    frozen: z.object({}),
    scores: z.object({}),
    live: z.object({}),
  }),
});
export type PredictionBundle = z.infer<typeof PredictionBundleSchema>;
