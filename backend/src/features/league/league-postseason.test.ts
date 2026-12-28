import { describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  LeagueBracketResponseSchema,
  LeagueSeriesFilmRoomResponseSchema,
  LeagueStandingsRaceResponseSchema,
  LeagueTeamSeasonResponseSchema,
} from '@nba-performance-explorer/contracts';
import { createApp } from '../../app.js';
import { LeagueExtras } from './league-extras.js';
import { LeagueService } from './league-service.js';
import { LeagueHonours } from './league-honours.js';
import {
  LeaguePostseason,
  parseSeriesId,
  postseasonFormatFor,
} from './league-postseason.js';

describe('multi-season standings race, playoff bracket, series film room and team season', () => {
  const service = new LeagueService();
  const postseason = new LeaguePostseason(service, new LeagueExtras());
  const withoutPostseason = new LeagueExtras();
  withoutPostseason.postseason = () => null;
  const honours = new LeagueHonours(service);
  const allSeasons = service.archive.seasons;

  it('parses both season-specific and legacy 2024 series IDs cleanly', () => {
    expect(parseSeriesId('2023-24-r4-BOS-DAL')).toEqual({
      season: '2023-24',
      round: 4,
      abbreviations: ['BOS', 'DAL'],
      legacy: false,
    });
    expect(parseSeriesId('r4-BOS-DAL')).toEqual({
      season: '2023-24',
      round: 4,
      abbreviations: ['BOS', 'DAL'],
      legacy: true,
    });
    expect(parseSeriesId('1997-98-r4-CHI-UTA')).toEqual({
      season: '1997-98',
      round: 4,
      abbreviations: ['CHI', 'UTA'],
      legacy: false,
    });
    expect(parseSeriesId('bad-id')).toBeNull();
  });

  it('models historical postseason formats accurately across eras', () => {
    expect(postseasonFormatFor('1983-84')).toMatchObject({
      playoffCut: 8,
      playInCut: null,
      firstRoundWins: 3,
      laterRoundWins: 4,
    });
    expect(postseasonFormatFor('2001-02').firstRoundWins).toBe(3);
    expect(postseasonFormatFor('2002-03').firstRoundWins).toBe(4);
    expect(postseasonFormatFor('2019-20').playInCut).toBeNull();
    expect(postseasonFormatFor('2020-21')).toMatchObject({
      playoffCut: 6,
      playInCut: 10,
      firstRoundWins: 4,
    });
  });

  const firstHalfSeasons = allSeasons.filter((s) => Number(s.slice(0, 4)) < 2005);
  const secondHalfSeasons = allSeasons.filter((s) => Number(s.slice(0, 4)) >= 2005);

  /** Positions where a series goes the wrong way. One list per series keeps this quick. */
  const steps = (values: readonly (number | string)[], bad: 'falls' | 'stalls') =>
    values.flatMap((v, i) => {
      if (!i) return [];
      const before = values[i - 1]!;
      return v < before || (bad === 'stalls' && v === before) ? [i] : [];
    });

  function assertRaceSeasons(seasons: readonly string[]) {
    for (const season of seasons) {
      const race = postseason.standingsRace(season);
      expect(LeagueStandingsRaceResponseSchema.safeParse(race).success).toBe(true);
      expect(race.officialStandings).toBe(false);
      expect(race.dates.length).toBeGreaterThan(0);
      // Dates must be strictly ascending.
      expect(steps(race.dates, 'stalls'), season).toEqual([]);
      // Every team's final date wins/losses must agree with NBA.com published standings,
      // and cumulative counts must be monotonic (no future leakage).
      expect(race.publishedAgreement?.agreeing).toBe(race.publishedAgreement?.teams);
      for (const t of race.teams) {
        expect(t.wins).toHaveLength(race.dates.length);
        expect(t.losses).toHaveLength(race.dates.length);
        expect(steps(t.wins, 'falls'), `${season} ${t.team.name} wins`).toEqual([]);
        expect(steps(t.losses, 'falls'), `${season} ${t.team.name} losses`).toEqual([]);
        if (t.publishedFinal) {
          expect(t.wins.at(-1)).toBe(t.publishedFinal.wins);
          expect(t.losses.at(-1)).toBe(t.publishedFinal.losses);
        }
      }
      // On opening night, no team can have played more than 1 game (proves no future leakage).
      for (const t of race.teams) {
        expect(t.wins[0]! + t.losses[0]!).toBeLessThanOrEqual(1);
      }
    }
  }

  it('reconstructs daily standings race for 1983-84 through 2004-05 matching published finals with zero future leakage', () => {
    expect(allSeasons.length).toBeGreaterThanOrEqual(44);
    expect(firstHalfSeasons.length).toBe(22);
    assertRaceSeasons(firstHalfSeasons);
  }, 30_000);

  it('reconstructs daily standings race for 2005-06 through 2026-27 matching published finals with zero future leakage', () => {
    expect(secondHalfSeasons.length).toBeGreaterThanOrEqual(22);
    assertRaceSeasons(secondHalfSeasons);
  }, 30_000);

  it('handles historical conference moves, shortened seasons, and canceled games in standings race', () => {
    const mia88 = postseason.standingsRace('1988-89', 'West');
    expect(mia88.teams.some((t) => t.team.abbreviation === 'MIA')).toBe(true);
    const mia89 = postseason.standingsRace('1989-90', 'East');
    expect(mia89.teams.some((t) => t.team.abbreviation === 'MIA')).toBe(true);
    const race1213 = postseason.standingsRace('2012-13', 'East');
    expect(race1213.quarantinedGameIds).toContain('nba:0021201214');
    const race9899 = postseason.standingsRace('1998-99');
    expect(race9899.reconciledGames).toBe(725);
  });

  let championBySeason: Map<string, string> | undefined;
  function assertPlayoffBrackets(seasons: readonly string[]) {
    championBySeason ??= new Map(
      honours.honours().champions.map((c) => [c.season, c.champion.id]),
    );
    let seededCount = 0;
    for (const season of seasons) {
      const bracket = postseason.playoffBracket(season);
      expect(LeagueBracketResponseSchema.safeParse(bracket).success).toBe(true);
      expect(bracket.complete, `${season} issues: ${bracket.issues.join('; ')}`).toBe(
        true,
      );
      expect(bracket.series).toHaveLength(15);
      expect(bracket.champion).not.toBeNull();
      expect(bracket.champion?.id).toBe(championBySeason.get(season));
      expect(bracket.championCheck?.agrees).toBe(true);

      const expectedR1Wins = Number(season.slice(0, 4)) < 2002 ? 3 : 4;
      for (const s of bracket.series) {
        expect(s.status).toBe('decided');
        expect(s.winner).not.toBeNull();
        expect(s.winsToAdvance).toBe(s.round === 1 ? expectedR1Wins : 4);
        expect(Math.max(...s.wins)).toBe(s.winsToAdvance);
        expect(s.id.startsWith(`${season}-r`)).toBe(true);
      }
      if (bracket.seedsPublished) seededCount++;
    }
    return seededCount;
  }

  it('reconstructs complete playoff brackets for 1983-84 through 2004-05 and reconciles champions', () => {
    const seasons = firstHalfSeasons.filter(
      (s) => (service.archive.summary(s).scopes.playoffs?.gameCount ?? 0) > 0,
    );
    expect(seasons.length).toBe(22);
    const seededCount = assertPlayoffBrackets(seasons);
    // Every season's seeds follow from its published standings and first-round pairings.
    expect(seededCount).toBe(seasons.length);
  }, 30_000);

  it('reconstructs complete playoff brackets for 2005-06 through 2025-26, reconciles champions, and handles in-progress season', () => {
    const seasons = secondHalfSeasons.filter(
      (s) => (service.archive.summary(s).scopes.playoffs?.gameCount ?? 0) > 0,
    );
    expect(seasons.length).toBeGreaterThanOrEqual(21);
    const seededCount = assertPlayoffBrackets(seasons);
    expect(seededCount).toBe(seasons.length);
    // Known brackets: a play-in team keeps the seed it won, and the 2020 bubble used a play-in too.
    const seedOf = (season: string, abbreviation: string) => {
      const s = postseason
        .playoffBracket(season)
        .series.find(
          (x) => x.round === 1 && x.teams.some((t) => t.abbreviation === abbreviation),
        )!;
      return s.seeds?.[s.teams.findIndex((t) => t.abbreviation === abbreviation)];
    };
    expect(seedOf('2022-23', 'MIA')).toBe(8);
    expect(seedOf('2022-23', 'ATL')).toBe(7);
    expect(seedOf('2020-21', 'MEM')).toBe(8);
    expect(seedOf('2019-20', 'POR')).toBe(8);
    expect(seedOf('2012-13', 'OKC')).toBe(1);

    // Current in-progress season (2026-27) returns honest empty state without fabricating opponents.
    const currentBracket = postseason.playoffBracket('2026-27');
    expect(currentBracket.series).toEqual([]);
    expect(currentBracket.complete).toBe(false);
    expect(currentBracket.champion).toBeNull();
  }, 30_000);

  it('lists the play-in games of every season that had them and none before', () => {
    const count = (season: string) => {
      const b = postseason.playoffBracket(season);
      for (const g of b.playIn) {
        expect(g.id).toMatch(/^nba:005/);
        expect(g.homeScore).not.toBe(g.awayScore);
        expect(g.label).not.toBe('');
      }
      return b.playIn.length;
    };
    expect(count('2018-19')).toBe(0);
    expect(count('2019-20')).toBe(1);
    for (const season of ['2020-21', '2021-22', '2022-23', '2023-24', '2024-25'])
      expect(count(season)).toBe(6);
    // Without the extras file the bracket still works and claims no play-in results.
    expect(
      new LeaguePostseason(service, withoutPostseason).playoffBracket('2022-23').playIn,
    ).toEqual([]);
  });

  it('gives period scores that add up to every final they are shown for', () => {
    for (const season of ['1983-84', '1997-98', '2009-10', '2024-25']) {
      const games = postseason
        .playoffBracket(season)
        .series.flatMap((s) => s.games.map((g) => g.game));
      const scored = games.filter((g) => g.quarters.length);
      expect(scored.length).toBe(games.length);
      for (const g of scored) {
        expect(g.quarters.reduce((t, q) => t + q.home, 0)).toBe(g.homeScore);
        expect(g.quarters.reduce((t, q) => t + q.away, 0)).toBe(g.awayScore);
        expect(g.quarters.length).toBe(4 + (g.overtimePeriods ?? 0));
      }
    }
  });

  it('serves Series Film Room across eras, preserves legacy 2024 IDs, prevents repeated-matchup collisions, and handles missing period scores', () => {
    // Legacy 2024 URL resolves cleanly with period breakdowns.
    const legacyFinals = postseason.seriesFilmRoom('r4-BOS-DAL');
    expect(LeagueSeriesFilmRoomResponseSchema.safeParse(legacyFinals).success).toBe(
      true,
    );
    expect(legacyFinals.season).toBe('2023-24');
    expect(legacyFinals.series.id).toBe('2023-24-r4-BOS-DAL');
    expect(legacyFinals.series.legacyId).toBe('r4-BOS-DAL');
    expect(legacyFinals.analysis.periodBreakdownAvailable).toBe(true);
    expect(legacyFinals.analysis.periodTotals.length).toBeGreaterThanOrEqual(4);
    expect(legacyFinals.series.winner?.abbreviation).toBe('BOS');

    // Repeated Finals matchups across different seasons never collide (CLE vs GSW in 2015..2018).
    const cavs16 = postseason.seriesFilmRoom('2015-16-r4-CLE-GSW');
    const warriors17 = postseason.seriesFilmRoom('2016-17-r4-CLE-GSW');
    expect(cavs16.series.winner?.abbreviation).toBe('CLE');
    expect(cavs16.series.wins).toEqual([4, 3]);
    expect(warriors17.series.winner?.abbreviation).toBe('GSW');
    expect(warriors17.series.wins).toEqual([1, 4]);
    expect(cavs16.analysis.periodBreakdownAvailable).toBe(true);
    // Missing period breakdowns leave the series and every game fully accessible.
    const bare = new LeaguePostseason(service, withoutPostseason).seriesFilmRoom(
      '2015-16-r4-CLE-GSW',
    );
    expect(bare.analysis.periodBreakdownAvailable).toBe(false);
    expect(bare.analysis.games).toHaveLength(7);
    expect(bare.analysis.teamBox[0].pointsPerGame).toBeGreaterThan(90);

    // Pre-2003 best-of-5 first round + historical abbreviation (`SEA`, `NJN`, `CHH`).
    const r1_98 = postseason
      .playoffBracket('1997-98')
      .series.find((s) => s.round === 1)!;
    const room98 = postseason.seriesFilmRoom(r1_98.id);
    expect(room98.series.winsToAdvance).toBe(3);
    expect(Math.max(...room98.series.wins)).toBe(3);
    expect(room98.next).not.toBeNull();
  });

  it('builds multi-season team season intelligence across eras including bubble months and quarantined games', () => {
    const bos24 = postseason.teamSeason('nba:1610612738', '2023-24');
    expect(LeagueTeamSeasonResponseSchema.safeParse(bos24).success).toBe(true);
    expect(bos24.verifiedGames).toBe(82);
    expect(bos24.games.at(-1)?.observedWins).toBe(64);

    // 2019-20 bubble had games in July & August.
    const lal20 = postseason.teamSeason('nba:1610612747', '2019-20');
    expect(lal20.splits.some((s) => s.key === 'month-08')).toBe(true);

    // 2012-13 BOS has 81 verified + 1 quarantined canceled game (nba:0021201214).
    const bos13 = postseason.teamSeason('nba:1610612738', '2012-13');
    expect(bos13.verifiedGames).toBe(81);
    expect(bos13.games.some((g) => g.id === 'nba:0021201214' && !g.verified)).toBe(
      true,
    );
  });

  it('exposes the new multi-season endpoints over HTTP with strict validation', async () => {
    const app = createApp(undefined, { leagueService: service });
    const race = await request(app).get(
      '/api/league/standings-race?season=1995-96&conference=East',
    );
    expect(race.status).toBe(200);
    expect(race.body.season).toBe('1995-96');
    expect(
      race.body.teams
        .find((t: { team: { abbreviation: string } }) => t.team.abbreviation === 'CHI')
        ?.wins.at(-1),
    ).toBe(72);

    const bracket = await request(app).get('/api/league/bracket?season=1995-96');
    expect(bracket.status).toBe(200);
    expect(bracket.body.champion.abbreviation).toBe('CHI');

    const film = await request(app).get('/api/league/series/1995-96-r4-CHI-SEA');
    expect(film.status).toBe(200);
    expect(film.body.series.winner.abbreviation).toBe('CHI');

    const legacy = await request(app).get('/api/league/series/r4-BOS-DAL');
    expect(legacy.status).toBe(200);
    expect(legacy.body.season).toBe('2023-24');

    const team = await request(app).get(
      '/api/league/team-season?team=nba:1610612741&season=1995-96',
    );
    expect(team.status).toBe(200);
    expect(team.body.games.at(-1).observedWins).toBe(72);

    expect((await request(app).get('/api/league/series/invalid')).status).toBe(400);
    expect((await request(app).get('/api/league/bracket?season=2024-26')).status).toBe(
      400,
    );
    expect((await request(app).get('/api/league/bracket?season=1946-47')).status).toBe(
      404,
    );
  });
});
