// Build-time results of the existing archive calculations. Production reads this small,
// validated artifact instead of scanning all 43 seasons on its HTTP event loop at startup.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import {
  LeagueHonoursResponseSchema,
  LeagueRecordsResponseSchema,
  LeagueRecordCategorySchema,
  type LeagueRecordCategory,
  type LeagueRecordsQuery,
  type LeagueRecordsResponse,
  type LeagueScope,
} from '@nba-performance-explorer/contracts';
import { value } from './league-archive.js';
import type { Line, LineField } from './league-data.js';
import { sumLines, teamRef, type LeagueService } from './league-service.js';
import { LeagueHonours } from './league-honours.js';

export const derivedRecordQueries: LeagueRecordsQuery[] = [];
for (const scope of ['regular-season', 'playoffs'] as const)
  for (const kind of ['game', 'season'] as const)
    for (const category of LeagueRecordCategorySchema.options)
      for (const mode of ['totals', 'per-game'] as const)
        derivedRecordQueries.push({ scope, kind, category, mode });

const key = (q: LeagueRecordsQuery) => `${q.scope}/${q.kind}/${q.category}/${q.mode}`;
const requiredKeys = new Set(derivedRecordQueries.map(key));

export const DerivedLeagueSchema = z
  .object({
    version: z.literal(1),
    inputFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    honours: LeagueHonoursResponseSchema,
    records: z.array(LeagueRecordsResponseSchema).length(requiredKeys.size),
  })
  .strict()
  .refine(
    (data) => {
      const keys = new Set(data.records.map((r) => key(r.query)));
      return (
        keys.size === requiredKeys.size && [...requiredKeys].every((k) => keys.has(k))
      );
    },
    {
      message:
        'Derived league results must cover every supported record query exactly once.',
    },
  );

export function derivedInputFingerprint() {
  const hash = createHash('sha256');
  // Archive indexes pin the raw compressed inputs. Bind the artifact to the algorithms too.
  for (const file of [
    'data/index.json',
    'data/extras-index.json',
    'data/honours.json',
    'league-archive.js',
    'league-data.js',
    'league-service.js',
    'league-records.js',
    'league-honours.js',
    'league-extras.js',
    'league-derived-cache.js',
  ]) {
    hash.update(file);
    hash.update(readFileSync(new URL(file, import.meta.url)));
  }
  return hash.digest('hex');
}

export class DerivedLeagueCache {
  private readonly data;
  private readonly byQuery;

  constructor(input: unknown, expectedFingerprint: string) {
    this.data = DerivedLeagueSchema.parse(input);
    if (this.data.inputFingerprint !== expectedFingerprint)
      throw new Error(
        'Derived league results do not match their source and algorithms.',
      );
    this.byQuery = new Map(this.data.records.map((r) => [key(r.query), r]));
  }

  honours() {
    const result = this.data.honours;
    return {
      ...result,
      provenance: { ...result.provenance, servedAt: new Date().toISOString() },
    };
  }

  records(query: LeagueRecordsQuery) {
    const result = this.byQuery.get(key(query));
    if (!result) throw new Error('Missing derived record query.');
    return {
      ...result,
      provenance: { ...result.provenance, servedAt: new Date().toISOString() },
    };
  }

  /**
   * Incrementally merges a single runtime-refreshed season into the precomputed records and
   * honours without rescanning the 43 older seasons on the serving thread.
   */
  async withRefreshedSeason(
    service: LeagueService,
    season: string,
  ): Promise<DerivedLeagueCache> {
    const archive = service.archive;
    if (!archive.has(season)) return this;
    const summary = archive.summary(season);
    const CATEGORY_FIELD: Record<LeagueRecordCategory, LineField> = {
      points: 'pts',
      rebounds: 'reb',
      assists: 'ast',
      steals: 'stl',
      blocks: 'blk',
      threesMade: 'fg3m',
      fieldGoalsMade: 'fgm',
      freeThrowsMade: 'ftm',
      offensiveRebounds: 'oreb',
    };
    const MAX_INCOMPLETE = 0.005;
    const TOP = 10;

    // Scan ONLY the single refreshed season's player lines for regular-season and playoffs.
    const scopeLines: Record<LeagueScope, ReturnType<typeof archive.playerLines>> = {
      'regular-season': archive
        .playerLines(season, 'regular-season')
        .sort(
          (a, b) => a.date.localeCompare(b.date) || a.gameId.localeCompare(b.gameId),
        ),
      playoffs: summary.scopes.playoffs
        ? archive
            .playerLines(season, 'playoffs')
            .sort(
              (a, b) =>
                a.date.localeCompare(b.date) || a.gameId.localeCompare(b.gameId),
            )
        : [],
    };

    const update = (base: LeagueRecordsResponse): LeagueRecordsResponse => {
      const q = base.query;
      const sc = summary.scopes[q.scope];
      const field = CATEGORY_FIELD[q.category];
      const included = base.coverage.included.filter((s) => s !== season);
      const excluded = base.coverage.excluded.filter((e) => e.season !== season);
      let seasonEligible = false;
      if (!sc) {
        excluded.push({ season, reason: 'No games of this kind archived.' });
      } else if (
        sc.incompleteBoxGames.length / Math.max(1, sc.gameCount) >
        MAX_INCOMPLETE
      ) {
        excluded.push({
          season,
          reason: `${sc.incompleteBoxGames.length} of ${sc.gameCount} box scores do not add up to the team totals.`,
        });
      } else {
        included.push(season);
        seasonEligible = true;
      }
      included.sort();
      excluded.sort((a, b) => a.season.localeCompare(b.season));

      const priorRecords = base.records.filter((r) => r.season !== season);
      // A line below the tenth-best of the other seasons cannot enter the list or raise the mark.
      const least =
        priorRecords.length >= TOP
          ? priorRecords.map((r) => r.value).sort((a, b) => b - a)[TOP - 1]!
          : -Infinity;
      const freshRows: LeagueRecordsResponse['records'] = [];
      if (seasonEligible && sc) {
        if (q.kind === 'game') {
          for (const l of scopeLines[q.scope]) {
            const v = value(l.line, field);
            if (v === null || v < least) continue;
            freshRows.push({
              rank: 1,
              value: v,
              playerId: String(l.playerId),
              name: service.name(summary, l.playerId),
              season,
              teams: [teamRef(summary, l.teamId)],
              game: {
                id: l.gameId,
                date: l.date,
                opponent: teamRef(summary, l.opponentId),
                home: l.home,
                won: l.won,
              },
              gamesPlayed: null,
            });
          }
        } else {
          const maxGames = Math.max(0, ...sc.teams.map((t) => t.gp));
          const minGames =
            q.mode === 'per-game'
              ? q.scope === 'playoffs'
                ? 4
                : Math.ceil(0.7 * maxGames)
              : 0;
          const byPlayer = new Map<
            number,
            { gp: number; lines: Line[]; teams: { id: number; first: string }[] }
          >();
          for (const st of sc.players) {
            const r = byPlayer.get(st.playerId) ?? { gp: 0, lines: [], teams: [] };
            r.gp += st.gp;
            r.lines.push(st.totals);
            r.teams.push({ id: st.teamId, first: st.firstGame });
            byPlayer.set(st.playerId, r);
          }
          for (const [playerId, r] of byPlayer) {
            const total = value(sumLines(r.lines), field);
            if (total === null || r.gp < minGames) continue;
            const v =
              q.mode === 'per-game' ? Math.round((total / r.gp) * 100) / 100 : total;
            if (v < least) continue;
            freshRows.push({
              rank: 1,
              value: v,
              playerId: String(playerId),
              name: service.name(summary, playerId),
              season,
              teams: r.teams
                .sort((a, b) => a.first.localeCompare(b.first))
                .map((t) => teamRef(summary, t.id)),
              game: null,
              gamesPlayed: r.gp,
            });
          }
        }
      }

      const merged = [...priorRecords, ...freshRows].sort(
        (a, b) =>
          b.value - a.value ||
          (a.game?.date ?? a.season).localeCompare(b.game?.date ?? b.season),
      );
      const cutoff = merged[TOP - 1]?.value;
      const top =
        cutoff === undefined
          ? merged
          : merged.filter((r) => r.value >= cutoff).slice(0, 60);
      const ranked = top.map((r) => ({
        ...r,
        rank: top.findIndex((x) => x.value === r.value) + 1,
      }));

      const priorProg = base.progression.filter((p) => p.season !== season);
      const bestBefore = priorProg.at(-1)?.value ?? null;
      const newProg = [...priorProg];
      if (freshRows.length) {
        if (q.kind === 'game') {
          let mark = bestBefore;
          for (const r of freshRows) {
            if (mark === null || r.value > mark) {
              newProg.push({ ...r, rank: 1, kind: mark === null ? 'first' : 'new' });
              mark = r.value;
            } else if (r.value === mark) {
              newProg.push({ ...r, rank: 1, kind: 'tie' });
            }
          }
        } else {
          const topVal = Math.max(...freshRows.map((r) => r.value));
          for (const r of freshRows.filter((x) => x.value === topVal)) {
            if (bestBefore === null || r.value > bestBefore) {
              newProg.push({
                ...r,
                rank: 1,
                kind: bestBefore === null ? 'first' : 'new',
              });
            } else if (r.value === bestBefore) {
              newProg.push({ ...r, rank: 1, kind: 'tie' });
            }
          }
        }
      }

      const latestRetrieved =
        summary.source.requests
          .map((r) => r.retrievedAt)
          .sort()
          .at(-1) ?? base.provenance.retrievedAt;
      return {
        ...base,
        coverage: { included, excluded },
        records: ranked,
        progression: newProg.slice(-200),
        provenance: {
          ...base.provenance,
          retrievedAt: latestRetrieved,
          servedAt: new Date().toISOString(),
        },
      };
    };
    // Health checks and visitors are answered between the lists.
    const pause = () => new Promise((resolve) => setImmediate(resolve));
    const updatedRecords: LeagueRecordsResponse[] = [];
    for (const base of this.data.records) {
      updatedRecords.push(update(base));
      await pause();
    }

    // Only recompute honours when the refreshed season actually has playoff games.
    const honours = summary.scopes.playoffs
      ? new LeagueHonours(service).withSeason(this.data.honours, season)
      : this.data.honours;

    return new DerivedLeagueCache(
      {
        version: 1,
        inputFingerprint: this.data.inputFingerprint,
        honours,
        records: updatedRecords,
      },
      this.data.inputFingerprint,
    );
  }
}

export function loadDerivedLeagueCache(
  file = new URL('./data/derived-research.json', import.meta.url),
  expectedFingerprint?: string,
) {
  if (!existsSync(file)) return undefined;
  const bytes = readFileSync(file);
  const expectedHash = readFileSync(new URL(`${file.href}.sha256`), 'utf8').trim();
  if (createHash('sha256').update(bytes).digest('hex') !== expectedHash)
    throw new Error('Derived league results do not match their recorded digest.');
  return new DerivedLeagueCache(
    JSON.parse(bytes.toString('utf8')),
    expectedFingerprint ?? derivedInputFingerprint(),
  );
}
