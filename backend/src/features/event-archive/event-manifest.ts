import { z } from 'zod';

const count = z.number().int().nonnegative();
const gameId = z.string().regex(/^00[245]\d{7}$/);
const sha = z.string().regex(/^[0-9a-f]{64}$/);
export const EVENT_SCOPES = ['regular-season', 'playoffs', 'play-in'] as const;
export type EventScope = (typeof EVENT_SCOPES)[number];
/** NBA.com game IDs carry the competition in their third digit. */
export const scopeOfGame = (id: string): EventScope | null =>
  id[2] === '2'
    ? 'regular-season'
    : id[2] === '4'
      ? 'playoffs'
      : id[2] === '5'
        ? 'play-in'
        : null;

const ShotCoverageSchema = z
  .object({
    /** Completed games in the league archive for this competition. */
    eligible: count,
    withShots: count,
    /** Every player's makes, attempts and threes equal the box score, with points adding up. */
    reconciled: count,
    /** Of those, games that needed attempts restored from play-by-play. */
    corrected: count,
    attempts: count,
    makes: count,
    threes: count,
    threeMakes: count,
    located: count,
    atRim: count,
    unlocated: count,
    recovered: count,
    duplicates: count,
    /** Attempts and makes in the seven source zones, in SHOT_ZONES order, over every game. */
    zones: z.array(z.tuple([count, count])).length(7),
    from: z.string(),
    to: z.string(),
  })
  .strict();
export type ShotCoverage = z.infer<typeof ShotCoverageSchema>;
const PlayCoverageSchema = z
  .object({
    eligible: count,
    withPlays: count,
    /** Final score in the plays equals the official final. */
    finalMatches: count,
    events: count,
  })
  .strict();
const StintCoverageSchema = z
  .object({ eligible: count, verified: count, excluded: count, stints: count })
  .strict();
export type StintCoverage = z.infer<typeof StintCoverageSchema>;

const FileSchema = z.object({ sha256: sha, bytes: count }).strict();
export const EventSeasonSchema = z
  .object({
    season: z.string().regex(/^\d{4}-\d{2}$/),
    shots: FileSchema,
    plays: FileSchema,
    stints: FileSchema.nullable(),
    shotCoverage: z.partialRecord(z.enum(EVENT_SCOPES), ShotCoverageSchema),
    playCoverage: z.partialRecord(z.enum(EVENT_SCOPES), PlayCoverageSchema),
    stintCoverage: z.partialRecord(z.enum(EVENT_SCOPES), StintCoverageSchema),
    /** Games whose shots still differ from the box score, with the difference. */
    shotDisputes: z
      .array(z.object({ gameId, detail: z.string().max(400) }).strict())
      .max(400),
    playIssues: z
      .array(z.object({ gameId, detail: z.string().max(200) }).strict())
      .max(400),
    /** Shot types this source season records at exactly 0,0 instead of measuring. */
    rimConvention: z.array(z.string()),
    sources: z
      .array(
        z
          .object({
            name: z.string().max(120),
            url: z.url(),
            sha256: sha.nullable(),
            retrievedAt: z.iso.datetime(),
          })
          .strict(),
      )
      .min(1)
      .max(12),
  })
  .strict();
export type EventSeason = z.infer<typeof EventSeasonSchema>;
export const EventManifestSchema = z
  .object({
    kind: z.literal('nba-event-archive'),
    version: z.literal(1),
    /** Which seasons and competitions each player shot in. */
    players: FileSchema.optional(),
    seasons: z.array(EventSeasonSchema).max(80),
  })
  .strict();
export type EventManifest = z.infer<typeof EventManifestSchema>;
