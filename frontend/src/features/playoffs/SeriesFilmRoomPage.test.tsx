import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import {
  LeagueSeriesFilmRoomResponseSchema,
  type LeaguePlayoffGame,
  type LeagueSeriesFilmRoomResponse,
} from '@nba-performance-explorer/contracts';

import { renderApp } from '../../test/renderApp';
import { server } from '../../test/server';
import './SeriesFilmRoomPage';

const A = { id: 'nba:1610612738', abbreviation: 'BOS', name: 'Boston Celtics' };
const B = { id: 'nba:1610612747', abbreviation: 'LAL', name: 'Los Angeles Lakers' };

const PROVENANCE = {
  source: 'nba-stats' as const,
  mode: 'committed-snapshot' as const,
  servedAt: '2026-12-22T00:00:00Z',
  retrievedAt: '2026-12-22T00:00:00Z',
  sourceUpdatedAt: null,
  coverage: 'Test playoff series film room',
  warnings: [],
};

const plan: [number[], number[], boolean][] = [
  [[25, 25, 25, 25], [20, 20, 20, 20], true],
  [[20, 25, 25, 35], [30, 25, 20, 26], false],
  [[20, 20, 20, 20, 12], [20, 20, 20, 20, 10], false],
  [[30, 30, 30, 30], [10, 10, 10, 10], true],
];

function buildGames(withPeriods: boolean): LeaguePlayoffGame[] {
  return plan.map(([a, b, aHome], i) => {
    const id = `004230010${i + 1}`;
    return {
      id: `nba:${id}`,
      sourceId: id,
      date: `2024-04-2${i + 1}`,
      home: aHome ? A : B,
      away: aHome ? B : A,
      homeScore: (aHome ? a : b).reduce((s, v) => s + v, 0),
      awayScore: (aHome ? b : a).reduce((s, v) => s + v, 0),
      neutralSite: false,
      overtimePeriods: a.length > 4 ? a.length - 4 : 0,
      venue: 'TD Garden',
      quarters: withPeriods
        ? a.map((v, p) => ({
            period: p + 1,
            home: aHome ? v : b[p]!,
            away: aHome ? b[p]! : v,
          }))
        : [],
      leaders: [
        {
          teamId: (aHome ? B : A).id,
          points: { playerId: '2544', name: 'Fixture Away Scorer', value: 20 },
          rebounds: null,
          assists: null,
        },
        {
          teamId: (aHome ? A : B).id,
          points: { playerId: '1628369', name: 'Fixture Home Scorer', value: 30 },
          rebounds: null,
          assists: null,
        },
      ],
      hasPlayByPlay: true,
    };
  });
}

function response(
  withPeriods = true,
  season = '2023-24',
): LeagueSeriesFilmRoomResponse {
  const games = buildGames(withPeriods);
  const margins = plan.map(
    ([a, b]) => a.reduce((s, v) => s + v, 0) - b.reduce((s, v) => s + v, 0),
  );
  return {
    season,
    scope: 'playoffs',
    series: {
      id: `${season}-r1-BOS-LAL`,
      legacyId: season === '2023-24' ? 'r1-BOS-LAL' : null,
      season,
      round: 1,
      winsToAdvance: 4,
      maxGames: 7,
      conference: null,
      teams: [A, B],
      wins: [4, 0],
      games: games.map((game, i) => ({
        game,
        number: i + 1,
        winner: A,
        after: [i + 1, 0] as [number, number],
      })),
      status: 'decided',
      winner: A,
      feeders: null,
      sourceIdRoundAgrees: true,
      totalPoints: [100 + 105 + 92 + 120, 80 + 101 + 90 + 40],
      overtimeGames: 1,
      homeWins: 2,
      seeds: [2, 7],
    },
    analysis: {
      games: plan.map(([a, b, aHome], i) => {
        let run = 0;
        return {
          gameId: games[i]!.id,
          number: i + 1,
          margin: margins[i]!,
          total: [...a, ...b].reduce((s, v) => s + v, 0),
          homeTeamId: (aHome ? A : B).id,
          winnerId: A.id,
          overtimePeriods: a.length > 4 ? 1 : 0,
          periods: withPeriods
            ? a.map((v, p) => {
                run += v - b[p]!;
                return {
                  period: p + 1,
                  points: [v, b[p]!] as [number, number],
                  cumulativeMargin: run,
                };
              })
            : [],
          halves: withPeriods
            ? {
                first: [a[0]! + a[1]!, b[0]! + b[1]!] as [number, number],
                second: [a[2]! + a[3]!, b[2]! + b[3]!] as [number, number],
                overtime: a.length > 4 ? ([a[4]!, b[4]!] as [number, number]) : null,
              }
            : null,
          wonFromBehindAfterThree: withPeriods ? i === 1 : null,
          clinching: i === 3,
        };
      }),
      periodBreakdownAvailable: withPeriods,
      periodTotals: withPeriods
        ? [
            { period: 'Q1', points: [95, 80] },
            { period: 'Q2', points: [100, 75] },
            { period: 'Q3', points: [100, 70] },
            { period: 'Q4', points: [110, 76] },
            { period: 'OT', points: [12, 10] },
          ]
        : [],
      pointsPerGame: [417 / 4, 311 / 4],
      averageMargin: 106 / 4,
      averageTotal: 728 / 4,
      closest: { margin: 2, gameIds: [games[2]!.id] },
      largest: { margin: 80, gameId: games[3]!.id, winnerId: A.id },
      widestPeriod: withPeriods ? { period: 'Q4', margin: 34 } : null,
      comebacksAfterThree: withPeriods ? 1 : null,
      teamBox: [
        {
          teamId: A.id,
          games: 4,
          pointsPerGame: 104.25,
          reboundsPerGame: 45.0,
          assistsPerGame: 25.0,
          turnoversPerGame: 11.5,
          fieldGoalPercentage: 0.48,
          threePointPercentage: 0.38,
          freeThrowPercentage: 0.82,
          effectiveFieldGoalPercentage: 0.56,
          trueShootingPercentage: 0.59,
        },
        {
          teamId: B.id,
          games: 4,
          pointsPerGame: 77.75,
          reboundsPerGame: 40.0,
          assistsPerGame: 19.0,
          turnoversPerGame: 14.0,
          fieldGoalPercentage: 0.42,
          threePointPercentage: 0.31,
          freeThrowPercentage: 0.74,
          effectiveFieldGoalPercentage: 0.48,
          trueShootingPercentage: 0.51,
        },
      ],
    },
    previous: [null, null],
    next: `${season}-r2-BOS-NYK`,
    champion: null,
    seedsPublished: true,
    periodNote: 'Period note.',
    playByPlayNote: 'Play-by-play is separate on each game page.',
    provenance: PROVENANCE,
  };
}

function routes(seen: string[] = [], withPeriods = true) {
  server.use(
    http.get('http://localhost/api/league/series/:id', ({ params }) => {
      seen.push(String(params.id));
      if (params.id === 'r1-BOS-LAL' || params.id === '2023-24-r1-BOS-LAL') {
        return HttpResponse.json(response(withPeriods, '2023-24'));
      }
      if (params.id === '1997-98-r1-BOS-LAL') {
        return HttpResponse.json(response(false, '1997-98'));
      }
      return HttpResponse.json(
        { error: { code: 'LEAGUE_SERIES_NOT_FOUND', message: 'No series.' } },
        { status: 404 },
      );
    }),
  );
}

describe('series film room', () => {
  it('uses a contract-valid fixture', () => {
    expect(
      LeagueSeriesFilmRoomResponseSchema.safeParse(response(true)).error?.issues ?? [],
    ).toEqual([]);
    expect(
      LeagueSeriesFilmRoomResponseSchema.safeParse(response(false, '1997-98')).error
        ?.issues ?? [],
    ).toEqual([]);
  });

  it('shows the series result, preserves legacy 2024 URLs, and moves by keyboard', async () => {
    routes();
    renderApp('/games/series/r1-BOS-LAL');
    expect(
      await screen.findByText(/Boston Celtics won the series 4–0, clinching in Game 4/),
    ).toBeInTheDocument();
    expect(screen.getByText('Seed 2')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /BOS next/ })).toHaveAttribute(
      'href',
      '/games/series/2023-24-r2-BOS-NYK',
    );
    const tape = screen.getByRole('list', { name: 'Games in the series' });
    const cards = within(tape).getAllByRole('button');
    expect(cards).toHaveLength(4);
    expect(cards[3]).toHaveAttribute('aria-pressed', 'true');
    expect(cards[3]).toHaveAccessibleName(/series clinched/);
    expect(cards[2]).toHaveAccessibleName(/in overtime/);
    expect(cards.filter((c) => c.tabIndex === 0)).toEqual([cards[3]]);
    cards[3]!.focus();
    fireEvent.keyDown(cards[3]!, { key: 'Home' });
    await waitFor(() => expect(cards[0]).toHaveAttribute('aria-pressed', 'true'));
    expect(document.activeElement).toBe(cards[0]);
    fireEvent.keyDown(cards[0]!, { key: 'ArrowRight' });
    await waitFor(() => expect(cards[1]).toHaveAttribute('aria-pressed', 'true'));
    expect(
      await screen.findByText(/trailed after three quarters and won/),
    ).toBeInTheDocument();
  });

  it('gives exact values for the selected game and renders gracefully when period scores are missing', async () => {
    routes([], false);
    renderApp('/games/series/1997-98-r1-BOS-LAL?game=3');
    expect(
      await screen.findByText(/No verified period scores are available for Game 3/),
    ).toBeInTheDocument();
    expect(screen.getByText('BOS by 80 · G4')).toBeInTheDocument();
    expect(screen.getByText('2 pts · G3')).toBeInTheDocument();
    expect(screen.getByText(/Fixture Home Scorer/)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Open box score & play-by-play/ }),
    ).toHaveAttribute('href', '/games/nba:0042300103');
  });

  it('rejects malformed links without calling the API and reports a missing series', async () => {
    const seen: string[] = [];
    routes(seen);
    renderApp('/games/series/r9-BOS-LAL');
    expect(await screen.findByRole('alert')).toHaveTextContent('not supported');
    renderApp('/games/series/r1-BOS-LAL?game=8');
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
    expect(seen).toEqual([]);
    renderApp('/games/series/r1-AAA-BBB');
    await waitFor(() => expect(seen).toEqual(['r1-AAA-BBB']));
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
  });
});
