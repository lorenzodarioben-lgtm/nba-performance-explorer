import { z } from 'zod';

export * from './research.js';
export * from './local-research.js';
export * from './local-stories.js';
export * from './coverage.js';
export * from './team-directory.js';
export * from './season-totals.js';
export * from './cohort-analytics.js';
export * from './career-research.js';
export * from './game-research.js';
export * from './history-research.js';
export * from './wiki-archive.js';
export * from './team-archive.js';
export * from './recorded-archive.js';
export * from './recorded-labs.js';
export * from './recorded-analytics.js';
export * from './shot-archive.js';
export * from './recorded-discovery.js';
export * from './history-awards.js';
export * from './recorded-progression.js';
export * from './lineup-study.js';
export * from './shot-box.js';
export * from './history-draft.js';
export * from './recorded-profiles.js';
export * from './recorded-team-rankings.js';
export * from './recorded-team-season.js';
export * from './playoff-bracket.js';
export * from './recorded-player-season.js';
export * from './recorded-workbench.js';
export * from './recorded-player-comparison.js';
export * from './recorded-similarity.js';
export * from './league.js';
export * from './league-games.js';
export * from './league-players.js';
export * from './league-eras.js';
export * from './league-lineups.js';
export * from './league-honours.js';
export * from './league-postseason.js';
export * from './current.js';

export {
  PlayerSearchResponseSchema,
  PlayerSummarySchema,
  TeamSummarySchema,
  type PlayerSearchResponse,
  type PlayerSummary,
  type TeamSummary,
} from './player-search.js';

export {
  DraftInfoSchema,
  PlayerIdSchema,
  PlayerProfileResponseSchema,
  PlayerProfileSchema,
  TeamProfileSchema,
  type DraftInfo,
  type PlayerId,
  type PlayerProfile,
  type PlayerProfileResponse,
  type TeamProfile,
} from './player-profile.js';

export {
  PlayerSeasonSchema,
  PlayerSeasonStatsResponseSchema,
  PlayerSeasonStatsSchema,
  PlayerSeasonsResponseSchema,
  SeasonIdSchema,
  type PlayerSeason,
  type PlayerSeasonStats,
  type PlayerSeasonStatsResponse,
  type PlayerSeasonsResponse,
  type SeasonId,
} from './player-season.js';

export {
  PlayerSeasonTrendsResponseSchema,
  type PlayerSeasonTrendsResponse,
} from './player-season-trends.js';

export {
  GameDateSchema,
  GameIdSchema,
  GameLocationSchema,
  GameResultSchema,
  PlayerGameLogResponseSchema,
  PlayerGameSchema,
  type GameDate,
  type GameId,
  type GameLocation,
  type GameResult,
  type PlayerGame,
  type PlayerGameLogResponse,
} from './player-game-log.js';

export const HealthResponseSchema = z
  .object({
    status: z.literal('ok'),
    timestamp: z.iso.datetime(),
    service: z.literal('nba-performance-explorer-api'),
  })
  .strict();

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const ApiErrorResponseSchema = z
  .object({
    error: z
      .object({
        code: z.string().min(1),
        message: z.string().min(1),
        status: z.number().int().min(400).max(599),
      })
      .strict(),
  })
  .strict();

export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;
export * from './predictions.js';

export * from './official-game-reports.js';
