// What was known about a game at a chosen time. Answers come only from journal lines held by
// then, so nothing learned later can change them. Results, minutes played and corrections made
// after a game are not stored with these facts and cannot appear here.
import {
  KNOWN_AT_VERSION,
  KnownAtResponseSchema,
  type KnownAtResponse,
} from '@nba-performance-explorer/contracts';
import type { CurrentStore, MemberLine } from './current-store.js';
import { sideState } from './ingest.js';

/**
 * `observed` (the default) uses only what this app itself held at `at`. `published` also admits
 * facts published by then but fetched later, each marked `reconstructed`; facts without a
 * publication time are never admitted that way.
 */
export function knownAt(
  store: CurrentStore,
  gameId: string,
  at: string,
  basis: 'observed' | 'published' = 'observed',
): KnownAtResponse | null {
  const cutoff = Date.parse(at);
  if (!Number.isFinite(cutoff)) throw new Error('Invalid cutoff.');
  const id = gameId.replace(/^nba:/, '');
  store.sync();
  const held = (line: { at: string }) => Date.parse(line.at) <= cutoff;
  const admits = (line: { at: string; pub?: string | null }) =>
    line.pub
      ? Date.parse(line.pub) <= cutoff && (held(line) || basis === 'published')
      : held(line);
  const evidence = (
    line: { at: string; pub?: string | null },
    revision: string | null,
  ) => ({
    revision,
    publishedAt: line.pub ?? null,
    observedAt: line.at,
    basis: held(line) ? ('observed' as const) : ('reconstructed' as const),
  });

  const schedule = store.scheduleHistory(id).filter(held).at(-1) ?? null;
  // Which teams play is part of the schedule; without it nothing can be placed.
  const known =
    schedule ?? (basis === 'published' ? store.scheduleHistory(id)[0] : null);
  if (!known) return null;
  const lines = store.gameLines(id);
  const report = [...store.reports.values()]
    .filter(admits)
    .sort((a, b) => a.pub.localeCompare(b.pub))
    .at(-1);

  const members = new Map<number, MemberLine>();
  for (const line of store.rosterHistory())
    if (line.t === 'member' && held(line)) members.set(line.id, line);

  return KnownAtResponseSchema.parse({
    version: KNOWN_AT_VERSION,
    gameId: `nba:${id}`,
    at: new Date(cutoff).toISOString(),
    basis,
    replay: store.state.replay,
    schedule: schedule
      ? {
          date: schedule.date,
          startTimeUtc: schedule.tip,
          state: schedule.st,
          homeTeamId: `nba:${schedule.home}`,
          awayTeamId: `nba:${schedule.away}`,
          source: 'nba-schedule',
          ...evidence(schedule, null),
        }
      : null,
    latestReport: report
      ? { revision: report.rev, publishedAt: report.pub, observedAt: report.at }
      : null,
    teams: [known.away, known.home].map((teamId) => {
      // Starting groups carry the stamp of their last edit, so only holding one counts.
      const state = sideState(lines, teamId, known.date, (l) =>
        l.t === 'lineup' ? held(l) : admits(l),
      );
      return {
        teamId: `nba:${teamId}`,
        report: state.report?.st ?? 'none',
        availability: [...state.players.values()]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((l) => ({
            playerId: String(l.id),
            name: l.name,
            status: l.st,
            reason: l.why,
            source: 'nba-injury-report' as const,
            ...evidence(l, l.rev),
          })),
        starters: state.lineup
          ? {
              state: state.lineup.st,
              playerIds: state.lineup.five.map((p) => String(p.id)),
              source: 'nba-daily-lineups' as const,
              ...evidence({ at: state.lineup.at }, null),
            }
          : null,
        roster: [...members.values()]
          .filter((m) => m.team === teamId)
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((m) => ({
            playerId: String(m.id),
            name: m.name,
            twoWay: m.two,
            source: m.src,
            ...evidence(m, m.move ?? null),
          })),
      };
    }),
  });
}
