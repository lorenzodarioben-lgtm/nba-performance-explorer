// Multi-season standings race, playoff bracket, series film room and team-season intelligence
// over the committed NBA.com league archive (all archived seasons, 1983-84 through current).
// Reconciles completed records against published standings and franchise titles, respects
// historical formats (best-of-5 first round through 2001-02, play-in cut-offs from 2020-21),
// preserves historical team identities and conferences, and never manufactures seeds or winners.
import {
  LeagueBracketResponseSchema,
  LeagueSeriesFilmRoomResponseSchema,
  LeagueStandingsRaceResponseSchema,
  LeagueTeamSeasonResponseSchema,
  type LeagueBracketResponse,
  type LeaguePlayoffGame,
  type LeaguePlayoffSeries,
  type LeaguePostseasonFormat,
  type LeagueSeriesAnalysis,
  type LeagueSeriesFilmRoomResponse,
  type LeagueSeriesGameAnalysis,
  type LeagueStandingsRaceResponse,
  type LeagueTeamRef,
  type LeagueTeamSeasonGame,
  type LeagueTeamSeasonResponse,
} from '@nba-performance-explorer/contracts';
import { LINE_FIELDS, type Line, type LeagueSeasonSummary } from './league-data.js';
import { LeagueExtras } from './league-extras.js';
import type { PostseasonExtras } from './league-extras-data.js';
import {
  LeagueRequestError,
  snapshotProvenance,
  sumLines,
  teamRef,
  type LeagueService,
} from './league-service.js';
import { shooting } from './league-teams.js';
import { archiveSnapshot } from '../wiki-archive/archive-provider.js';

type Conference = 'East' | 'West';
type Pair = [number, number];

const ROUND_SIZES = [8, 4, 2, 1] as const;
const PERIODS = ['Q1', 'Q2', 'Q3', 'Q4', 'OT'] as const;
const CLOSE_GAME_MARGIN = 5;
const DECISIVE_GAME_MARGIN = 15;
const SMALL_SAMPLE_GAMES = 5;
const ROLLING_WINDOW = 10;
const MARGIN_BIN = 5;

/** Historical postseason format rules by season start year (league rules, not invented fields). */
export function postseasonFormatFor(season: string): LeaguePostseasonFormat {
  const startYear = Number(season.slice(0, 4));
  const firstRoundWins = startYear < 2002 ? 3 : 4;
  if (startYear >= 2020) {
    return {
      playoffCut: 6,
      playInCut: 10,
      firstRoundWins,
      laterRoundWins: 4,
      label: 'Top 6 direct, 7–10 play-in · best-of-7 all rounds',
    };
  }
  if (startYear < 2002) {
    return {
      playoffCut: 8,
      playInCut: null,
      firstRoundWins: 3,
      laterRoundWins: 4,
      label: 'Top 8 per conference · best-of-5 first round, best-of-7 thereafter',
    };
  }
  return {
    playoffCut: 8,
    playInCut: null,
    firstRoundWins: 4,
    laterRoundWins: 4,
    label: 'Top 8 per conference · best-of-7 all rounds',
  };
}

const dayNumber = (date: string) =>
  Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / 86_400_000;

const lineField = (line: Line, field: (typeof LINE_FIELDS)[number]) =>
  line[LINE_FIELDS.indexOf(field)] ?? null;

/** Overtime periods derived from team minutes (240 in regulation, +25 per OT). */
function overtimeFromMinutes(minutes: number | null): number | null {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 240)
    return null;
  return Math.max(0, Math.round((minutes - 240) / 25));
}

/** Parses either season-specific (`1997-98-r4-CHI-UTA`) or legacy (`r4-BOS-DAL`) series IDs. */
export function parseSeriesId(raw: string): {
  season: string;
  round: number;
  abbreviations: [string, string];
  legacy: boolean;
} | null {
  const full =
    /^((?:19[4-9]\d|20[0-4]\d)-\d{2})-r([1-4])-([A-Z]{2,4})-([A-Z]{2,4})$/.exec(raw);
  if (full) {
    return {
      season: full[1]!,
      round: Number(full[2]),
      abbreviations: [full[3]!, full[4]!],
      legacy: false,
    };
  }
  const legacy = /^r([1-4])-([A-Z]{2,4})-([A-Z]{2,4})$/.exec(raw);
  if (legacy) {
    return {
      season: '2023-24',
      round: Number(legacy[1]),
      abbreviations: [legacy[2]!, legacy[3]!],
      legacy: true,
    };
  }
  return null;
}

/** NBA playoff game IDs encode the round in digit 8 starting in 2001-02 (`0040100101`). */
function gameIdEncodesRound(season: string): boolean {
  return Number(season.slice(0, 4)) >= 2001;
}

interface SeedTeam {
  id: number;
  wins: number;
  pct: number;
  division: string;
}
/** A first-round pairing with the team that hosted Game 1. */
interface FirstRound {
  host: number;
  visitor: number;
}

function permutations<T>(list: readonly T[]): T[][] {
  if (list.length <= 1) return [[...list]];
  return list.flatMap((x, i) =>
    permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((p) => [x, ...p]),
  );
}
const product = <T>(lists: readonly (readonly T[])[]): T[][] =>
  lists.reduce<T[][]>((all, l) => all.flatMap((a) => l.map((x) => [...a, x])), [[]]);

/** Every order of the teams by record; teams level on record appear in each possible order. */
function ordersByRecord(teams: readonly SeedTeam[]): SeedTeam[][] {
  const groups = new Map<number, SeedTeam[]>();
  for (const t of [...teams].sort((a, b) => b.pct - a.pct))
    groups.set(t.pct, [...(groups.get(t.pct) ?? []), t]);
  return product([...groups.values()].map((g) => permutations(g))).map((o) => o.flat());
}

/**
 * Seed orders the league's rule allowed for one conference's eight playoff teams.
 * - through 2003-04: the two division winners are 1-2, then record;
 * - 2004-05 and 2005-06: the three division winners are 1-3, then record;
 * - 2006-07 to 2014-15: division winners and the best other team are 1-4, then record;
 * - 2015-16 on: record alone; from 2020-21 the play-in decides 7 and 8.
 */
function seedOrders(
  startYear: number,
  teams: readonly SeedTeam[],
  playIn: readonly [number, number] | null,
): SeedTeam[][] {
  if (startYear >= 2020) {
    if (!playIn) return [];
    const last = playIn.map((id) => teams.find((t) => t.id === id));
    if (!last[0] || !last[1]) return [];
    return ordersByRecord(teams.filter((t) => !playIn.includes(t.id))).map((o) => [
      ...o,
      last[0]!,
      last[1]!,
    ]);
  }
  if (startYear >= 2015) return ordersByRecord(teams);
  const divisions = [...new Set(teams.map((t) => t.division))].map((d) => {
    const own = teams.filter((t) => t.division === d);
    const best = Math.max(...own.map((t) => t.pct));
    return own.filter((t) => t.pct === best);
  });
  return product(divisions).flatMap((winners) => {
    const others = teams.filter((t) => !winners.includes(t));
    const best = Math.max(...others.map((t) => t.pct));
    const tops =
      startYear >= 2006
        ? others.filter((t) => t.pct === best).map((t) => [...winners, t])
        : [winners];
    return tops.flatMap((top) =>
      product([
        ordersByRecord(top),
        ordersByRecord(teams.filter((t) => !top.includes(t))),
      ]).map((o) => o.flat()),
    );
  });
}

/**
 * Works out a season's playoff seeds without guessing. The seeding rule of the time gives the
 * possible orders; an order survives only if it explains every first-round pairing (1-8, 2-7,
 * 3-6, 4-5), every second-round pairing (1/8 meets 4/5, 2/7 meets 3/6) and, for teams level on
 * record, who hosted Game 1. If several survive, NBA.com's published rank must name one of them.
 */
function deriveSeeds(
  season: string,
  summary: LeagueSeasonSummary,
  firstRound: readonly FirstRound[],
  secondRound: readonly (readonly [number, number])[],
  playInGames: readonly PostseasonExtras['playIn'][number][],
): Map<number, number> | null {
  const startYear = Number(season.slice(0, 4));
  if (!summary.standings || firstRound.length !== 8) return null;
  const rows = new Map(summary.standings.map((r) => [r.teamId, r]));
  const seeds = new Map<number, number>();
  for (const conference of ['East', 'West'] as const) {
    const pairs = firstRound.filter((p) => rows.get(p.host)?.conference === conference);
    const teams = pairs.flatMap((p) =>
      [p.host, p.visitor].flatMap((id) => {
        const r = rows.get(id);
        return r && r.conference === conference
          ? [
              {
                id,
                wins: r.wins,
                pct: r.wins / Math.max(1, r.wins + r.losses),
                division: r.division ?? '',
              },
            ]
          : [];
      }),
    );
    if (pairs.length !== 4 || teams.length !== 8) return null;
    const later = secondRound.filter((p) => teams.some((t) => t.id === p[0]));
    const survivors = seedOrders(
      startYear,
      teams,
      playInSeeds(playInGames, new Set(teams.map((t) => t.id))),
    ).filter((order) => {
      const seedOf = (id: number) => order.findIndex((t) => t.id === id) + 1;
      const record = (id: number) => teams.find((t) => t.id === id)!.pct;
      return (
        pairs.every(
          (p) =>
            seedOf(p.host) + seedOf(p.visitor) === 9 &&
            // The 2020 playoffs were played on one neutral site.
            (startYear === 2019 ||
              record(p.host) !== record(p.visitor) ||
              seedOf(p.host) < seedOf(p.visitor)),
        ) &&
        later.every(([x, y]) => {
          const half = (id: number) => [1, 8, 4, 5].includes(seedOf(id));
          return half(x) === half(y);
        })
      );
    });
    // Level records can leave two orders that both fit. NBA.com's published rank then decides,
    // but only between orders that already explain every matchup.
    const distinct = [
      ...new Map(survivors.map((o) => [o.map((t) => t.id).join(), o])).values(),
    ];
    const ranked = distinct.filter((o) =>
      o.every((t, i) => rows.get(t.id)!.playoffRank === i + 1),
    );
    const order = distinct.length === 1 ? distinct[0] : ranked[0];
    if (!order) return null;
    order.forEach((t, i) => seeds.set(t.id, i + 1));
  }
  return seeds;
}

/** The 7th and 8th seeds a conference's three play-in games produced, or null. */
function playInSeeds(
  games: readonly PostseasonExtras['playIn'][number][],
  field: ReadonlySet<number>,
): [number, number] | null {
  const winnerOf = (g: (typeof games)[number]) =>
    g.homeScore > g.awayScore ? g.homeId : g.awayId;
  const played = new Map<number, number>();
  for (const g of games)
    for (const id of [g.homeId, g.awayId]) played.set(id, (played.get(id) ?? 0) + 1);
  // The 7-8 winner plays once and is in; the 8th seed comes through its second game.
  const through = [...field].filter((id) => played.has(id));
  const seventh = through.filter((id) => played.get(id) === 1);
  const eighth = through.filter((id) => played.get(id) === 2);
  if (seventh.length !== 1 || eighth.length !== 1) return null;
  const wonLast = [...games]
    .filter((g) => [g.homeId, g.awayId].includes(eighth[0]!))
    .sort((a, b) => a.date.localeCompare(b.date))
    .at(-1);
  if (!wonLast || winnerOf(wonLast) !== eighth[0]) return null;
  return [seventh[0]!, eighth[0]!];
}

/** Which play-in game this was, from the order each team appeared. */
function playInLabel(
  game: PostseasonExtras['playIn'][number],
  all: readonly PostseasonExtras['playIn'][number][],
): string {
  const earlier = all.filter(
    (g) =>
      g.date < game.date &&
      [g.homeId, g.awayId].some((id) => id === game.homeId || id === game.awayId),
  );
  if (earlier.length || game.season === '2019-20') return 'For the 8th seed';
  // The loser of the 7-8 game plays again after losing; the 9-10 loser is out.
  const loser = game.homeScore > game.awayScore ? game.awayId : game.homeId;
  return all.some((g) => g.date > game.date && [g.homeId, g.awayId].includes(loser))
    ? 'For the 7th seed'
    : 'Elimination game (9th v 10th)';
}

/** Published seeds where a source states them, otherwise seeds the season's results prove. */
function resolveSeeds(
  season: string,
  derived: Map<number, number> | null,
): { seeds: Map<number, number> | null; note: string } {
  if (season === '2023-24') {
    const published = archiveSnapshot().playoffs.seeds;
    if (published && Object.keys(published).length === 16)
      return {
        seeds: new Map(
          Object.entries(published).map(([id, seed]) => [Number(id.slice(4)), seed]),
        ),
        note: 'Seeds as published in the recorded Wikipedia series headings for the 2024 playoffs.',
      };
  }
  return derived
    ? {
        seeds: derived,
        note: `Seeds follow from ${season} records and the seeding rule of the time${
          season >= '2020-21' ? ', with 7 and 8 from the play-in results' : ''
        }; every first- and second-round matchup agrees.`,
      }
    : {
        seeds: null,
        note: 'The archived results do not settle one seeding order for this season, so no seeds are shown.',
      };
}

export class LeaguePostseason {
  private readonly bracketCache = new Map<string, LeagueBracketResponse>();

  constructor(
    private readonly league: LeagueService,
    private readonly extras: LeagueExtras = new LeagueExtras(),
  ) {}

  private resolveSeason(
    seasonArg: string | undefined,
    requirePlayoffs = false,
  ): string {
    const archive = this.league.archive;
    if (seasonArg) {
      if (!archive.has(seasonArg)) {
        throw new LeagueRequestError(
          404,
          'LEAGUE_SEASON_NOT_ARCHIVED',
          `Season ${seasonArg} is not in the league archive.`,
        );
      }
      return seasonArg;
    }
    if (requirePlayoffs) {
      const latestWithPlayoffs = [...archive.seasons]
        .reverse()
        .find((s) => (archive.summary(s).scopes.playoffs?.gameCount ?? 0) > 0);
      if (latestWithPlayoffs) return latestWithPlayoffs;
    }
    return archive.seasons.at(-1)!;
  }

  /** Reconstructs daily regular-season standings for any archived season (1983-84..current). */
  standingsRace(
    seasonArg: string | undefined,
    conference?: Conference,
  ): LeagueStandingsRaceResponse {
    const season = this.resolveSeason(seasonArg, false);
    const archive = this.league.archive;
    const summary = archive.summary(season);
    const gamesData = archive.seasonGames(season).scopes['regular-season'];
    const regSummary = summary.scopes['regular-season'];
    const standings = summary.standings;
    if (!standings?.length) {
      throw new LeagueRequestError(
        422,
        'LEAGUE_STANDINGS_RACE_NO_CONFERENCES',
        `NBA.com publishes no conference standings for ${season}, so East/West conference races cannot be constructed.`,
      );
    }
    const confByTeam = new Map<number, Conference>(
      standings.map((r) => [r.teamId, r.conference]),
    );
    const standingByTeam = new Map(standings.map((r) => [r.teamId, r]));

    // Every calendar date with at least one eligible completed game, ascending.
    const dates = [...new Set(gamesData.games.map((g) => g[1]))].sort();
    const quarantinedAll = regSummary.quarantined.map((q) => `nba:${q.gameId}`);
    const filteredTeams = summary.teams.filter(
      (t) =>
        confByTeam.has(t.teamId) &&
        (!conference || confByTeam.get(t.teamId) === conference),
    );

    const teams = filteredTeams
      .map((t) => {
        const own = gamesData.games
          .filter((g) => g[2] === t.teamId || g[3] === t.teamId)
          .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]));
        const teamQuarantined = regSummary.quarantined
          .filter((q) => q.teamIds.includes(t.teamId))
          .map((q) => ({ id: `nba:${q.gameId}`, date: q.date }));
        const qDates = teamQuarantined
          .map((q) => q.date)
          .filter((d): d is string => Boolean(d))
          .sort();

        const wins: number[] = [];
        const losses: number[] = [];
        const scheduled: number[] = [];
        let w = 0;
        let l = 0;
        let cursor = 0;
        let qCursor = 0;

        for (const date of dates) {
          // Strict <= date guarantees zero future leakage into earlier dates.
          while (cursor < own.length && own[cursor]![1] <= date) {
            const g = own[cursor++]!;
            const isHome = g[2] === t.teamId;
            if ((isHome ? g[4] : g[5]) > (isHome ? g[5] : g[4])) w++;
            else l++;
          }
          while (qCursor < qDates.length && qDates[qCursor]! <= date) qCursor++;
          wins.push(w);
          losses.push(l);
          scheduled.push(w + l + qCursor);
        }

        const st = standingByTeam.get(t.teamId);
        return {
          team: teamRef(summary, t.teamId),
          conference: confByTeam.get(t.teamId)!,
          wins,
          losses,
          scheduled,
          quarantinedGameIds: teamQuarantined.map((q) => q.id),
          publishedFinal: st
            ? {
                wins: st.wins,
                losses: st.losses,
                rank: st.playoffRank,
                division: st.division || null,
                clinch: st.clinch?.replace(/^-\s*/, '') || null,
              }
            : null,
        };
      })
      .sort((a, b) => a.team.name.localeCompare(b.team.name));

    const agreeing = standings.filter((st) => {
      const derived = regSummary.teams.find((x) => x.teamId === st.teamId);
      return derived && derived.w === st.wins && derived.l === st.losses;
    }).length;

    const warnings = [...summary.statusNotes];
    if (quarantinedAll.length) {
      warnings.push(
        `${quarantinedAll.length} regular-season game(s) quarantined (e.g. canceled or unplayed) and excluded from win–loss counts.`,
      );
    }
    warnings.push(
      'Daily ordering uses observed win percentage, then wins, then name; official NBA tie-break procedures are not simulated on intermediate dates.',
    );

    return LeagueStandingsRaceResponseSchema.parse({
      season,
      scope: 'regular-season',
      officialStandings: false,
      conference: conference ?? null,
      dates,
      teams,
      reconciledGames: regSummary.gameCount,
      quarantinedGameIds: quarantinedAll,
      publishedAgreement: { teams: standings.length, agreeing },
      postseasonFormat: postseasonFormatFor(season),
      provenance: snapshotProvenance(
        summary,
        `${season} regular-season standings race reconstructed from ${regSummary.gameCount} completed games (${dates[0] ?? '—'} to ${dates.at(-1) ?? '—'}); end-of-season W–L agrees with NBA.com published standings for ${agreeing} of ${standings.length} teams.`,
        warnings,
      ),
    });
  }

  /** Assembles the playoff bracket for any archived season (1983-84..current). */
  playoffBracket(seasonArg: string | undefined): LeagueBracketResponse {
    const season = this.resolveSeason(seasonArg, true);
    const cached = this.bracketCache.get(season);
    if (cached) {
      return {
        ...cached,
        provenance: { ...cached.provenance, servedAt: new Date().toISOString() },
      };
    }

    const archive = this.league.archive;
    const summary = archive.summary(season);
    const format = postseasonFormatFor(season);
    const poGamesData = archive.seasonGames(season).scopes.playoffs;
    const poRows = poGamesData?.games ?? [];
    const startYear = Number(season.slice(0, 4));
    const playInNote =
      startYear >= 2020
        ? 'Play-in results decide the 7th and 8th seeds. They do not count as playoff games.'
        : season === '2019-20'
          ? 'Portland beat Memphis in a one-off play-in for the West’s 8th seed. It does not count as a playoff game.'
          : null;
    const postseasonExtras = this.extras.postseason();
    const playInRows = (postseasonExtras?.playIn ?? []).filter(
      (g) => g.season === season,
    );
    const conferenceOf = new Map<number, Conference>(
      (summary.standings ?? []).map((r) => [r.teamId, r.conference]),
    );
    const playIn: LeagueBracketResponse['playIn'] = playInRows.map((g) => ({
      id: `nba:${g.gameId}`,
      date: g.date,
      conference: conferenceOf.get(g.homeId) ?? null,
      home: teamRef(summary, g.homeId),
      away: teamRef(summary, g.awayId),
      homeScore: g.homeScore,
      awayScore: g.awayScore,
      status: 'final' as const,
      label: playInLabel(g, playInRows),
    }));

    if (!poRows.length) {
      const empty = LeagueBracketResponseSchema.parse({
        season,
        scope: 'playoffs',
        format,
        series: [],
        playIn,
        playInNote,
        complete: false,
        champion: null,
        championCheck: null,
        recordedGames: 0,
        issues: [`No playoff games are archived for ${season} yet.`],
        seedsPublished: false,
        seedsNote: 'No playoff matchups have begun in the archive for this season.',
        periodScoresAvailable: false,
        provenance: snapshotProvenance(
          summary,
          `${season} playoffs: 0 games archived (postseason not yet started or no playoff logs present).`,
          summary.statusNotes,
        ),
      });
      this.bracketCache.set(season, empty);
      return empty;
    }

    const confByTeam = new Map<number, Conference>(
      (summary.standings ?? []).map((r) => [r.teamId, r.conference]),
    );
    const teamMinutes = new Map<string, number | null>(
      (poGamesData?.teamLines ?? []).map((l) => [
        `${l[0]}|${l[1]}`,
        l[2 + LINE_FIELDS.indexOf('min')] as number | null,
      ]),
    );

    // Optional bundled 2023-24 Wikipedia enrichment for period scores & venue.
    const wikiGamesById = new Map<
      string,
      {
        quarters: { period: number; home: number; away: number }[];
        venue: string | null;
      }
    >();
    if (season === '2023-24') {
      const snap = archiveSnapshot();
      for (const wg of snap.playoffs.games) {
        wikiGamesById.set(wg.sourceId, {
          quarters: wg.quarters,
          venue: wg.venue,
        });
      }
    }

    // Group player box lines by gameId+teamId to compute verified game leaders (PTS/REB/AST).
    const playersByTeamGame = new Map<
      string,
      NonNullable<typeof poGamesData>['playerLines']
    >();
    for (const pl of poGamesData?.playerLines ?? []) {
      const key = `${pl[0]}|${pl[2]}`;
      const list = playersByTeamGame.get(key);
      if (list) list.push(pl);
      else playersByTeamGame.set(key, [pl]);
    }
    const leaderOf = (gameId: string, teamId: number, field: 'pts' | 'reb' | 'ast') => {
      const rows = playersByTeamGame.get(`${gameId}|${teamId}`) ?? [];
      const idx = 3 + LINE_FIELDS.indexOf(field);
      let best: { playerId: number; value: number } | null = null;
      for (const r of rows) {
        const v = r[idx];
        if (typeof v !== 'number') continue;
        if (!best || v > best.value || (v === best.value && r[1] < best.playerId)) {
          best = { playerId: r[1], value: v };
        }
      }
      return best
        ? {
            playerId: String(best.playerId),
            name: this.league.name(summary, best.playerId),
            value: best.value,
          }
        : null;
    };

    const hasPlayByPlay = startYear >= 1996;
    const playoffGames: LeaguePlayoffGame[] = poRows.map(
      ([sourceId, date, homeId, awayId, homeScore, awayScore, neutral]) => {
        const wiki = wikiGamesById.get(sourceId);
        const quarters =
          postseasonExtras?.periods[sourceId]?.map(([h, a], i) => ({
            period: i + 1,
            home: h,
            away: a,
          })) ??
          wiki?.quarters ??
          [];
        const min = teamMinutes.get(`${sourceId}|${homeId}`) ?? null;
        const ot =
          quarters.length >= 4
            ? Math.max(0, quarters.length - 4)
            : overtimeFromMinutes(min);
        const home = teamRef(summary, homeId);
        const away = teamRef(summary, awayId);
        return {
          id: `nba:${sourceId}`,
          sourceId,
          date,
          home,
          away,
          homeScore,
          awayScore,
          neutralSite: neutral === 1,
          overtimePeriods: ot,
          venue: wiki?.venue ?? null,
          quarters,
          leaders: [
            {
              teamId: away.id,
              points: leaderOf(sourceId, awayId, 'pts'),
              rebounds: leaderOf(sourceId, awayId, 'reb'),
              assists: leaderOf(sourceId, awayId, 'ast'),
            },
            {
              teamId: home.id,
              points: leaderOf(sourceId, homeId, 'pts'),
              rebounds: leaderOf(sourceId, homeId, 'reb'),
              assists: leaderOf(sourceId, homeId, 'ast'),
            },
          ],
          hasPlayByPlay,
        };
      },
    );

    // Group games into series by unordered team pair.
    const pairs = new Map<string, LeaguePlayoffGame[]>();
    for (const game of playoffGames) {
      const key = [game.home.id, game.away.id].sort().join('|');
      const list = pairs.get(key);
      if (list) list.push(game);
      else pairs.set(key, [game]);
    }

    interface Draft {
      teams: [LeagueTeamRef, LeagueTeamRef];
      teamIds: [number, number];
      games: LeaguePlayoffGame[];
      first: string;
    }

    const drafts: Draft[] = [...pairs.values()].map((list) => {
      const ordered = [...list].sort(
        (a, b) => a.date.localeCompare(b.date) || a.sourceId.localeCompare(b.sourceId),
      );
      const firstGame = ordered[0]!;
      const teams = [firstGame.home, firstGame.away].sort(
        (a, b) =>
          a.abbreviation.localeCompare(b.abbreviation) || a.id.localeCompare(b.id),
      ) as [LeagueTeamRef, LeagueTeamRef];
      return {
        teams,
        teamIds: [Number(teams[0].id.slice(4)), Number(teams[1].id.slice(4))],
        games: ordered,
        first: firstGame.date,
      };
    });

    // Determine each team's series sequence chronologically.
    const byTeam = new Map<string, Draft[]>();
    for (const d of drafts) {
      for (const t of d.teams) {
        const list = byTeam.get(t.id);
        if (list) list.push(d);
        else byTeam.set(t.id, [d]);
      }
    }
    for (const list of byTeam.values()) {
      list.sort((a, b) => a.first.localeCompare(b.first));
    }

    // Round inference: supports standard 16-team 4-round brackets AND historical byes
    // (if one team has fewer earlier series than its opponent in a later round, we take
    // max(aIndex, bIndex) + 1 only when the format actually has byes; in 1983-84..2025-26
    // both teams always agree on round).
    const roundFor = (d: Draft): number | null => {
      const [a, b] = d.teams.map((t) => byTeam.get(t.id)!.indexOf(d) + 1);
      return a === b && a! <= ROUND_SIZES.length ? a! : null;
    };

    const firstRound: FirstRound[] = drafts
      .filter((d) => roundFor(d) === 1)
      .map((d) => {
        const host = Number(d.games[0]!.home.id.slice(4));
        return {
          host,
          visitor: d.teamIds[0] === host ? d.teamIds[1] : d.teamIds[0],
        };
      });
    const secondRound = drafts.filter((d) => roundFor(d) === 2).map((d) => d.teamIds);
    const seedResult = resolveSeeds(
      season,
      deriveSeeds(season, summary, firstRound, secondRound, playInRows),
    );
    const seedMap = seedResult.seeds;

    const canonicalIdOf = (d: Draft) => {
      const round = roundFor(d);
      const names = `${d.teams[0].abbreviation}-${d.teams[1].abbreviation}`;
      return round ? `${season}-r${round}-${names}` : `${season}-unplaced-${names}`;
    };
    const legacyIdOf = (d: Draft) => {
      const round = roundFor(d);
      if (season !== '2023-24' || !round) return null;
      return `r${round}-${d.teams[0].abbreviation}-${d.teams[1].abbreviation}`;
    };

    const issues: string[] = [];
    const checkRoundDigit = gameIdEncodesRound(season);

    const series: LeaguePlayoffSeries[] = drafts.map((d) => {
      const round = roundFor(d);
      const label = `${d.teams[0].abbreviation}–${d.teams[1].abbreviation}`;
      if (round === null) {
        issues.push(
          `${label}: the two teams' series orders disagree, so no round is assigned.`,
        );
      }
      const winsToAdvance = round === 1 ? format.firstRoundWins : format.laterRoundWins;
      const maxGames = winsToAdvance * 2 - 1;

      let tally: [number, number] = [0, 0];
      const rows = d.games.map((game, i) => {
        const winner = game.homeScore > game.awayScore ? game.home : game.away;
        tally =
          winner.id === d.teams[0].id
            ? [tally[0] + 1, tally[1]]
            : [tally[0], tally[1] + 1];
        return { game, number: i + 1, winner, after: tally };
      });

      const clinchedAt = rows.findIndex((r) => Math.max(...r.after) === winsToAdvance);
      const decided =
        d.games.length <= maxGames &&
        clinchedAt === rows.length - 1 &&
        Math.min(...tally) < winsToAdvance;
      if (!decided) {
        issues.push(
          `${label}: the archived games (${tally[0]}–${tally[1]}) do not end with a team reaching ${winsToAdvance} wins, so no winner is named.`,
        );
      }

      const confs = d.teamIds.map((id) => confByTeam.get(id) ?? null);
      const sameConference = confs[0] !== null && confs[0] === confs[1];
      if (round !== null && round < 4 && !sameConference) {
        issues.push(
          `${label}: a round ${round} series between conferences is unexpected.`,
        );
      }

      const feeders =
        round !== null && round > 1
          ? (d.teams.map((t) => {
              const earlier = byTeam.get(t.id)![round - 2];
              return earlier ? canonicalIdOf(earlier) : null;
            }) as [string | null, string | null])
          : null;

      const points = (team: LeagueTeamRef) =>
        d.games.reduce(
          (s, g) => s + (g.home.id === team.id ? g.homeScore : g.awayScore),
          0,
        );

      const sourceIdRoundAgrees =
        checkRoundDigit && round !== null
          ? d.games.every((g) => Number(g.sourceId[7]) === round)
          : null;
      if (sourceIdRoundAgrees === false) {
        issues.push(
          `${canonicalIdOf(d)}: NBA game IDs encode a different round than the derived sequence.`,
        );
      }

      return {
        id: canonicalIdOf(d),
        legacyId: legacyIdOf(d),
        season,
        round,
        winsToAdvance,
        maxGames,
        conference: round !== null && round < 4 && sameConference ? confs[0]! : null,
        teams: d.teams,
        wins: tally,
        games: rows,
        status: decided ? 'decided' : 'incomplete',
        winner: decided ? (tally[0] > tally[1] ? d.teams[0] : d.teams[1]) : null,
        feeders,
        sourceIdRoundAgrees,
        totalPoints: [points(d.teams[0]), points(d.teams[1])],
        overtimeGames: d.games.filter((g) => (g.overtimePeriods ?? 0) > 0).length,
        homeWins: d.games.filter(
          (g) => (g.homeScore > g.awayScore ? g.home.id : g.away.id) === g.home.id,
        ).length,
        seeds:
          seedMap && seedMap.has(d.teamIds[0]) && seedMap.has(d.teamIds[1])
            ? [seedMap.get(d.teamIds[0])!, seedMap.get(d.teamIds[1])!]
            : null,
      };
    });

    const counts = ROUND_SIZES.map(
      (_, i) => series.filter((s) => s.round === i + 1).length,
    );
    const byId = new Map(series.map((s) => [s.id, s]));
    const fed = series.every(
      (s) =>
        !s.feeders ||
        s.feeders.every(
          (f, i) => f !== null && byId.get(f)?.winner?.id === s.teams[i]!.id,
        ),
    );
    const complete =
      counts.every((c, i) => c === ROUND_SIZES[i]) &&
      series.length === 15 &&
      series.every((s) => s.status === 'decided') &&
      fed;
    if (!complete) {
      issues.push(
        `The archived playoff games do not form a complete four-round bracket (series per round: ${counts.join('/')}).`,
      );
    }

    const finals = series.find((s) => s.round === 4);
    const champion = complete && finals?.winner ? finals.winner : null;

    // Reconcile champion against NBA.com's franchise honours table.
    let championCheck: LeagueBracketResponse['championCheck'] = null;
    if (champion) {
      const franchises = this.extras.franchises();
      const champId = Number(champion.id.slice(4));
      const endYear = String(startYear + 1);
      const fr = franchises?.franchises.find((f) => f.teamId === champId);
      const title = fr?.championships.find((c) => c.year === endYear);
      const seasonRow = fr?.seasons.find((r) => r.season === season);
      if (title || seasonRow) {
        const agrees =
          (title ? true : false) || seasonRow?.finals === 'LEAGUE CHAMPION';
        championCheck = {
          agrees,
          detail: agrees
            ? `Reconciled with NBA.com franchise records (${endYear} NBA Champion${title?.opponent ? ` over ${title.opponent}` : ''}).`
            : `NBA.com franchise records do not list a ${endYear} title for ${champion.name}.`,
        };
      } else {
        championCheck = {
          agrees: null,
          detail: 'Franchise title table unavailable for cross-check.',
        };
      }
    }

    series.sort(
      (a, b) =>
        (a.round ?? 9) - (b.round ?? 9) ||
        (a.conference ?? '').localeCompare(b.conference ?? '') ||
        a.games[0]!.game.date.localeCompare(b.games[0]!.game.date) ||
        a.id.localeCompare(b.id),
    );

    const periodScoresAvailable = series.every((s) =>
      s.games.every((g) => g.game.quarters.length >= 4),
    );
    const warnings = [...summary.statusNotes];
    if (playInNote) warnings.push(playInNote);
    if (!seedMap) warnings.push(seedResult.note);

    const response = LeagueBracketResponseSchema.parse({
      season,
      scope: 'playoffs',
      format,
      series,
      playIn,
      playInNote,
      complete,
      champion,
      championCheck,
      recordedGames: playoffGames.length,
      issues,
      seedsPublished: seedMap !== null,
      seedsNote: seedResult.note,
      periodScoresAvailable,
      provenance: snapshotProvenance(
        summary,
        `${season} NBA playoffs: ${playoffGames.length} archived games grouped into ${series.length} series (${format.label}).${postseasonExtras ? ' Period scores: NBA.com line scores that add up to each final.' : ''}`,
        warnings,
      ),
    });
    this.bracketCache.set(season, response);
    return response;
  }

  /** Series Film Room for any playoff series across all 43 playoff seasons (plus legacy 2024 IDs). */
  seriesFilmRoom(seriesIdRaw: string): LeagueSeriesFilmRoomResponse {
    const parsed = parseSeriesId(seriesIdRaw);
    if (!parsed) {
      throw new LeagueRequestError(
        404,
        'LEAGUE_SERIES_INVALID',
        'Use a series ID such as 2023-24-r4-BOS-DAL or legacy r4-BOS-DAL.',
      );
    }
    const bracket = this.playoffBracket(parsed.season);
    const found = bracket.series.find(
      (s) =>
        s.id === seriesIdRaw ||
        (parsed.legacy && s.legacyId === seriesIdRaw) ||
        (s.round === parsed.round &&
          ((s.teams[0].abbreviation === parsed.abbreviations[0] &&
            s.teams[1].abbreviation === parsed.abbreviations[1]) ||
            (s.teams[0].abbreviation === parsed.abbreviations[1] &&
              s.teams[1].abbreviation === parsed.abbreviations[0]))),
    );
    if (!found) {
      throw new LeagueRequestError(
        404,
        'LEAGUE_SERIES_NOT_FOUND',
        `No ${parsed.season} playoff series matches ${seriesIdRaw}.`,
      );
    }

    const analysis = this.analyzeLeagueSeries(found);
    const previous: [string | null, string | null] = found.feeders ?? [null, null];
    const next =
      found.winner && found.round !== null
        ? (bracket.series.find(
            (s) =>
              s.round === found.round! + 1 &&
              s.teams.some((t) => t.id === found.winner!.id),
          )?.id ?? null)
        : null;

    const startYear = Number(found.season.slice(0, 4));
    const periodNote = analysis.periodBreakdownAvailable
      ? 'Period scores are NBA.com line scores, kept only where they add up to the final. They show each quarter’s points, not runs or lead changes inside it.'
      : 'NBA.com’s period scores are missing or do not add up to the final for at least one game here. Final scores, overtime counts, box scores and game leaders are complete.';
    const playByPlayNote =
      startYear >= 1996
        ? 'Play-by-play event analysis (scoring runs, lead changes, ties and game clock) is separate from period totals and is on each game’s page.'
        : `NBA.com does not publish play-by-play event feeds for ${found.season} (play-by-play begins in 1996–97).`;

    return LeagueSeriesFilmRoomResponseSchema.parse({
      season: found.season,
      scope: 'playoffs',
      series: found,
      analysis,
      previous,
      next,
      champion: bracket.champion,
      seedsPublished: bracket.seedsPublished,
      periodNote,
      playByPlayNote,
      provenance: {
        ...bracket.provenance,
        servedAt: new Date().toISOString(),
        warnings: [...bracket.provenance.warnings, periodNote].slice(0, 20),
      },
    });
  }

  private analyzeLeagueSeries(series: LeaguePlayoffSeries): LeagueSeriesAnalysis {
    const [a, b] = series.teams;
    const lastNumber = series.games.length;
    const games: LeagueSeriesGameAnalysis[] = series.games.map((entry) => {
      const g = entry.game;
      const aHome = g.home.id === a.id;
      const side = (home: number, away: number): Pair =>
        aHome ? [home, away] : [away, home];
      let running = 0;
      const periods = g.quarters.map((q) => {
        const points = side(q.home, q.away);
        running += points[0] - points[1];
        return { period: q.period, points, cumulativeMargin: running };
      });
      const [aFinal, bFinal] = side(g.homeScore, g.awayScore);
      const hasPeriods = periods.length >= 4;
      const sumRange = (from: number, to: number): Pair =>
        periods
          .filter((p) => p.period >= from && p.period <= to)
          .reduce<Pair>((t, p) => [t[0] + p.points[0], t[1] + p.points[1]], [0, 0]);
      const margin = aFinal - bFinal;
      const afterThree = hasPeriods ? periods[2]!.cumulativeMargin : null;
      return {
        gameId: g.id,
        number: entry.number,
        margin,
        total: aFinal + bFinal,
        homeTeamId: g.home.id,
        winnerId: entry.winner.id,
        overtimePeriods: g.overtimePeriods,
        periods,
        halves: hasPeriods
          ? {
              first: sumRange(1, 2),
              second: sumRange(3, 4),
              overtime: periods.length > 4 ? sumRange(5, 10) : null,
            }
          : null,
        wonFromBehindAfterThree:
          afterThree === null
            ? null
            : afterThree !== 0 && Math.sign(afterThree) !== Math.sign(margin),
        clinching: series.winner !== null && entry.number === lastNumber,
      };
    });

    const periodBreakdownAvailable = games.every((g) => g.periods.length >= 4);
    const periodTotals = periodBreakdownAvailable
      ? PERIODS.flatMap((label, i) => {
          const points = games.reduce<Pair>(
            (t, g) => {
              for (const p of g.periods) {
                if (label === 'OT' ? p.period > 4 : p.period === i + 1) {
                  t[0] += p.points[0];
                  t[1] += p.points[1];
                }
              }
              return t;
            },
            [0, 0],
          );
          return label === 'OT' && !games.some((g) => g.periods.length > 4)
            ? []
            : [{ period: label, points }];
        })
      : [];

    const n = games.length;
    const totals = games.reduce<Pair>(
      (t, g) => {
        const aPts = (g.total + g.margin) / 2;
        return [t[0] + aPts, t[1] + (g.total - aPts)];
      },
      [0, 0],
    );
    const absolute = games.map((g) => Math.abs(g.margin));
    const closestMargin = Math.min(...absolute);
    const largestMargin = Math.max(...absolute);
    const largest = games.find((g) => Math.abs(g.margin) === largestMargin)!;
    const widest = periodTotals.length
      ? periodTotals.reduce((best, p) =>
          Math.abs(p.points[0] - p.points[1]) >
          Math.abs(best.points[0] - best.points[1])
            ? p
            : best,
        )
      : null;

    // Aggregate archived team box lines across the series.
    const poData = this.league.archive.seasonGames(series.season).scopes.playoffs;
    const seriesGameIds = new Set(series.games.map((g) => g.game.sourceId));
    const teamBoxFor = (team: LeagueTeamRef) => {
      const tid = Number(team.id.slice(4));
      const lines = (poData?.teamLines ?? [])
        .filter((l) => seriesGameIds.has(l[0]) && l[1] === tid)
        .map((l) => l.slice(2) as Line);
      const sum = sumLines(lines);
      const sh = shooting(sum);
      const gp = lines.length || n;
      const perGame = (f: (typeof LINE_FIELDS)[number]) => {
        const v = lineField(sum, f);
        return v === null ? null : Math.round((v / gp) * 100) / 100;
      };
      return {
        teamId: team.id,
        games: gp,
        pointsPerGame: Math.round(((lineField(sum, 'pts') ?? 0) / gp) * 100) / 100,
        reboundsPerGame: perGame('reb'),
        assistsPerGame: perGame('ast'),
        turnoversPerGame: perGame('tov'),
        fieldGoalPercentage: sh.fieldGoal,
        threePointPercentage: sh.threePoint,
        freeThrowPercentage: sh.freeThrow,
        effectiveFieldGoalPercentage: sh.effectiveFieldGoal,
        trueShootingPercentage: sh.trueShooting,
      };
    };

    return {
      games,
      periodBreakdownAvailable,
      periodTotals,
      pointsPerGame: [totals[0] / n, totals[1] / n],
      averageMargin: games.reduce((s, g) => s + g.margin, 0) / n,
      averageTotal: games.reduce((s, g) => s + g.total, 0) / n,
      closest: {
        margin: closestMargin,
        gameIds: games
          .filter((g) => Math.abs(g.margin) === closestMargin)
          .map((g) => g.gameId),
      },
      largest: {
        margin: largestMargin,
        gameId: largest.gameId,
        winnerId: largest.winnerId,
      },
      widestPeriod: widest
        ? { period: widest.period, margin: widest.points[0] - widest.points[1] }
        : null,
      comebacksAfterThree: periodBreakdownAvailable
        ? games.filter((g) => g.wonFromBehindAfterThree).length
        : null,
      teamBox: [teamBoxFor(a), teamBoxFor(b)],
    };
  }

  /** Game-by-game team-season intelligence for any team and archived season (1983-84..current). */
  teamSeason(teamIdText: string, seasonArg?: string): LeagueTeamSeasonResponse {
    const teamId = Number(teamIdText.slice(4));
    const archive = this.league.archive;
    const availableSeasons = archive.seasons.filter((s) =>
      archive.summary(s).teams.some((t) => t.teamId === teamId),
    );
    if (!availableSeasons.length) {
      throw new LeagueRequestError(
        404,
        'LEAGUE_TEAM_UNKNOWN',
        'No NBA franchise in the league archive has that ID.',
      );
    }
    const season = seasonArg ?? availableSeasons.at(-1)!;
    if (!archive.has(season)) {
      throw new LeagueRequestError(
        404,
        'LEAGUE_SEASON_NOT_ARCHIVED',
        `Season ${season} is not in the league archive.`,
      );
    }
    if (!availableSeasons.includes(season)) {
      throw new LeagueRequestError(
        404,
        'LEAGUE_TEAM_NOT_IN_SEASON',
        `That team did not play in ${season}.`,
      );
    }

    const summary = archive.summary(season);
    const regSummary = summary.scopes['regular-season'];
    const regData = archive.seasonGames(season).scopes['regular-season'];
    const confByTeam = new Map<number, Conference>(
      (summary.standings ?? []).map((r) => [r.teamId, r.conference]),
    );
    const teamMinutes = new Map<string, number | null>(
      regData.teamLines.map((l) => [
        `${l[0]}|${l[1]}`,
        l[2 + LINE_FIELDS.indexOf('min')] as number | null,
      ]),
    );
    const oppWinPct = new Map<number, number>(
      regSummary.teams.map((t) => [t.teamId, t.gp ? t.w / t.gp : 0.5]),
    );

    type RawEntry = {
      sourceId: string;
      date: string;
      opponentId: number;
      location: 'home' | 'away';
      neutralSite: boolean;
      verified: boolean;
      teamScore: number | null;
      opponentScore: number | null;
      overtime: number;
    };

    const entries: RawEntry[] = [];
    for (const [sourceId, date, homeId, awayId, hp, ap, neutral] of regData.games) {
      if (homeId !== teamId && awayId !== teamId) continue;
      const isHome = homeId === teamId;
      const min = teamMinutes.get(`${sourceId}|${teamId}`) ?? null;
      entries.push({
        sourceId,
        date,
        opponentId: isHome ? awayId : homeId,
        location: isHome ? 'home' : 'away',
        neutralSite: neutral === 1,
        verified: true,
        teamScore: isHome ? hp : ap,
        opponentScore: isHome ? ap : hp,
        overtime: overtimeFromMinutes(min) ?? 0,
      });
    }
    for (const q of regSummary.quarantined) {
      if (!q.date || q.teamIds.length !== 2 || !q.teamIds.includes(teamId)) continue;
      const oppId = q.teamIds.find((id) => id !== teamId)!;
      entries.push({
        sourceId: q.gameId,
        date: q.date,
        opponentId: oppId,
        location: q.teamIds[0] === teamId ? 'home' : 'away',
        neutralSite: false,
        verified: false,
        teamScore: null,
        opponentScore: null,
        overtime: 0,
      });
    }
    entries.sort(
      (a, b) => a.date.localeCompare(b.date) || a.sourceId.localeCompare(b.sourceId),
    );
    const chronologyKnown = new Set(entries.map((e) => e.date)).size === entries.length;

    let wins = 0;
    let losses = 0;
    const games: LeagueTeamSeasonGame[] = [];
    entries.forEach((row, index) => {
      const margin =
        row.teamScore !== null && row.opponentScore !== null
          ? row.teamScore - row.opponentScore
          : null;
      if (margin !== null) {
        if (margin > 0) wins++;
        else losses++;
      }
      const prev = entries[index - 1];
      const recent = games.slice(-(ROLLING_WINDOW - 1));
      const window = [...recent.map((g) => g.margin), margin];
      games.push({
        gameNumber: index + 1,
        id: `nba:${row.sourceId}`,
        date: row.date,
        opponent: teamRef(summary, row.opponentId),
        opponentConference: confByTeam.get(row.opponentId) ?? null,
        location: row.location,
        neutralSite: row.neutralSite,
        verified: row.verified,
        teamScore: row.teamScore,
        opponentScore: row.opponentScore,
        result: margin === null ? null : margin > 0 ? 'W' : 'L',
        margin,
        overtime: row.overtime,
        restDays:
          chronologyKnown && prev
            ? Math.max(0, dayNumber(row.date) - dayNumber(prev.date) - 1)
            : null,
        observedWins: wins,
        observedLosses: losses,
        rollingMargin:
          chronologyKnown &&
          window.length === ROLLING_WINDOW &&
          window.every((m): m is number => m !== null)
            ? window.reduce((s, m) => s + m, 0) / ROLLING_WINDOW
            : null,
      });
    });

    type SplitKey = LeagueTeamSeasonResponse['splits'][number]['key'];
    const makeSplit = (
      key: SplitKey,
      group: LeagueTeamSeasonResponse['splits'][number]['group'],
      label: string,
      definition: string,
      list: readonly LeagueTeamSeasonGame[],
    ) => {
      const sample = list.filter((g) => g.verified);
      const w = sample.filter((g) => g.result === 'W').length;
      const mean = (pick: (g: LeagueTeamSeasonGame) => number) =>
        sample.length ? sample.reduce((s, g) => s + pick(g), 0) / sample.length : null;
      return {
        key,
        group,
        label,
        definition,
        games: sample.length,
        wins: w,
        losses: sample.length - w,
        winPercentage: sample.length ? w / sample.length : null,
        pointsFor: mean((g) => g.teamScore!),
        pointsAgainst: mean((g) => g.opponentScore!),
        marginPerGame: mean((g) => g.margin!),
        smallSample: sample.length < SMALL_SAMPLE_GAMES,
      };
    };

    const MONTH_META: readonly [SplitKey, string, string][] = [
      ['month-10', 'October', '10'],
      ['month-11', 'November', '11'],
      ['month-12', 'December', '12'],
      ['month-01', 'January', '01'],
      ['month-02', 'February', '02'],
      ['month-03', 'March', '03'],
      ['month-04', 'April', '04'],
      ['month-05', 'May', '05'],
      ['month-06', 'June', '06'],
      ['month-07', 'July', '07'],
      ['month-08', 'August', '08'],
      ['month-09', 'September', '09'],
    ];

    const splits: LeagueTeamSeasonResponse['splits'] = [
      makeSplit(
        'all',
        'overall',
        'All verified games',
        'Every paired regular-season final.',
        games,
      ),
      makeSplit(
        'home',
        'venue',
        'Home',
        'Regular-season home games (including designated home at neutral sites).',
        games.filter((g) => g.location === 'home'),
      ),
      makeSplit(
        'away',
        'venue',
        'Away',
        'Regular-season road games.',
        games.filter((g) => g.location === 'away'),
      ),
      makeSplit(
        'vs-east',
        'opponent',
        'vs East',
        `Opponent in the Eastern Conference (${season} alignment).`,
        games.filter((g) => g.opponentConference === 'East'),
      ),
      makeSplit(
        'vs-west',
        'opponent',
        'vs West',
        `Opponent in the Western Conference (${season} alignment).`,
        games.filter((g) => g.opponentConference === 'West'),
      ),
      makeSplit(
        'vs-winning',
        'opponent',
        'vs winning teams',
        'Opponent finished above .500 in regular-season games.',
        games.filter(
          (g) => (oppWinPct.get(Number(g.opponent.id.slice(4))) ?? 0.5) > 0.5,
        ),
      ),
      makeSplit(
        'vs-losing',
        'opponent',
        'vs losing teams',
        'Opponent finished below .500 in regular-season games.',
        games.filter(
          (g) => (oppWinPct.get(Number(g.opponent.id.slice(4))) ?? 0.5) < 0.5,
        ),
      ),
      ...(chronologyKnown
        ? [
            makeSplit(
              'back-to-back',
              'rest',
              'Second of a back-to-back',
              'Played the calendar day after the previous game (0 rest days).',
              games.filter((g) => g.restDays === 0),
            ),
            makeSplit(
              'one-day-rest',
              'rest',
              'One day of rest',
              'Exactly one calendar day without a game before this one.',
              games.filter((g) => g.restDays === 1),
            ),
            makeSplit(
              'two-plus-rest',
              'rest',
              'Two or more days of rest',
              'Two or more calendar days without a game; excludes the season opener.',
              games.filter((g) => g.restDays !== null && g.restDays >= 2),
            ),
          ]
        : []),
      makeSplit(
        'close',
        'margin',
        `Decided by ${CLOSE_GAME_MARGIN} or fewer`,
        `Final margin of ${CLOSE_GAME_MARGIN} points or fewer, overtime included.`,
        games.filter(
          (g) => g.margin !== null && Math.abs(g.margin) <= CLOSE_GAME_MARGIN,
        ),
      ),
      makeSplit(
        'decisive',
        'margin',
        `Decided by ${DECISIVE_GAME_MARGIN} or more`,
        `Final margin of ${DECISIVE_GAME_MARGIN} points or more.`,
        games.filter(
          (g) => g.margin !== null && Math.abs(g.margin) >= DECISIVE_GAME_MARGIN,
        ),
      ),
      makeSplit(
        'overtime',
        'margin',
        'Overtime games',
        'Games with at least one overtime period.',
        games.filter((g) => g.overtime > 0),
      ),
      ...MONTH_META.filter(([, , m]) =>
        games.some((g) => g.date.slice(5, 7) === m),
      ).map(([key, label, month]) =>
        makeSplit(
          key,
          'month',
          label,
          `Games played in ${label}.`,
          games.filter((g) => g.date.slice(5, 7) === month),
        ),
      ),
    ];

    // Streaks
    type Streak = NonNullable<LeagueTeamSeasonResponse['longestWinStreak']>;
    const runs: Streak[] = [];
    if (chronologyKnown) {
      let current: Streak | null = null;
      for (const g of games) {
        if (!g.result) {
          current = null;
          continue;
        }
        if (current && current.kind === g.result) {
          current.length++;
          current.toGame = g.gameNumber;
          current.to = g.date;
        } else {
          current = {
            kind: g.result,
            length: 1,
            fromGame: g.gameNumber,
            toGame: g.gameNumber,
            from: g.date,
            to: g.date,
          };
          runs.push(current);
        }
      }
    }
    const longest = (kind: 'W' | 'L') =>
      runs
        .filter((r) => r.kind === kind)
        .reduce<Streak | null>(
          (best, r) => (!best || r.length > best.length ? r : best),
          null,
        );

    // Margin bins
    const margins = games.flatMap((g) => (g.margin === null ? [] : [g.margin]));
    const bins: LeagueTeamSeasonResponse['marginBins'] = [];
    if (margins.length) {
      const lo = Math.floor(Math.min(...margins, -1) / MARGIN_BIN) * MARGIN_BIN;
      const hi = (Math.floor(Math.max(...margins, 1) / MARGIN_BIN) + 1) * MARGIN_BIN;
      for (let from = lo; from < hi; from += MARGIN_BIN) {
        const inBin = margins.filter((m) => m >= from && m < from + MARGIN_BIN);
        bins.push({
          from,
          to: from + MARGIN_BIN,
          wins: inBin.filter((m) => m > 0).length,
          losses: inBin.filter((m) => m < 0).length,
        });
      }
    }

    // Opponents
    const byOpp = new Map<string, LeagueTeamSeasonGame[]>();
    for (const g of games) {
      const list = byOpp.get(g.opponent.id);
      if (list) list.push(g);
      else byOpp.set(g.opponent.id, [g]);
    }
    const opponents = [...byOpp.values()]
      .map((list) => {
        const sample = list.filter((g) => g.verified);
        return {
          opponent: list[0]!.opponent,
          conference: list[0]!.opponentConference,
          scheduled: list.length,
          verified: sample.length,
          wins: sample.filter((g) => g.result === 'W').length,
          losses: sample.filter((g) => g.result === 'L').length,
          pointsFor: sample.reduce((s, g) => s + g.teamScore!, 0),
          pointsAgainst: sample.reduce((s, g) => s + g.opponentScore!, 0),
          gameNumbers: list.map((g) => g.gameNumber),
        };
      })
      .sort((a, b) => a.opponent.name.localeCompare(b.opponent.name));

    const extremes = (sign: 1 | -1) => {
      const pool = games.filter(
        (g) => g.margin !== null && Math.sign(g.margin) === sign,
      );
      if (!pool.length) return [];
      const peak = Math.max(...pool.map((g) => g.margin! * sign));
      return pool.filter((g) => g.margin! * sign === peak).map((g) => g.gameNumber);
    };

    const team = teamRef(summary, teamId);
    const verifiedGames = games.filter((g) => g.verified).length;
    return LeagueTeamSeasonResponseSchema.parse({
      season,
      availableSeasons,
      scope: 'regular-season',
      team,
      conference: confByTeam.get(teamId) ?? null,
      chronologyKnown,
      games,
      verifiedGames,
      splits,
      longestWinStreak: longest('W'),
      longestLosingStreak: longest('L'),
      streakRuns: runs,
      marginBins: bins,
      opponents,
      largestWins: extremes(1),
      largestLosses: extremes(-1),
      provenance: snapshotProvenance(
        summary,
        `${team.name} ${season} regular season: ${verifiedGames} paired NBA.com finals (${games[0]?.date ?? '—'} to ${games.at(-1)?.date ?? '—'}).`,
        summary.statusNotes,
      ),
    });
  }
}
