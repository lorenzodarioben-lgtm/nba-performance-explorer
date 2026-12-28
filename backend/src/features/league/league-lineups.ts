// A team's five-player lineups and on/off splits. Two bases, never mixed in one table:
//   official  NBA.com's own regular-season figures (2007-08 on), read when a page asks
//   rebuilt   sums over recorded lineup stints that passed every archive check: 1996-97 on,
//             regular season, playoffs and play-in, available without NBA.com
import {
  LeagueLineupsResponseSchema,
  LineupStintsResponseSchema,
  type LeagueLineupsQuery,
  type LeagueLineupsResponse,
  type LineupScope,
  type LineupStintsQuery,
  type LineupStintsResponse,
} from '@nba-performance-explorer/contracts';
import type { EventArchive } from '../event-archive/event-archive.js';
import { EVENT_SCOPES, scopeOfGame } from '../event-archive/event-manifest.js';
import {
  onOffOf,
  paceOf,
  ratingsOf,
  teamStints,
  unitKey,
  unitsOf,
  type TeamStint,
} from '../event-archive/lineup-book.js';
import { periodEnd } from '../event-archive/rotation-stints.js';
import type { LiveResult, NbaLiveClient } from './league-live.js';
import { LeagueRequestError, teamRef, type LeagueService } from './league-service.js';

const FIRST_LINEUP_SEASON = 2007;
type Row = Record<string, unknown>;
const rowsOf = (value: unknown, name?: string) => {
  const sets =
    (
      value as {
        resultSets?: { name: string; headers: string[]; rowSet: unknown[][] }[];
      }
    ).resultSets ?? [];
  const set = name ? sets.find((s) => s.name === name) : sets[0];
  return (set?.rowSet ?? []).map((r) =>
    Object.fromEntries(set!.headers.map((h, i) => [h, r[i]])),
  ) as Row[];
};
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const ratings = (r: Row) => ({
  minutes: num(r.MIN) ?? 0,
  possessions: num(r.POSS) ?? 0,
  offRating: num(r.OFF_RATING),
  defRating: num(r.DEF_RATING),
  netRating: num(r.NET_RATING),
});

export class LeagueLineups {
  constructor(
    private readonly league: LeagueService,
    private readonly live: NbaLiveClient | undefined,
    private readonly events?: () => EventArchive | undefined,
  ) {}

  /** Official figures where NBA.com publishes them and answers; rebuilt ones otherwise. */
  async lineups(q: LeagueLineupsQuery): Promise<LeagueLineupsResponse> {
    const from = Number(q.season.slice(0, 4));
    const official = q.scope === 'regular-season' && from >= FIRST_LINEUP_SEASON;
    if (q.basis === 'rebuilt') return this.rebuilt(q, null);
    if (!official) {
      return this.rebuilt(
        q,
        q.basis === 'official'
          ? 'NBA.com’s own lineup ratings shown here cover regular seasons from 2007–08, so these are rebuilt from recorded stints.'
          : null,
      );
    }
    try {
      return await this.official(q.season, q.team, q.minMinutes, q.player);
    } catch (error) {
      if (!(error instanceof LeagueRequestError)) throw error;
      if (error.code === 'LEAGUE_TEAM_NOT_IN_SEASON') throw error;
      try {
        return this.rebuilt(
          q,
          'NBA.com’s lineup ratings could not be reached, so these are rebuilt from recorded stints.',
        );
      } catch {
        throw error;
      }
    }
  }

  private scopesOf(season: string, teamId: number) {
    const table = this.events?.()?.stints(season);
    if (!table) return [];
    const found = new Set(
      table.header.games
        .filter(([, , h, a, excluded]) => !excluded && (h === teamId || a === teamId))
        .map(([id]) => scopeOfGame(id)),
    );
    return EVENT_SCOPES.filter((s) => found.has(s));
  }

  /** The stints of one team and competition, with the games they come from. */
  private recorded(season: string, scope: LineupScope, teamIdText: string) {
    const teamId = Number(teamIdText.slice(4));
    const label = season.replace('-', '–');
    if (Number(season.slice(0, 4)) < 1996)
      throw new LeagueRequestError(
        404,
        'LEAGUE_LINEUPS_NOT_PUBLISHED',
        'Lineup records begin with 1996–97, when NBA.com’s play-by-play begins.',
      );
    const archive = this.events?.();
    const table = archive?.entry(season) ? archive.stints(season) : null;
    if (!archive || !table)
      throw new LeagueRequestError(
        404,
        'LEAGUE_LINEUPS_UNAVAILABLE',
        `No ${label} lineup records are archived.`,
      );
    const summary = this.league.archive.summary(season);
    if (!summary.teams.some((t) => t.teamId === teamId))
      throw new LeagueRequestError(
        404,
        'LEAGUE_TEAM_NOT_IN_SEASON',
        `That team did not play in ${label}.`,
      );
    const games = table.header.games.filter(
      ([id, , h, a]) => scopeOfGame(id) === scope && (h === teamId || a === teamId),
    );
    const words = {
      'regular-season': 'regular season',
      playoffs: 'playoffs',
      'play-in': 'play-in',
    };
    if (!games.length)
      throw new LeagueRequestError(
        404,
        'LEAGUE_LINEUPS_NONE',
        `${teamRef(summary, teamId).name} did not play in the ${label} ${words[scope]}.`,
      );
    return {
      teamId,
      label,
      summary,
      games,
      scopeName: words[scope],
      stints: teamStints(table, scope, teamId),
      names: new Map(table.header.players),
      retrievedAt: archive
        .entry(season)!
        .sources.map((x) => x.retrievedAt)
        .sort()
        .at(-1)!,
    };
  }

  private rebuilt(
    { season, scope, team, minMinutes, player }: LeagueLineupsQuery,
    basisNote: string | null,
  ): LeagueLineupsResponse {
    const r = this.recorded(season, scope, team);
    const name = (id: number) =>
      (
        this.league.archive.playerName(season, id) ??
        r.names.get(id) ??
        `Player ${id}`
      ).slice(0, 80);
    const units = [...unitsOf(r.stints)].filter(
      ([, u]) => !player || u.five.includes(Number(player)),
    );
    const excluded = r.games.filter((g) => g[4]);
    return LeagueLineupsResponseSchema.parse({
      season,
      team: teamRef(r.summary, r.teamId),
      scope,
      basis: 'rebuilt',
      basisNote,
      scopes: this.scopesOf(season, r.teamId),
      games: {
        eligible: r.games.length,
        used: r.games.length - excluded.length,
        excluded: excluded.map(([id, date, , , reason]) => ({
          gameId: `nba:${id}`,
          date,
          reason,
        })),
      },
      minMinutes,
      totalLineups: units.length,
      lineups: units
        .filter(([, u]) => u.total.tenths / 600 >= minMinutes)
        .sort((a, b) => b[1].total.tenths - a[1].total.tenths || (a[0] < b[0] ? -1 : 1))
        .slice(0, 60)
        .map(([id, u]) => ({
          id,
          players: u.five.map((p) => ({ playerId: String(p), name: name(p) })),
          gamesPlayed: u.games.size,
          pace: paceOf(u.total),
          ratings: ratingsOf(u.total),
        })),
      onOff: onOffOf(r.stints)
        .sort((a, b) => b.on.tenths - a.on.tenths)
        .map((p) => {
          const on = ratingsOf(p.on),
            off = ratingsOf(p.off);
          return {
            playerId: String(p.playerId),
            name: name(p.playerId),
            on,
            off,
            netDifference:
              on.netRating === null || off.netRating === null
                ? null
                : Math.round((on.netRating - off.netRating) * 10) / 10,
          };
        }),
      definitions: [
        'Rebuilt from lineup stints: each unbroken stretch with the same ten players, with its points and possessions. Not NBA.com’s published ratings.',
        'Offensive and defensive rating: points scored and allowed per 100 possessions together; net rating is the difference.',
        'A game counts only when its stints fill the clock, hold five players a side, add up to the final score and match the box-score minutes.',
        'On/off compares the team with and without the player, in games they played.',
      ],
      provenance: {
        source: 'nba-stats',
        mode: 'committed-snapshot',
        servedAt: new Date().toISOString(),
        retrievedAt: r.retrievedAt,
        sourceUpdatedAt: null,
        coverage: `${teamRef(r.summary, r.teamId).name}, ${r.label} ${r.scopeName}: ${r.stints.length} lineup stints in ${r.games.length - excluded.length} of ${r.games.length} games. Stints by Ramiro Bentes, or from NBA.com’s own rotations, out of NBA.com’s play-by-play.`,
        warnings: [],
      },
    });
  }

  /** The stints behind one five-man unit, game by game. */
  stints(q: LineupStintsQuery): LineupStintsResponse {
    const r = this.recorded(q.season, q.scope, q.team);
    const key = unitKey(q.unit.split('-'));
    const own = r.stints.filter((s) => unitKey(s.five) === key);
    if (!own.length)
      throw new LeagueRequestError(
        404,
        'LEAGUE_LINEUP_NONE',
        `Those five never played together for this team in the ${r.label} ${r.scopeName}.`,
      );
    const name = (id: number) =>
      (
        this.league.archive.playerName(q.season, id) ??
        r.names.get(id) ??
        `Player ${id}`
      ).slice(0, 80);
    const total = unitsOf(own).get(key)!.total;
    const byGame = new Map<string, TeamStint[]>();
    for (const s of own) byGame.set(s.gameId, [...(byGame.get(s.gameId) ?? []), s]);
    const clock = (period: number, tenths: number) => {
      const left = Math.max(0, periodEnd(period) - tenths);
      return `${Math.floor(left / 600)}:${String(Math.floor((left % 600) / 10)).padStart(2, '0')}`;
    };
    const sum = (list: TeamStint[], k: 'pointsFor' | 'pointsAgainst' | 'tenths') =>
      list.reduce((a, s) => a + s[k], 0);
    return LineupStintsResponseSchema.parse({
      season: q.season,
      scope: q.scope,
      team: teamRef(r.summary, r.teamId),
      players: own[0]!.five.map((p) => ({ playerId: String(p), name: name(p) })),
      ratings: ratingsOf(total),
      pointsFor: total.pointsFor,
      pointsAgainst: total.pointsAgainst,
      games: r.games
        .filter(([id]) => byGame.has(id))
        .map(([id, date, homeId, awayId]) => {
          const list = byGame.get(id)!.sort((a, b) => a.start - b.start);
          return {
            gameId: `nba:${id}`,
            date,
            opponent: teamRef(r.summary, homeId === r.teamId ? awayId : homeId),
            home: homeId === r.teamId,
            seconds: sum(list, 'tenths') / 10,
            pointsFor: sum(list, 'pointsFor'),
            pointsAgainst: sum(list, 'pointsAgainst'),
            stints: list.map((s) => ({
              period: s.period,
              from: clock(s.period, s.start),
              to: clock(s.period, s.start + s.tenths),
              seconds: s.tenths / 10,
              pointsFor: s.pointsFor,
              pointsAgainst: s.pointsAgainst,
              possessions: s.possessions,
              opponentPossessions: s.opponentPossessions,
            })),
          };
        }),
      provenance: {
        source: 'nba-stats',
        mode: 'committed-snapshot',
        servedAt: new Date().toISOString(),
        retrievedAt: r.retrievedAt,
        sourceUpdatedAt: null,
        coverage: `${own.length} stints from the archived ${r.label} ${r.scopeName} lineup records.`,
        warnings: [],
      },
    });
  }

  private async official(
    season: string,
    teamIdText: string,
    minMinutes: number,
    player: string | undefined,
  ): Promise<LeagueLineupsResponse> {
    const teamId = Number(teamIdText.slice(4));
    if (!this.live)
      throw new LeagueRequestError(
        404,
        'LEAGUE_LIVE_DISABLED',
        'Lineups need NBA.com, which this server does not contact.',
      );
    const archive = this.league.archive;
    const s = archive.has(season) ? archive.summary(season) : null;
    if (s && !s.teams.some((t) => t.teamId === teamId))
      throw new LeagueRequestError(
        404,
        'LEAGUE_TEAM_NOT_IN_SEASON',
        `That team did not play in ${season}.`,
      );
    let lineups: LiveResult<unknown>, onOff: LiveResult<unknown>;
    try {
      [lineups, onOff] = await Promise.all([
        this.live.lineups(season, teamId),
        this.live.onOff(season, teamId),
      ]);
    } catch {
      throw new LeagueRequestError(
        404,
        'LEAGUE_LINEUPS_UNAVAILABLE',
        `NBA.com’s ${season} lineup data could not be reached.`,
      );
    }
    const published = rowsOf(lineups.value, 'Lineups');
    if (!published.length)
      throw new LeagueRequestError(
        404,
        'LEAGUE_LINEUPS_NOT_PUBLISHED',
        `NBA.com publishes no ${season} lineups for this team.`,
      );
    const all = published.filter(
      (r) =>
        !player ||
        String(r.GROUP_ID ?? '')
          .split('-')
          .includes(player),
    );
    const name = (id: number, fallback: string) =>
      s ? this.league.name(s, id) : fallback;
    const listed = all
      .filter((r) => (num(r.MIN) ?? 0) >= minMinutes)
      .sort((a, b) => (num(b.MIN) ?? 0) - (num(a.MIN) ?? 0))
      .slice(0, 60)
      .map((r) => {
        const id = String(r.GROUP_ID ?? '');
        const ids = id.split('-').filter(Boolean);
        const names = String(r.GROUP_NAME ?? '').split(' - ');
        return {
          id,
          players: ids.map((pid, i) => ({
            playerId: pid,
            name: name(Number(pid), (names[i] ?? `Player ${pid}`).slice(0, 80)),
          })),
          gamesPlayed: num(r.GP) ?? 0,
          pace: num(r.PACE),
          ratings: ratings(r),
        };
      })
      .filter((l) => l.players.length === 5);
    const on = rowsOf(onOff.value, 'PlayersOnCourtTeamPlayerOnOffDetails');
    const off = new Map(
      rowsOf(onOff.value, 'PlayersOffCourtTeamPlayerOnOffDetails').map((r) => [
        Number(r.VS_PLAYER_ID),
        r,
      ]),
    );
    const onOffRows = on
      .map((r) => {
        const id = Number(r.VS_PLAYER_ID);
        const offRow = off.get(id);
        if (!offRow) return null;
        const a = ratings(r),
          b = ratings(offRow);
        return {
          playerId: String(id),
          name: name(id, String(r.VS_PLAYER_NAME ?? `Player ${id}`).slice(0, 80)),
          on: a,
          off: b,
          netDifference:
            a.netRating === null || b.netRating === null
              ? null
              : Math.round((a.netRating - b.netRating) * 10) / 10,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.on.minutes - a.on.minutes);
    const team = s
      ? teamRef(s, teamId)
      : { id: teamIdText, abbreviation: 'UNK', name: `Team ${teamId}` };
    const stamp = [lineups, onOff].sort((x, y) =>
      x.retrievedAt.localeCompare(y.retrievedAt),
    )[0]!;
    return LeagueLineupsResponseSchema.parse({
      season,
      team,
      scope: 'regular-season',
      basis: 'official',
      basisNote: null,
      scopes: this.scopesOf(season, teamId),
      games: null,
      minMinutes,
      totalLineups: all.length,
      lineups: listed,
      onOff: onOffRows,
      definitions: [
        'NBA.com calculates lineup and on/off figures from its play-by-play; this page shows them as published.',
        'Offensive and defensive rating: points scored and allowed per 100 possessions while that group (or player) was on the floor; net rating is the difference.',
        'Possessions and minutes are NBA.com’s counts for the time on the floor together. Small samples swing widely: compare minutes before ratings.',
        'On/off: the team with the player on the floor against the team with the player off it, in the same season.',
      ],
      provenance: {
        source: 'nba-stats',
        mode: stamp.cached ? 'cached' : 'live',
        servedAt: new Date().toISOString(),
        retrievedAt: stamp.retrievedAt,
        sourceUpdatedAt: null,
        coverage: `${team.name}, ${season} regular season: ${all.length} five-player lineups and ${onOffRows.length} players’ on/off splits from NBA.com Stats.`,
        warnings: [],
      },
    });
  }
}
