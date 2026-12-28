// What is known now about games, rosters and players: injury reports, starting groups, roster
// membership and confirmed moves. Every fact keeps when it was published (if the source says) and
// when this app first saw it. Results and minutes played are never part of these responses.
import { z } from 'zod';
import { CanonicalTeamIdSchema } from './team-directory.js';
import { ResearchPlayerIdSchema } from './research.js';
import { LeagueTeamRefSchema } from './league.js';
import { LeagueGameIdSchema } from './league-games.js';

/** The league's five designations, as published. */
export const AvailabilityStatusSchema = z.enum([
  'out',
  'doubtful',
  'questionable',
  'probable',
  'available',
]);
export type AvailabilityStatus = z.infer<typeof AvailabilityStatusSchema>;
/** `unlisted`: the player was on an earlier report and is not on the team's latest one. */
export const ListedStatusSchema = z.enum([
  ...AvailabilityStatusSchema.options,
  'unlisted',
]);
export type ListedStatus = z.infer<typeof ListedStatusSchema>;

export const CurrentPlayerRefSchema = z
  .object({
    playerId: ResearchPlayerIdSchema,
    name: z.string().min(1).max(80),
    jersey: z.string().max(4).nullable(),
    position: z.string().max(10).nullable(),
  })
  .strict();
export type CurrentPlayerRef = z.infer<typeof CurrentPlayerRefSchema>;

/**
 * current: checked within its expected interval. stale: the last good answer is older than that.
 * unavailable: never answered. off: this server does not collect it.
 */
export const CurrentFeedStateSchema = z.enum([
  'current',
  'stale',
  'unavailable',
  'off',
]);
export const CurrentFeedSchema = z
  .object({
    state: CurrentFeedStateSchema,
    /** When the source published what is shown, if it says. */
    publishedAt: z.iso.datetime().nullable(),
    /** When this app last received a valid answer, changed or not. */
    checkedAt: z.iso.datetime().nullable(),
  })
  .strict();
export type CurrentFeed = z.infer<typeof CurrentFeedSchema>;

export const ListedPlayerSchema = z
  .object({
    player: CurrentPlayerRefSchema,
    status: AvailabilityStatusSchema,
    reason: z.string().max(200).nullable(),
    /** On the list for a G League or two-way assignment rather than a health or personal reason. */
    assignment: z.boolean(),
    previous: ListedStatusSchema.nullable(),
    /** When this designation first appeared on a report. */
    sincePublishedAt: z.iso.datetime(),
    observedAt: z.iso.datetime(),
  })
  .strict();
export type ListedPlayer = z.infer<typeof ListedPlayerSchema>;

export const StarterSchema = z
  .object({
    player: CurrentPlayerRefSchema,
    /** The spot the source gives in the group, such as PG. */
    spot: z.string().max(4),
    /** The latest report's designation when it puts this place in doubt. */
    doubt: AvailabilityStatusSchema.nullable(),
  })
  .strict();
export type CurrentStarter = z.infer<typeof StarterSchema>;

export const CurrentTeamSideSchema = z
  .object({
    team: LeagueTeamRefSchema,
    home: z.boolean(),
    /** not-due: no report lists this game yet. pending: listed, but the team has not submitted. */
    report: z.enum(['submitted', 'pending', 'not-due', 'unavailable']),
    reportPublishedAt: z.iso.datetime().nullable(),
    listed: z.array(ListedPlayerSchema).max(30),
    starters: z
      .object({
        state: z.enum(['confirmed', 'projected', 'pending']),
        observedAt: z.iso.datetime().nullable(),
        players: z.array(StarterSchema).max(5),
      })
      .strict(),
    /** Who started this team's latest game: a fact to go on until this game's group is known. */
    lastStarted: z
      .object({
        gameId: LeagueGameIdSchema,
        date: z.iso.date(),
        players: z.array(StarterSchema).max(5),
      })
      .strict()
      .nullable(),
    /** Named inactive with the confirmed starting group. */
    inactive: z.array(CurrentPlayerRefSchema).max(20),
    /** Names on the report that match no player for certain; counted, never guessed. */
    unmatched: z.number().int().nonnegative(),
  })
  .strict();
export type CurrentTeamSide = z.infer<typeof CurrentTeamSideSchema>;

export const CurrentChangeSchema = z
  .object({
    id: z.string().max(120),
    kind: z.enum(['availability', 'starters', 'schedule']),
    gameId: LeagueGameIdSchema,
    team: LeagueTeamRefSchema.nullable(),
    player: CurrentPlayerRefSchema.nullable(),
    from: z.string().max(60).nullable(),
    to: z.string().max(60),
    reason: z.string().max(200).nullable(),
    publishedAt: z.iso.datetime().nullable(),
    observedAt: z.iso.datetime(),
    /** Seen only after the fact (the app was not running), so it is never announced as new. */
    late: z.boolean(),
    /** Published after the scheduled start, so not part of the pregame record. */
    afterTip: z.boolean(),
    source: z.enum(['injury-report', 'lineups', 'schedule']),
    /** The report file or feed the change came from. */
    revision: z.string().max(80).nullable(),
  })
  .strict();
export type CurrentChange = z.infer<typeof CurrentChangeSchema>;

export const CurrentGameResponseSchema = z
  .object({
    gameId: LeagueGameIdSchema,
    /** False when nothing was collected for this game (an older game, or collection is off). */
    recorded: z.boolean(),
    /** The scenario's name when the data is a replay for testing, never real. */
    replay: z.string().max(80).nullable(),
    date: z.iso.date().nullable(),
    startTimeUtc: z.iso.datetime().nullable(),
    /** True once the scheduled start has passed: what is shown is the kept pregame record. */
    closed: z.boolean(),
    teams: z.array(CurrentTeamSideSchema).max(2),
    /** Newest first. */
    changes: z.array(CurrentChangeSchema).max(80),
    /** The id of the change most worth telling a fan about. */
    headline: z.string().max(120).nullable(),
    feeds: z
      .object({ report: CurrentFeedSchema, starters: CurrentFeedSchema })
      .strict(),
    servedAt: z.iso.datetime(),
  })
  .strict();
export type CurrentGameResponse = z.infer<typeof CurrentGameResponseSchema>;

export const RosterMoveSchema = z
  .object({
    id: z.string().max(60),
    /** The league's transaction date; it publishes no time. */
    date: z.iso.date(),
    type: z.enum(['trade', 'signing', 'waiver', 'claim', 'conversion']),
    teams: z.array(LeagueTeamRefSchema).max(8),
    /** The league's own sentences. */
    lines: z.array(z.string().max(220)).max(40),
    players: z
      .array(
        z
          .object({
            playerId: ResearchPlayerIdSchema,
            name: z.string().max(80),
            from: LeagueTeamRefSchema.nullable(),
            to: LeagueTeamRefSchema.nullable(),
          })
          .strict(),
      )
      .max(40),
    observedAt: z.iso.datetime(),
  })
  .strict();
export type RosterMove = z.infer<typeof RosterMoveSchema>;

export const CurrentNextGameSchema = z
  .object({
    gameId: LeagueGameIdSchema,
    date: z.iso.date(),
    startTimeUtc: z.iso.datetime().nullable(),
    home: LeagueTeamRefSchema,
    away: LeagueTeamRefSchema,
  })
  .strict();
export type CurrentNextGame = z.infer<typeof CurrentNextGameSchema>;

const GameStatusSchema = z
  .object({
    gameId: LeagueGameIdSchema,
    status: AvailabilityStatusSchema,
    reason: z.string().max(200).nullable(),
    publishedAt: z.iso.datetime(),
  })
  .strict();

export const CurrentTeamResponseSchema = z
  .object({
    recorded: z.boolean(),
    replay: z.string().max(80).nullable(),
    team: LeagueTeamRefSchema,
    season: z.string().max(10).nullable(),
    roster: z
      .array(
        CurrentPlayerRefSchema.extend({
          twoWay: z.boolean(),
          /** The latest confirmed move that brought the player here, when one is on file. */
          joined: z
            .object({ date: z.iso.date(), text: z.string().max(220) })
            .strict()
            .nullable(),
          /** Sources disagree about this player's team; the kept answer is shown. */
          disputed: z.boolean(),
          status: GameStatusSchema.nullable(),
        }).strict(),
      )
      .max(30),
    moves: z.array(RosterMoveSchema).max(20),
    next: CurrentNextGameSchema.nullable(),
    feeds: z.object({ roster: CurrentFeedSchema, moves: CurrentFeedSchema }).strict(),
    servedAt: z.iso.datetime(),
  })
  .strict();
export type CurrentTeamResponse = z.infer<typeof CurrentTeamResponseSchema>;

export const CurrentPlayerResponseSchema = z
  .object({
    recorded: z.boolean(),
    replay: z.string().max(80).nullable(),
    playerId: ResearchPlayerIdSchema,
    name: z.string().max(80).nullable(),
    /** Null: on no team's roster. Meaningful only when `recorded`. */
    team: LeagueTeamRefSchema.nullable(),
    twoWay: z.boolean(),
    disputed: z.boolean(),
    status: GameStatusSchema.nullable(),
    next: CurrentNextGameSchema.nullable(),
    moves: z.array(RosterMoveSchema).max(10),
    feeds: z.object({ roster: CurrentFeedSchema, report: CurrentFeedSchema }).strict(),
    servedAt: z.iso.datetime(),
  })
  .strict();
export type CurrentPlayerResponse = z.infer<typeof CurrentPlayerResponseSchema>;

export const CurrentOverviewResponseSchema = z
  .object({
    recorded: z.boolean(),
    replay: z.string().max(80).nullable(),
    /** The day on now, or the next one with games. */
    date: z.iso.date().nullable(),
    games: z
      .array(
        CurrentNextGameSchema.extend({
          sides: z
            .array(
              z
                .object({
                  teamId: CanonicalTeamIdSchema,
                  report: CurrentTeamSideSchema.shape.report,
                  starters: z.enum(['confirmed', 'projected', 'pending']),
                  /** The most notable absences and doubts, not the whole list. */
                  notable: z
                    .array(
                      z
                        .object({
                          player: CurrentPlayerRefSchema,
                          status: AvailabilityStatusSchema,
                        })
                        .strict(),
                    )
                    .max(3),
                })
                .strict(),
            )
            .max(2),
        }).strict(),
      )
      .max(20),
    changes: z.array(CurrentChangeSchema).max(8),
    moves: z.array(RosterMoveSchema).max(6),
    feeds: z.object({ report: CurrentFeedSchema, moves: CurrentFeedSchema }).strict(),
    servedAt: z.iso.datetime(),
  })
  .strict();
export type CurrentOverviewResponse = z.infer<typeof CurrentOverviewResponseSchema>;

/** Counters that rise when something changes, so an open page knows what to load again. */
export const CurrentVersionResponseSchema = z
  .object({
    games: z.string().max(40),
    rosters: z.string().max(40),
    photos: z.string().max(40),
  })
  .strict();
export type CurrentVersionResponse = z.infer<typeof CurrentVersionResponseSchema>;

/** Portraits held by the server: player ID to content version. */
export const CurrentPhotosResponseSchema = z
  .object({
    photos: z.record(
      z.string().regex(/^[1-9]\d{0,9}$/),
      z.object({ v: z.string().max(16), modified: z.iso.date().nullable() }).strict(),
    ),
  })
  .strict();
export type CurrentPhotosResponse = z.infer<typeof CurrentPhotosResponseSchema>;

// ---- What was known at a chosen time ---------------------------------------------------------
export const KNOWN_AT_VERSION = 1;
const Evidence = {
  source: z.enum([
    'nba-injury-report',
    'nba-daily-lineups',
    'nba-schedule',
    'nba-player-index',
    'nba-transactions',
  ]),
  revision: z.string().max(120).nullable(),
  /** Null when the source gives no publication time. */
  publishedAt: z.iso.datetime().nullable(),
  observedAt: z.iso.datetime(),
  /**
   * observed: this app held it at the time asked about. reconstructed: published by then, but
   * fetched later, so the app itself did not know it.
   */
  basis: z.enum(['observed', 'reconstructed']),
};
export const KnownAtQuerySchema = z
  .object({
    at: z.iso.datetime({ offset: true }),
    basis: z.enum(['observed', 'published']).default('observed'),
  })
  .strict();
export const KnownAtResponseSchema = z
  .object({
    version: z.literal(KNOWN_AT_VERSION),
    gameId: LeagueGameIdSchema,
    at: z.iso.datetime(),
    basis: z.enum(['observed', 'published']),
    replay: z.string().max(80).nullable(),
    schedule: z
      .object({
        date: z.iso.date(),
        startTimeUtc: z.iso.datetime().nullable(),
        state: z.enum(['scheduled', 'postponed', 'canceled', 'withdrawn']),
        homeTeamId: CanonicalTeamIdSchema,
        awayTeamId: CanonicalTeamIdSchema,
        ...Evidence,
      })
      .strict()
      .nullable(),
    /** The newest report held by then; null when there was none. */
    latestReport: z
      .object({
        revision: z.string().max(120),
        publishedAt: z.iso.datetime(),
        observedAt: z.iso.datetime(),
      })
      .strict()
      .nullable(),
    teams: z.array(
      z
        .object({
          teamId: CanonicalTeamIdSchema,
          report: z.enum(['submitted', 'pending', 'none']),
          availability: z.array(
            z
              .object({
                playerId: ResearchPlayerIdSchema,
                name: z.string(),
                status: ListedStatusSchema,
                reason: z.string().nullable(),
                ...Evidence,
              })
              .strict(),
          ),
          starters: z
            .object({
              state: z.enum(['projected', 'confirmed']),
              playerIds: z.array(ResearchPlayerIdSchema),
              ...Evidence,
            })
            .strict()
            .nullable(),
          roster: z.array(
            z
              .object({
                playerId: ResearchPlayerIdSchema,
                name: z.string(),
                twoWay: z.boolean(),
                ...Evidence,
              })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();
export type KnownAtResponse = z.infer<typeof KnownAtResponseSchema>;
