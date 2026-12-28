// Multi-season standings race, playoff bracket, series film room, and team-season intelligence
// over the NBA.com league archive (all archived seasons, 1983-84 through current).
import { z } from 'zod';
import { CanonicalTeamIdSchema } from './team-directory.js';
import { GameDateSchema } from './player-game-log.js';
import {
  LeagueProvenanceSchema,
  LeagueSeasonLabelSchema,
  LeagueTeamRefSchema,
} from './league.js';
import { ResearchPlayerIdSchema } from './research.js';
import {
  TeamSeasonMarginBinSchema,
  TeamSeasonSplitKeySchema,
  TeamSeasonSplitSchema,
  TeamSeasonStreakSchema,
} from './recorded-team-season.js';

const ConferenceSchema = z.enum(['East', 'West']);

/**
 * Series ID format:
 * - Season-specific canonical ID: `2023-24-r4-BOS-DAL`, `1997-98-r4-CHI-UTA`
 * - Legacy 2024 ID (preserved for saved links/stories): `r4-BOS-DAL`
 */
export const LeagueSeriesIdSchema = z
  .string()
  .regex(
    /^(?:(?:19[4-9]\d|20[0-4]\d)-\d{2}-)?r[1-4]-[A-Z]{2,4}-[A-Z]{2,4}$/,
    'Use a playoff series ID such as 2023-24-r4-BOS-DAL or legacy r4-BOS-DAL.',
  );

export const LeaguePostseasonFormatSchema = z
  .object({
    playoffCut: z.number().int().min(1).max(16),
    playInCut: z.number().int().min(1).max(16).nullable(),
    firstRoundWins: z.number().int().min(1).max(4),
    laterRoundWins: z.number().int().min(1).max(4),
    label: z.string().max(120),
  })
  .strict();
export type LeaguePostseasonFormat = z.infer<typeof LeaguePostseasonFormatSchema>;

// ------------------------------------------------------------------ Multi-season Standings Race

export const LeagueStandingsRaceQuerySchema = z
  .object({
    season: LeagueSeasonLabelSchema.optional(),
    conference: ConferenceSchema.optional(),
  })
  .strict();
export type LeagueStandingsRaceQuery = z.infer<typeof LeagueStandingsRaceQuerySchema>;

export const LeagueStandingsRaceTeamSchema = z
  .object({
    team: LeagueTeamRefSchema,
    conference: ConferenceSchema,
    /** Observed wins and losses through the end of each race date (same index as `dates`). */
    wins: z.array(z.number().int().min(0).max(90)).max(320),
    losses: z.array(z.number().int().min(0).max(90)).max(320),
    /** Eligible games listed through each date (completed + quarantined). */
    scheduled: z.array(z.number().int().min(0).max(90)).max(320),
    quarantinedGameIds: z.array(z.string()).max(90),
    /** Published end-of-season NBA.com standings record for reconciliation (never used on earlier dates). */
    publishedFinal: z
      .object({
        wins: z.number().int().nonnegative(),
        losses: z.number().int().nonnegative(),
        rank: z.number().int().positive().nullable(),
        division: z.string().max(40).nullable(),
        clinch: z.string().max(10).nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type LeagueStandingsRaceTeam = z.infer<typeof LeagueStandingsRaceTeamSchema>;

export const LeagueStandingsRaceResponseSchema = z
  .object({
    season: LeagueSeasonLabelSchema,
    scope: z.literal('regular-season'),
    officialStandings: z.literal(false),
    conference: ConferenceSchema.nullable(),
    dates: z.array(GameDateSchema).max(320),
    teams: z.array(LeagueStandingsRaceTeamSchema).max(36),
    reconciledGames: z.number().int().nonnegative(),
    quarantinedGameIds: z.array(z.string()).max(100),
    publishedAgreement: z
      .object({
        teams: z.number().int().nonnegative(),
        agreeing: z.number().int().nonnegative(),
      })
      .strict()
      .nullable(),
    postseasonFormat: LeaguePostseasonFormatSchema,
    provenance: LeagueProvenanceSchema,
  })
  .strict();
export type LeagueStandingsRaceResponse = z.infer<
  typeof LeagueStandingsRaceResponseSchema
>;

// ------------------------------------------------------------------ Multi-season Playoff Bracket

export const LeagueBracketQuerySchema = z
  .object({
    season: LeagueSeasonLabelSchema.optional(),
  })
  .strict();
export type LeagueBracketQuery = z.infer<typeof LeagueBracketQuerySchema>;

export const LeaguePeriodScoreSchema = z
  .object({
    period: z.number().int().min(1).max(10),
    home: z.number().int().nonnegative(),
    away: z.number().int().nonnegative(),
  })
  .strict();

export const LeagueGameLeaderRefSchema = z
  .object({
    playerId: ResearchPlayerIdSchema,
    name: z.string().min(1).max(80),
    value: z.number(),
  })
  .strict();

export const LeaguePlayoffGameSchema = z
  .object({
    id: z.string().regex(/^nba:00[45]\d{7}$/),
    sourceId: z.string().regex(/^00[45]\d{7}$/),
    date: GameDateSchema,
    home: LeagueTeamRefSchema,
    away: LeagueTeamRefSchema,
    homeScore: z.number().int().nonnegative(),
    awayScore: z.number().int().nonnegative(),
    neutralSite: z.boolean(),
    overtimePeriods: z.number().int().min(0).max(6).nullable(),
    venue: z.string().max(120).nullable(),
    quarters: z.array(LeaguePeriodScoreSchema).max(10),
    leaders: z
      .array(
        z
          .object({
            teamId: CanonicalTeamIdSchema,
            points: LeagueGameLeaderRefSchema.nullable(),
            rebounds: LeagueGameLeaderRefSchema.nullable(),
            assists: LeagueGameLeaderRefSchema.nullable(),
          })
          .strict(),
      )
      .max(2),
    hasPlayByPlay: z.boolean(),
  })
  .strict();
export type LeaguePlayoffGame = z.infer<typeof LeaguePlayoffGameSchema>;

export const LeaguePlayoffSeriesGameSchema = z
  .object({
    game: LeaguePlayoffGameSchema,
    number: z.number().int().min(1).max(7),
    winner: LeagueTeamRefSchema,
    after: z.tuple([z.number().int().min(0).max(4), z.number().int().min(0).max(4)]),
  })
  .strict();
export type LeaguePlayoffSeriesGame = z.infer<typeof LeaguePlayoffSeriesGameSchema>;

export const LeaguePlayoffSeriesSchema = z
  .object({
    /** Canonical season-specific ID, e.g. `2023-24-r4-BOS-DAL`. */
    id: z
      .string()
      .regex(
        /^(?:19[4-9]\d|20[0-4]\d)-\d{2}-(?:r[1-4]|unplaced)-[A-Z]{2,4}-[A-Z]{2,4}$/,
      ),
    /** Legacy 2024 ID (`r4-BOS-DAL`) when season is 2023-24; null for other seasons. */
    legacyId: z
      .string()
      .regex(/^r[1-4]-[A-Z]{2,4}-[A-Z]{2,4}$/)
      .nullable(),
    season: LeagueSeasonLabelSchema,
    round: z.number().int().min(1).max(4).nullable(),
    winsToAdvance: z.number().int().min(1).max(4),
    maxGames: z.number().int().min(1).max(7),
    conference: ConferenceSchema.nullable(),
    teams: z.tuple([LeagueTeamRefSchema, LeagueTeamRefSchema]),
    wins: z.tuple([z.number().int().min(0).max(7), z.number().int().min(0).max(7)]),
    games: z.array(LeaguePlayoffSeriesGameSchema).min(1).max(7),
    status: z.enum(['decided', 'incomplete']),
    winner: LeagueTeamRefSchema.nullable(),
    feeders: z.tuple([z.string().nullable(), z.string().nullable()]).nullable(),
    sourceIdRoundAgrees: z.boolean().nullable(),
    totalPoints: z.tuple([
      z.number().int().nonnegative(),
      z.number().int().nonnegative(),
    ]),
    overtimeGames: z.number().int().min(0).max(7),
    homeWins: z.number().int().min(0).max(7),
    /** Verified official playoff seeds only; null when not reliably published or reseeded by play-in. */
    seeds: z
      .tuple([z.number().int().min(1).max(10), z.number().int().min(1).max(10)])
      .nullable(),
  })
  .strict();
export type LeaguePlayoffSeries = z.infer<typeof LeaguePlayoffSeriesSchema>;

export const LeaguePlayInGameSchema = z
  .object({
    id: z.string().regex(/^nba:005\d{7}$/),
    date: GameDateSchema,
    conference: ConferenceSchema.nullable(),
    home: LeagueTeamRefSchema,
    away: LeagueTeamRefSchema,
    homeScore: z.number().int().nonnegative().nullable(),
    awayScore: z.number().int().nonnegative().nullable(),
    status: z.enum(['final', 'live', 'scheduled', 'postponed', 'canceled', 'unknown']),
    label: z.string().max(100).nullable(),
  })
  .strict();

export const LeagueBracketResponseSchema = z
  .object({
    season: LeagueSeasonLabelSchema,
    scope: z.literal('playoffs'),
    format: LeaguePostseasonFormatSchema,
    series: z.array(LeaguePlayoffSeriesSchema).max(20),
    playIn: z.array(LeaguePlayInGameSchema).max(10),
    playInNote: z.string().max(300).nullable(),
    complete: z.boolean(),
    champion: LeagueTeamRefSchema.nullable(),
    championCheck: z
      .object({
        agrees: z.boolean().nullable(),
        detail: z.string().max(240),
      })
      .strict()
      .nullable(),
    recordedGames: z.number().int().min(0).max(150),
    issues: z.array(z.string().max(300)).max(30),
    seedsPublished: z.boolean(),
    seedsNote: z.string().max(300),
    periodScoresAvailable: z.boolean(),
    provenance: LeagueProvenanceSchema,
  })
  .strict();
export type LeagueBracketResponse = z.infer<typeof LeagueBracketResponseSchema>;

// ------------------------------------------------------------------ Multi-season Series Film Room

const PairSchema = z.tuple([
  z.number().int().nonnegative(),
  z.number().int().nonnegative(),
]);

export const LeagueSeriesGameAnalysisSchema = z
  .object({
    gameId: z.string(),
    number: z.number().int().min(1).max(7),
    margin: z.number().int(),
    total: z.number().int().nonnegative(),
    homeTeamId: CanonicalTeamIdSchema,
    winnerId: CanonicalTeamIdSchema,
    overtimePeriods: z.number().int().min(0).max(6).nullable(),
    /** Empty when period-by-period scores are not in the offline archive. */
    periods: z
      .array(
        z
          .object({
            period: z.number().int().min(1).max(10),
            points: PairSchema,
            cumulativeMargin: z.number().int(),
          })
          .strict(),
      )
      .max(10),
    halves: z
      .object({
        first: PairSchema,
        second: PairSchema,
        overtime: PairSchema.nullable(),
      })
      .strict()
      .nullable(),
    wonFromBehindAfterThree: z.boolean().nullable(),
    clinching: z.boolean(),
  })
  .strict();
export type LeagueSeriesGameAnalysis = z.infer<typeof LeagueSeriesGameAnalysisSchema>;

export const LeagueSeriesTeamBoxSchema = z
  .object({
    teamId: CanonicalTeamIdSchema,
    games: z.number().int().positive(),
    pointsPerGame: z.number().nonnegative(),
    reboundsPerGame: z.number().nonnegative().nullable(),
    assistsPerGame: z.number().nonnegative().nullable(),
    turnoversPerGame: z.number().nonnegative().nullable(),
    fieldGoalPercentage: z.number().min(0).max(1).nullable(),
    threePointPercentage: z.number().min(0).max(1).nullable(),
    freeThrowPercentage: z.number().min(0).max(1).nullable(),
    effectiveFieldGoalPercentage: z.number().min(0).max(1.5).nullable(),
    trueShootingPercentage: z.number().min(0).max(1.5).nullable(),
  })
  .strict();

export const LeagueSeriesAnalysisSchema = z
  .object({
    games: z.array(LeagueSeriesGameAnalysisSchema).min(1).max(7),
    periodBreakdownAvailable: z.boolean(),
    periodTotals: z
      .array(
        z
          .object({
            period: z.enum(['Q1', 'Q2', 'Q3', 'Q4', 'OT']),
            points: PairSchema,
          })
          .strict(),
      )
      .max(5),
    pointsPerGame: z.tuple([z.number().nonnegative(), z.number().nonnegative()]),
    averageMargin: z.number(),
    averageTotal: z.number().nonnegative(),
    closest: z
      .object({
        margin: z.number().int().nonnegative(),
        gameIds: z.array(z.string()).min(1),
      })
      .strict(),
    largest: z
      .object({
        margin: z.number().int().nonnegative(),
        gameId: z.string(),
        winnerId: CanonicalTeamIdSchema,
      })
      .strict(),
    widestPeriod: z
      .object({
        period: z.enum(['Q1', 'Q2', 'Q3', 'Q4', 'OT']),
        margin: z.number().int(),
      })
      .strict()
      .nullable(),
    comebacksAfterThree: z.number().int().min(0).max(7).nullable(),
    teamBox: z.tuple([LeagueSeriesTeamBoxSchema, LeagueSeriesTeamBoxSchema]),
  })
  .strict();
export type LeagueSeriesAnalysis = z.infer<typeof LeagueSeriesAnalysisSchema>;

export const LeagueSeriesFilmRoomResponseSchema = z
  .object({
    season: LeagueSeasonLabelSchema,
    scope: z.literal('playoffs'),
    series: LeaguePlayoffSeriesSchema,
    analysis: LeagueSeriesAnalysisSchema,
    previous: z.tuple([z.string().nullable(), z.string().nullable()]),
    next: z.string().nullable(),
    champion: LeagueTeamRefSchema.nullable(),
    seedsPublished: z.boolean(),
    periodNote: z.string().max(400),
    playByPlayNote: z.string().max(400),
    provenance: LeagueProvenanceSchema,
  })
  .strict();
export type LeagueSeriesFilmRoomResponse = z.infer<
  typeof LeagueSeriesFilmRoomResponseSchema
>;

// ------------------------------------------------------------------ Multi-season Team Season

export const LeagueTeamSeasonQuerySchema = z
  .object({
    team: CanonicalTeamIdSchema,
    season: LeagueSeasonLabelSchema.optional(),
  })
  .strict();
export type LeagueTeamSeasonQuery = z.infer<typeof LeagueTeamSeasonQuerySchema>;

export const LeagueTeamSeasonGameSchema = z
  .object({
    gameNumber: z.number().int().min(1).max(90),
    id: z.string().regex(/^nba:00[1-6]\d{7}$/),
    date: GameDateSchema,
    opponent: LeagueTeamRefSchema,
    opponentConference: ConferenceSchema.nullable(),
    location: z.enum(['home', 'away']),
    neutralSite: z.boolean(),
    verified: z.boolean(),
    teamScore: z.number().int().nonnegative().nullable(),
    opponentScore: z.number().int().nonnegative().nullable(),
    result: z.enum(['W', 'L']).nullable(),
    margin: z.number().int().nullable(),
    overtime: z.number().int().min(0).max(6),
    restDays: z.number().int().min(0).max(200).nullable(),
    observedWins: z.number().int().min(0).max(90),
    observedLosses: z.number().int().min(0).max(90),
    rollingMargin: z.number().finite().nullable(),
  })
  .strict();
export type LeagueTeamSeasonGame = z.infer<typeof LeagueTeamSeasonGameSchema>;

export const LeagueTeamSeasonSplitKeySchema = z.union([
  TeamSeasonSplitKeySchema,
  z.enum(['month-05', 'month-06', 'month-07', 'month-08', 'month-09']),
]);

export const LeagueTeamSeasonSplitSchema = TeamSeasonSplitSchema.extend({
  key: LeagueTeamSeasonSplitKeySchema,
  games: z.number().int().min(0).max(90),
  wins: z.number().int().min(0).max(90),
  losses: z.number().int().min(0).max(90),
});

export const LeagueTeamSeasonOpponentSchema = z
  .object({
    opponent: LeagueTeamRefSchema,
    conference: ConferenceSchema.nullable(),
    scheduled: z.number().int().min(1).max(10),
    verified: z.number().int().min(0).max(10),
    wins: z.number().int().min(0).max(10),
    losses: z.number().int().min(0).max(10),
    pointsFor: z.number().int().nonnegative(),
    pointsAgainst: z.number().int().nonnegative(),
    gameNumbers: z.array(z.number().int().min(1).max(90)).min(1).max(10),
  })
  .strict();

export const LeagueTeamSeasonResponseSchema = z
  .object({
    season: LeagueSeasonLabelSchema,
    availableSeasons: z.array(LeagueSeasonLabelSchema),
    scope: z.literal('regular-season'),
    team: LeagueTeamRefSchema,
    conference: ConferenceSchema.nullable(),
    chronologyKnown: z.boolean(),
    games: z.array(LeagueTeamSeasonGameSchema).max(90),
    verifiedGames: z.number().int().min(0).max(90),
    splits: z.array(LeagueTeamSeasonSplitSchema).max(30),
    longestWinStreak: TeamSeasonStreakSchema.nullable(),
    longestLosingStreak: TeamSeasonStreakSchema.nullable(),
    streakRuns: z.array(TeamSeasonStreakSchema).max(90),
    marginBins: z.array(TeamSeasonMarginBinSchema).max(45),
    opponents: z.array(LeagueTeamSeasonOpponentSchema).max(35),
    largestWins: z.array(z.number().int().min(1).max(90)).max(90),
    largestLosses: z.array(z.number().int().min(1).max(90)).max(90),
    provenance: LeagueProvenanceSchema,
  })
  .strict();
export type LeagueTeamSeasonResponse = z.infer<typeof LeagueTeamSeasonResponseSchema>;
