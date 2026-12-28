// A team's five-player lineups and player on/off splits: NBA.com's own figures, or the same sums
// over recorded lineup stints. Minutes and possessions travel with every rating.
import { z } from 'zod';
import { CanonicalTeamIdSchema } from './team-directory.js';
import { ResearchPlayerIdSchema } from './research.js';
import { LeagueGameIdSchema } from './league-games.js';
import { GameDateSchema } from './player-game-log.js';
import {
  LeagueProvenanceSchema,
  LeagueSeasonLabelSchema,
  LeagueTeamRefSchema,
} from './league.js';

export const LineupScopeSchema = z.enum(['regular-season', 'playoffs', 'play-in']);
export type LineupScope = z.infer<typeof LineupScopeSchema>;
export const LeagueLineupsQuerySchema = z
  .object({
    season: LeagueSeasonLabelSchema,
    team: CanonicalTeamIdSchema,
    scope: LineupScopeSchema.default('regular-season'),
    /**
     * official: NBA.com's published ratings (regular seasons from 2007-08, needs NBA.com).
     * rebuilt: worked out from recorded lineup stints (every season from 1996-97, offline).
     * Left out, official figures are used when they can be reached.
     */
    basis: z.enum(['official', 'rebuilt']).optional(),
    /** Only lineups that include this player. */
    player: ResearchPlayerIdSchema.optional(),
    /** Lineups below this many minutes together are counted but not listed. */
    minMinutes: z
      .string()
      .regex(/^\d{1,4}$/)
      .transform(Number)
      .pipe(z.number().int().min(0).max(4000))
      .prefault('50'),
  })
  .strict();
export type LeagueLineupsQuery = z.infer<typeof LeagueLineupsQuerySchema>;
const RatingsSchema = z
  .object({
    minutes: z.number().nonnegative(),
    possessions: z.number().nonnegative(),
    offRating: z.number().nullable(),
    defRating: z.number().nullable(),
    netRating: z.number().nullable(),
  })
  .strict();
export const LeagueLineupsResponseSchema = z
  .object({
    season: LeagueSeasonLabelSchema,
    team: LeagueTeamRefSchema,
    scope: LineupScopeSchema,
    /** Whose arithmetic the ratings are. */
    basis: z.enum(['official', 'rebuilt']),
    /** Why the rebuilt figures are shown when the official ones were asked for or expected. */
    basisNote: z.string().max(300).nullable(),
    /** Competitions this team played this season with lineup records. */
    scopes: z.array(LineupScopeSchema),
    /** Games behind the figures; excluded games failed a check and are left out. */
    games: z
      .object({
        eligible: z.number().int().nonnegative(),
        used: z.number().int().nonnegative(),
        excluded: z.array(
          z
            .object({
              gameId: LeagueGameIdSchema,
              date: GameDateSchema,
              reason: z.string().max(160),
            })
            .strict(),
        ),
      })
      .strict()
      .nullable(),
    minMinutes: z.number().int(),
    /** All lineups listed for the team, and how many met the minutes minimum. */
    totalLineups: z.number().int().nonnegative(),
    lineups: z.array(
      z
        .object({
          id: z.string().regex(/^-?\d+(-\d+){4}-?$/),
          players: z
            .array(
              z
                .object({ playerId: ResearchPlayerIdSchema, name: z.string().max(80) })
                .strict(),
            )
            .length(5),
          gamesPlayed: z.number().int().nonnegative(),
          pace: z.number().nullable(),
          ratings: RatingsSchema,
        })
        .strict(),
    ),
    onOff: z.array(
      z
        .object({
          playerId: ResearchPlayerIdSchema,
          name: z.string().max(80),
          on: RatingsSchema,
          off: RatingsSchema,
          /** On-court net rating minus off-court net rating. */
          netDifference: z.number().nullable(),
        })
        .strict(),
    ),
    definitions: z.array(z.string().max(300)).max(8),
    provenance: LeagueProvenanceSchema,
  })
  .strict();
export type LeagueLineupsResponse = z.infer<typeof LeagueLineupsResponseSchema>;

/** One lineup's stints, game by game. */
export const LineupStintsQuerySchema = z
  .object({
    season: LeagueSeasonLabelSchema,
    team: CanonicalTeamIdSchema,
    scope: LineupScopeSchema.default('regular-season'),
    /** Five player IDs joined with hyphens, in any order. */
    unit: z
      .string()
      .regex(/^\d{1,12}(-\d{1,12}){4}$/)
      .refine((v) => new Set(v.split('-')).size === 5),
  })
  .strict();
export type LineupStintsQuery = z.infer<typeof LineupStintsQuerySchema>;
export const LineupStintsResponseSchema = z
  .object({
    season: LeagueSeasonLabelSchema,
    scope: LineupScopeSchema,
    team: LeagueTeamRefSchema,
    players: z
      .array(
        z
          .object({ playerId: ResearchPlayerIdSchema, name: z.string().max(80) })
          .strict(),
      )
      .length(5),
    ratings: RatingsSchema,
    pointsFor: z.number().int().nonnegative(),
    pointsAgainst: z.number().int().nonnegative(),
    games: z.array(
      z
        .object({
          gameId: LeagueGameIdSchema,
          date: GameDateSchema,
          opponent: LeagueTeamRefSchema,
          home: z.boolean(),
          seconds: z.number().nonnegative(),
          pointsFor: z.number().int().nonnegative(),
          pointsAgainst: z.number().int().nonnegative(),
          stints: z.array(
            z
              .object({
                period: z.number().int().positive(),
                /** Clock when the five came together and when they were broken up. */
                from: z.string().max(8),
                to: z.string().max(8),
                seconds: z.number().nonnegative(),
                pointsFor: z.number().int().nonnegative(),
                pointsAgainst: z.number().int().nonnegative(),
                possessions: z.number().int().nonnegative(),
                opponentPossessions: z.number().int().nonnegative(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
    provenance: LeagueProvenanceSchema,
  })
  .strict();
export type LineupStintsResponse = z.infer<typeof LineupStintsResponseSchema>;
