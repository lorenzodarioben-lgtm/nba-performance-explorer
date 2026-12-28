import { z } from 'zod';
import { GameDateSchema } from './player-game-log.js';
import { ResearchPlayerIdSchema, DataProvenanceSchema } from './research.js';
import { CanonicalTeamIdSchema, DirectoryTeamSchema } from './team-directory.js';
export const ShotZoneSchema = z.enum([
  'Restricted Area',
  'In The Paint (Non-RA)',
  'Mid-Range',
  'Left Corner 3',
  'Right Corner 3',
  'Above the Break 3',
  'Backcourt',
]);
/** Regular season (002), playoffs (004) and play-in (005) games. */
export const ShotGameIdSchema = z.string().regex(/^nba:00[245]\d{7}$/);
export const ShotScopeSchema = z.enum(['regular-season', 'playoffs', 'play-in']);
export type ShotScope = z.infer<typeof ShotScopeSchema>;
export const ShotSeasonSchema = z
  .string()
  .regex(/^(19|20)\d{2}-\d{2}$/)
  .refine((s) => (Number(s.slice(0, 4)) + 1) % 100 === Number(s.slice(5)));
/** The season and competition an NBA game ID belongs to, so a link naming only a game works. */
export function shotGameCohort(
  game: string,
): { season: string; scope: ShotScope } | null {
  const m = /^nba:00([245])(\d{2})\d{5}$/.exec(game);
  if (!m) return null;
  const year = Number(m[2]) + (Number(m[2]) > 80 ? 1900 : 2000);
  return {
    season: `${year}-${String((year + 1) % 100).padStart(2, '0')}`,
    scope: m[1] === '2' ? 'regular-season' : m[1] === '4' ? 'playoffs' : 'play-in',
  };
}
/** A second player-season to set beside the first: "2544:2012-13:regular-season". */
export const ShotVersusSchema = z
  .string()
  .regex(/^\d{1,12}:\d{4}-\d{2}:(regular-season|playoffs|play-in)$/)
  .transform((s) => {
    const [player, season, scope] = s.split(':') as [string, string, ShotScope];
    return { player, season, scope };
  })
  .refine((v) => ShotSeasonSchema.safeParse(v.season).success);
const integer = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d{1,4}$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));
/** Court x spans −25…25 ft; y runs from 6 ft behind the basket to the 90 ft distance cap. */
export const ShotRegionSchema = z
  .string()
  .regex(/^-?\d{1,2},-?\d{1,2},-?\d{1,2},-?\d{1,2}$/)
  .transform((s) => {
    const [x1, y1, x2, y2] = s.split(',').map(Number) as [
      number,
      number,
      number,
      number,
    ];
    return { x1, y1, x2, y2 };
  })
  .refine(
    (r) =>
      r.x1 >= -25 &&
      r.x2 <= 25 &&
      r.y1 >= -6 &&
      r.y2 <= 90 &&
      r.x1 < r.x2 &&
      r.y1 < r.y2,
    { message: 'Region bounds out of order or off the court.' },
  );
export type ShotRegion = z.infer<typeof ShotRegionSchema>;
export const ShotQuerySchema = z
  .object({
    // The studio began as a study of the 2018 playoffs, so links without a season still mean it.
    season: ShotSeasonSchema.default('2017-18'),
    scope: ShotScopeSchema.default('playoffs'),
    players: z
      .string()
      .transform((s) => s.split(','))
      .pipe(
        z
          .array(ResearchPlayerIdSchema)
          .min(1)
          .max(2)
          .refine((a) => new Set(a).size === a.length),
      )
      .optional(),
    team: CanonicalTeamIdSchema.optional(),
    opponent: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    game: ShotGameIdSchema.optional(),
    from: GameDateSchema.optional(),
    to: GameDateSchema.optional(),
    period: integer(1, 10).optional(),
    type: z.enum(['2PT', '3PT']).optional(),
    zone: ShotZoneSchema.optional(),
    result: z.enum(['made', 'missed']).optional(),
    /** The source's own shot description, e.g. "Step Back Jump shot". */
    action: z.string().min(1).max(60).optional(),
    vs: ShotVersusSchema.optional(),
    /** A court rectangle in whole feet from the basket: "x1,y1,x2,y2" (x across, y out). */
    region: ShotRegionSchema.optional(),
    minDistance: integer(0, 90).prefault('0'),
    maxDistance: integer(0, 90).prefault('90'),
    minAttempts: integer(1, 1000).prefault('10'),
    page: integer(1, 500).prefault('1'),
    pageSize: integer(1, 200).prefault('100'),
  })
  .strict()
  .refine((q) => q.minDistance <= q.maxDistance && (!q.from || !q.to || q.from <= q.to))
  .refine((q) => !q.vs || q.players?.length === 1, {
    message: 'Set one player beside another season.',
  })
  // Teams, games and dates belong to one season, so they cannot narrow two at once.
  .refine((q) => !q.vs || !(q.team || q.opponent || q.game || q.from || q.to), {
    message: 'Team, game and date filters do not apply across seasons.',
  });
export type ShotQuery = z.infer<typeof ShotQuerySchema>;
export const ShotAttemptSchema = z
  .object({
    id: z.string().regex(/^nba:00[245]\d{7}:\d{1,5}$/),
    gameId: ShotGameIdSchema,
    eventId: z.number().int().positive(),
    playerId: ResearchPlayerIdSchema,
    playerName: z.string().min(1).max(100),
    team: DirectoryTeamSchema,
    home: DirectoryTeamSchema,
    away: DirectoryTeamSchema,
    date: GameDateSchema,
    period: z.number().int().min(1).max(10),
    minutesRemaining: z.number().int().min(0).max(12),
    secondsRemaining: z.number().int().min(0).max(59),
    type: z.enum(['2PT', '3PT']),
    made: z.boolean(),
    /** Null when the attempt's spot, and so its zone, was not recorded. */
    zone: ShotZoneSchema.nullable(),
    area: z.string().min(1).max(80).nullable(),
    range: z.string().min(1).max(80).nullable(),
    action: z.string().min(1).max(100),
    distanceFeet: z.number().int().min(0).max(95).nullable(),
    x: z.number().int().min(-300).max(300).nullable(),
    y: z.number().int().min(-100).max(950).nullable(),
    /**
     * located: a measured spot. rim: at the basket, exact spot not recorded (the source files
     * layups, dunks and tips at 0,0 in some seasons). unknown: a real attempt with no usable spot.
     */
    position: z.enum(['located', 'rim', 'unknown']),
    /** Restored from NBA.com's play-by-play because the shot chart missed or misfiled it. */
    recovered: z.boolean(),
  })
  .strict()
  .refine(
    (r) =>
      r.id === `${r.gameId}:${r.eventId}` &&
      r.home.id !== r.away.id &&
      [r.home.id, r.away.id].includes(r.team.id),
  );
export type ShotAttempt = z.infer<typeof ShotAttemptSchema>;
/** Where a season's shots came from. Licence fields are null when none is claimed. */
export const ShotSourceSchema = z
  .object({
    title: z.string().max(200),
    creator: z.string().max(200),
    url: z.url(),
    licence: z.string().max(200).nullable(),
    licenceUrl: z.url().nullable(),
    retrievedAt: z.iso.datetime(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    originalSource: z.string().max(300),
    files: z
      .array(
        z
          .object({
            name: z.string().max(120),
            url: z.url(),
            sha256: z
              .string()
              .regex(/^[0-9a-f]{64}$/)
              .nullable(),
            retrievedAt: z.iso.datetime(),
          })
          .strict(),
      )
      .max(12),
  })
  .strict();
export type ShotSource = z.infer<typeof ShotSourceSchema>;
const ratio = z.number().min(0).max(1).nullable();
const count = z.number().int().nonnegative();
const SummarySchema = z
  .object({
    attempts: count,
    makes: count,
    fgPercentage: ratio,
    efgPercentage: z.number().min(0).max(1.5).nullable(),
    pointsPerAttempt: z.number().min(0).max(3).nullable(),
  })
  .strict();
/** More attempts than this are shown by density, not as single dots. */
export const SHOT_MARK_LIMIT = 3000;
/**
 * League averages by source zone for one season and competition: every recorded attempt by
 * every player. The page's player, game and region filters do not narrow it.
 */
export const ShotLeagueBaselineSchema = z
  .object({
    source: z.string().max(300),
    retrievedAt: z.string().datetime(),
    games: count,
    attempts: count,
    makes: count,
    zones: z
      .array(
        z
          .object({
            zone: ShotZoneSchema,
            attempts: count,
            makes: count,
            /** This zone's share of all league attempts. */
            share: z.number().min(0).max(1),
            fgPercentage: z.number().min(0).max(1).nullable(),
          })
          .strict(),
      )
      .length(7),
    verification: z.string().max(500),
  })
  .strict();
export type ShotLeagueBaseline = z.infer<typeof ShotLeagueBaselineSchema>;
export const ShotGroupSchema = SummarySchema.extend({
  playerId: ResearchPlayerIdSchema.nullable(),
  label: z.string(),
  season: ShotSeasonSchema,
  scope: ShotScopeSchema,
  /** Teams these attempts were taken for, in that season's identity, most attempts first. */
  teams: z.array(DirectoryTeamSchema).max(30),
  /** Attempts with no recorded spot: counted in every total, never drawn. */
  missingCoordinates: count,
  /** At the basket with no exact spot recorded: drawn as one count at the rim. */
  rim: z.object({ attempts: count, makes: count }).strict(),
  missingDistance: count,
  baseline: ShotLeagueBaselineSchema.nullable(),
  /**
   * Every filtered attempt with a measured spot, for the dot view: game index, event, x, y,
   * 1 if made, 1 if a three, period, seconds left. Null when there are too many to draw.
   */
  marks: z
    .object({
      games: z.array(
        z
          .object({
            id: ShotGameIdSchema,
            date: GameDateSchema,
            home: z.string(),
            away: z.string(),
          })
          .strict(),
      ),
      shots: z
        .array(
          z.tuple([count, count, z.number(), z.number(), count, count, count, count]),
        )
        .max(SHOT_MARK_LIMIT),
    })
    .strict()
    .nullable(),
  zones: z.array(SummarySchema.extend({ zone: ShotZoneSchema })).max(7),
  /** Mean of the source distance field over every filtered attempt; null with no attempts. */
  meanDistanceFeet: z.number().min(0).max(95).nullable(),
  /** Source distance in 3-foot bins (0–2, 3–5 … 27–29) and a final 30-foot-and-beyond bin. */
  distances: z
    .array(
      SummarySchema.extend({
        fromFeet: z.number().int().min(0).max(90),
        toFeet: z.number().int().min(0).max(90).nullable(),
        threePointAttempts: count,
      }),
    )
    .length(11),
  cells: z
    .array(
      z
        .object({
          x: z.number(),
          y: z.number(),
          attempts: count,
          makes: count,
          fgPercentage: ratio,
          /** (2 × makes + made threes) / attempts; null below the minimum-attempts rule. */
          pointsPerAttempt: z.number().min(0).max(3).nullable(),
        })
        .strict(),
    )
    .max(250),
}).strict();
export const ShotResponseSchema = z
  .object({
    season: ShotSeasonSchema,
    scope: ShotScopeSchema,
    /** Games in this season and competition, how many have shots, and how many reconcile. */
    coverage: z
      .object({
        eligibleGames: count,
        gamesWithShots: count,
        reconciledGames: count,
        located: count,
        atRim: count,
        unlocated: count,
        recovered: count,
      })
      .strict(),
    source: ShotSourceSchema,
    provenance: DataProvenanceSchema,
    sourceAttempts: count,
    sourceGames: count,
    sourcePlayers: count,
    sourceTeams: count,
    sourceFrom: GameDateSchema,
    sourceTo: GameDateSchema,
    /** True while a game in this answer is still being played. */
    inProgress: z.boolean(),
    filteredAttempts: count,
    filteredGames: count,
    minAttempts: count,
    page: count,
    pageSize: count,
    shots: z.array(ShotAttemptSchema).max(200),
    groups: z.array(ShotGroupSchema).max(2),
    /** The court region filter in force, in feet; null when the whole court is shown. */
    region: z
      .object({ x1: z.number(), y1: z.number(), x2: z.number(), y2: z.number() })
      .strict()
      .nullable(),
    coordinateSystem: z.literal(
      'basket-origin; x left-to-right, y toward opposite end; 10 source units/foot; no home/away or period flips',
    ),
    coordinateEvidence: z.string().max(500),
  })
  .strict();
export type ShotResponse = z.infer<typeof ShotResponseSchema>;
export const ShotDirectoryQuerySchema = z
  .object({
    season: ShotSeasonSchema.default('2017-18'),
    scope: ShotScopeSchema.default('playoffs'),
    /** Narrow the game list; a regular season's 1,230 games are listed only when narrowed. */
    player: ResearchPlayerIdSchema.optional(),
    team: CanonicalTeamIdSchema.optional(),
  })
  .strict();
export const ShotDirectorySchema = z
  .object({
    season: ShotSeasonSchema,
    scope: ShotScopeSchema,
    /** Every season and competition with recorded shots, newest first. */
    seasons: z.array(
      z.object({ season: ShotSeasonSchema, scopes: z.array(ShotScopeSchema) }).strict(),
    ),
    players: z.array(
      z
        .object({
          id: ResearchPlayerIdSchema,
          name: z.string(),
          attempts: count,
          teams: z.array(z.string()),
        })
        .strict(),
    ),
    teams: z.array(DirectoryTeamSchema).max(30),
    actions: z.array(z.object({ name: z.string(), attempts: count }).strict()),
    totalGames: count,
    /** False when the list was left out because it needs a player or team first. */
    gamesListed: z.boolean(),
    games: z.array(
      z
        .object({
          id: ShotGameIdSchema,
          date: GameDateSchema,
          home: z.string(),
          away: z.string(),
          attempts: count,
        })
        .strict(),
    ),
    source: ShotSourceSchema,
  })
  .strict();
export type ShotDirectory = z.infer<typeof ShotDirectorySchema>;
/** Every season and competition a player has recorded attempts in, newest first. */
export const ShotPlayerSeasonsSchema = z
  .object({
    playerId: ResearchPlayerIdSchema,
    seasons: z.array(
      z
        .object({ season: ShotSeasonSchema, scope: ShotScopeSchema, attempts: count })
        .strict(),
    ),
  })
  .strict();
export type ShotPlayerSeasons = z.infer<typeof ShotPlayerSeasonsSchema>;
