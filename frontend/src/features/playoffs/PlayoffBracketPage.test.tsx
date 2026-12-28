import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import {
  LeagueBracketResponseSchema,
  type LeagueBracketResponse,
  type LeaguePlayoffGame,
  type LeaguePlayoffSeries,
} from '@nba-performance-explorer/contracts';

import { renderApp } from '../../test/renderApp';
import { server } from '../../test/server';
import { bracketColumns, playoffRecord, seriesForGame } from './bracket-layout';
import './PlayoffBracketPage';

const API = 'http://localhost/api/league/bracket';
const SEASONS_API = 'http://localhost/api/league/seasons';

const team = (conf: 'E' | 'W', i: number) => ({
  id: `nba:${conf === 'E' ? 1610612700 + i : 1610612710 + i}`,
  abbreviation: `${conf}${String.fromCharCode(65 + i)}X`,
  name: `${conf === 'E' ? 'East' : 'West'} Team ${String.fromCharCode(65 + i)}`,
});

const PROVENANCE = {
  source: 'nba-stats' as const,
  mode: 'committed-snapshot' as const,
  servedAt: '2026-12-22T00:00:00Z',
  retrievedAt: '2026-12-22T00:00:00Z',
  sourceUpdatedAt: null,
  coverage: 'Test playoff bracket',
  warnings: [],
};

let seq = 0;
function game(
  season: string,
  round: number,
  winner: ReturnType<typeof team>,
  loser: ReturnType<typeof team>,
): LeaguePlayoffGame {
  seq++;
  const yy = season.slice(2, 4);
  const sourceId = `004${yy}00${round}${seq % 10}${(seq % 7) + 1}`;
  return {
    id: `nba:${sourceId}`,
    sourceId,
    date: `${Number(season.slice(0, 4)) + 1}-05-${String(((seq - 1) % 28) + 1).padStart(2, '0')}`,
    away: loser,
    home: winner,
    awayScore: 98,
    homeScore: 104,
    neutralSite: false,
    overtimePeriods: 0,
    venue: null,
    quarters: [1, 2, 3, 4].map((period) => ({
      period,
      away: 24 + (period === 1 ? 2 : 0),
      home: 26,
    })),
    leaders: [
      { teamId: loser.id, points: null, rebounds: null, assists: null },
      { teamId: winner.id, points: null, rebounds: null, assists: null },
    ],
    hasPlayByPlay: true,
  };
}

function series(
  season: string,
  round: number,
  a: ReturnType<typeof team>,
  b: ReturnType<typeof team>,
  conference: 'East' | 'West' | null,
  feeders: [string, string] | null,
  winsToAdvance = 4,
): LeaguePlayoffSeries {
  const [first, second] = [a, b].sort((x, y) =>
    x.abbreviation.localeCompare(y.abbreviation),
  );
  const aFirst = first!.id === a.id;
  const games = Array.from({ length: winsToAdvance }, (_, i) => ({
    game: game(season, round, a, b),
    number: i + 1,
    winner: a,
    after: (aFirst ? [i + 1, 0] : [0, i + 1]) as [number, number],
  }));
  const baseId = `r${round}-${first!.abbreviation}-${second!.abbreviation}`;
  return {
    id: `${season}-${baseId}`,
    legacyId: season === '2023-24' ? baseId : null,
    season,
    round,
    winsToAdvance,
    maxGames: winsToAdvance * 2 - 1,
    conference,
    teams: [first!, second!],
    wins: aFirst ? [winsToAdvance, 0] : [0, winsToAdvance],
    games,
    status: 'decided',
    winner: a,
    feeders,
    sourceIdRoundAgrees: true,
    totalPoints: aFirst
      ? [104 * winsToAdvance, 98 * winsToAdvance]
      : [98 * winsToAdvance, 104 * winsToAdvance],
    overtimeGames: 0,
    homeWins: winsToAdvance,
    seeds: null,
  };
}

function bracket(season = '2023-24'): LeagueBracketResponse {
  seq = 0;
  const r1Wins = Number(season.slice(0, 4)) < 2002 ? 3 : 4;
  const all: LeaguePlayoffSeries[] = [];
  const sides = (['E', 'W'] as const).map((c) => {
    const conf = c === 'E' ? 'East' : 'West';
    const t = (i: number) => team(c, i);
    const r1 = [0, 1, 2, 3].map((i) =>
      series(season, 1, t(i), t(7 - i), conf, null, r1Wins),
    );
    const r2 = [0, 1].map((i) =>
      series(
        season,
        2,
        t(i),
        t(3 - i),
        conf,
        [r1[i]!.id, r1[3 - i]!.id].sort() as [string, string],
      ),
    );
    const r3 = series(season, 3, t(0), t(1), conf, [r2[0]!.id, r2[1]!.id]);
    all.push(...r1, ...r2, r3);
    return r3;
  });
  all.push(
    series(season, 4, team('E', 0), team('W', 0), null, [sides[0]!.id, sides[1]!.id]),
  );
  return {
    season,
    scope: 'playoffs',
    format: {
      playoffCut: Number(season.slice(0, 4)) >= 2020 ? 6 : 8,
      playInCut: Number(season.slice(0, 4)) >= 2020 ? 10 : null,
      firstRoundWins: r1Wins,
      laterRoundWins: 4,
      label:
        r1Wins === 3
          ? 'Best-of-5 first round, best-of-7 thereafter'
          : 'Best-of-7 all rounds',
    },
    series: all,
    playIn: [],
    playInNote: null,
    complete: true,
    champion: team('E', 0),
    championCheck: { agrees: true, detail: 'Reconciled with franchise honours.' },
    recordedGames: all.reduce((n, s) => n + s.games.length, 0),
    issues: [],
    seedsPublished: false,
    seedsNote: 'Seeds withheld in test fixture.',
    periodScoresAvailable: true,
    provenance: PROVENANCE,
  };
}

function mockSeasons() {
  return HttpResponse.json({
    seasons: ['1997-98', '2023-24', '2025-26', '2026-27'].map((s) => ({
      season: s,
      status: 'complete',
      notes: [],
      teams: 30,
      regularSeasonGames: 1230,
      playoffGames: s === '2026-27' ? 0 : 82,
      incompleteBoxScores: 0,
      quarantinedGames: 0,
      firstDate: `${s.slice(0, 4)}-10-20`,
      lastDate: `${Number(s.slice(0, 4)) + 1}-06-18`,
      retrievedAt: '2026-12-22T00:00:00Z',
      capabilities: {
        teamResults: true,
        playerStats: true,
        teamRatings: true,
        playerPossessions: true,
        publishedStandings: true,
      },
    })),
    provenance: PROVENANCE,
  });
}

describe('playoff bracket layout', () => {
  it('produces a contract-valid fixture and a feeder-ordered seven-column tree', () => {
    const data = LeagueBracketResponseSchema.parse(bracket('2023-24'));
    const columns = bracketColumns(data.series);
    expect(columns.map((c) => c.key)).toEqual([
      'west-1',
      'west-2',
      'west-3',
      'finals',
      'east-3',
      'east-2',
      'east-1',
    ]);
    expect(columns.map((c) => c.pairs.flat().length)).toEqual([4, 2, 1, 1, 1, 2, 4]);
    const east1 = columns.find((c) => c.key === 'east-1')!.pairs;
    const east2 = columns.find((c) => c.key === 'east-2')!.pairs.flat();
    east2.forEach((s, i) =>
      expect(east1[i]!.map((x) => x.id).sort()).toEqual([...s.feeders!].sort()),
    );
    expect(playoffRecord(data.series, team('E', 0).id)).toEqual({
      wins: 16,
      losses: 0,
    });
    const someGame = data.series[3]!.games[2]!.game.id;
    expect(seriesForGame(data.series, someGame)?.id).toBe(data.series[3]!.id);
  });
});

describe('playoff bracket page', () => {
  it('shows the champion, supports season switching, and opens a series story', async () => {
    server.use(
      http.get(SEASONS_API, mockSeasons),
      http.get(API, ({ request }) => {
        const s = new URL(request.url).searchParams.get('season') ?? '2025-26';
        return HttpResponse.json(bracket(s));
      }),
    );
    renderApp('/games/bracket?season=2023-24');
    expect(
      await screen.findByText('2024 NBA champion · from archived games'),
    ).toBeInTheDocument();
    expect(screen.getByText('Playoff record').nextElementSibling).toHaveTextContent(
      '16–0',
    );
    const finals = screen.getByRole('group', { name: 'NBA Finals' });
    const card = within(finals).getByRole('button', { name: /East Team A won in 4/ });
    fireEvent.click(card);
    await waitFor(() => expect(card).toHaveAttribute('aria-pressed', 'true'));
    expect(
      await screen.findByRole('heading', { name: 'EAX vs WAX · NBA Finals' }),
    ).toBeInTheDocument();
    const games = screen.getAllByRole('link', { name: /^Game \d/ });
    expect(games).toHaveLength(4);
    expect(games[0]!.getAttribute('href')).toMatch(/^\/games\/nba:00423/);
    fireEvent.click(screen.getByRole('button', { name: 'Close series' }));
    await waitFor(() => expect(card).toHaveAttribute('aria-pressed', 'false'));

    // Switch season to pre-2003 best-of-5 era (1997-98).
    fireEvent.change(screen.getByLabelText('Playoff season'), {
      target: { value: '1997-98' },
    });
    expect(
      await screen.findByText('1998 NBA champion · from archived games'),
    ).toBeInTheDocument();
    expect(screen.getByText('Playoff record').nextElementSibling).toHaveTextContent(
      '15–0',
    );
  });

  it('resolves a linked game and legacy 2024 series ID cleanly', async () => {
    const data = bracket('2023-24');
    const target = data.series[0]!;
    server.use(
      http.get(SEASONS_API, mockSeasons),
      http.get(API, () => HttpResponse.json(data)),
    );
    renderApp(`/games/bracket?game=${target.games[1]!.game.id}`);
    expect(
      await screen.findByRole('heading', {
        name: `${target.teams[0].abbreviation} vs ${target.teams[1].abbreviation} · First round`,
      }),
    ).toBeInTheDocument();
  });

  it('lists series by round when incomplete and rejects invalid params', async () => {
    const data = bracket('2023-24');
    const partial = {
      ...data,
      series: data.series.filter((s) => s.round !== 4),
      complete: false,
      champion: null,
      issues: [
        'The archived playoff games do not form a complete four-round bracket (series per round: 8/4/2/0).',
      ],
    };
    server.use(
      http.get(SEASONS_API, mockSeasons),
      http.get(API, () => HttpResponse.json(partial)),
    );
    renderApp('/games/bracket?season=2023-24');
    expect(await screen.findByText('Partial bracket')).toBeInTheDocument();
    expect(screen.getByText(/series per round: 8\/4\/2\/0/)).toBeInTheDocument();
    expect(screen.queryByText(/2024 NBA champion/)).toBeNull();
  });

  it('lists play-in games by conference and links each one to its game page', async () => {
    server.use(
      http.get(SEASONS_API, mockSeasons),
      http.get(API, () =>
        HttpResponse.json({
          ...bracket('2022-23'),
          playIn: [
            {
              id: 'nba:0052200101',
              date: '2023-04-11',
              conference: 'East',
              status: 'final',
              label: '7 vs 8',
              home: team('E', 0),
              away: team('E', 1),
              homeScore: 105,
              awayScore: 116,
            },
          ],
        }),
      ),
    );
    renderApp('/games/bracket?season=2022-23');
    const section = await screen.findByRole('region', { name: 'Play-in games' });
    const link = within(section).getByRole('link');
    expect(link).toHaveAttribute('href', '/games/nba:0052200101');
    expect(link).toHaveTextContent('7 vs 8');
    expect(within(section).getByText('EBX 116')).toHaveClass('is-won');
  });

  it('rejects unsupported view parameters', async () => {
    renderApp('/games/bracket?series=round-one');
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid bracket view');
  });
});

describe('series context on game pages', () => {
  it('names the round, game number and series score across any playoff season', async () => {
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const { render } = await import('@testing-library/react');
    const { MemoryRouter } = await import('react-router');
    const { SeriesContext } = await import('./SeriesContext');
    const data = bracket('2023-24');
    const finals = data.series.find((s) => s.round === 4)!;
    server.use(http.get(API, () => HttpResponse.json(data)));
    const view = (gameId: string) =>
      render(
        <MemoryRouter>
          <QueryClientProvider client={new QueryClient()}>
            <SeriesContext gameId={gameId} />
          </QueryClientProvider>
        </MemoryRouter>,
      );
    const second = view(finals.games[1]!.game.id);
    const region = await screen.findByRole('region', {
      name: 'This game in its series',
    });
    expect(region).toHaveTextContent('NBA Finals · Game 2');
    expect(region).toHaveTextContent('EAX leads 2–0');
    expect(within(region).getAllByRole('link', { name: /^Game \d/ })).toHaveLength(4);
    expect(within(region).getByRole('link', { name: /^Game 2/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(
      within(region).getByRole('link', { name: 'Open the series film room' }),
    ).toHaveAttribute('href', `/games/series/${finals.id}?game=2`);
    second.unmount();
    view(finals.games[3]!.game.id);
    expect(await screen.findByText('EAX wins the series 4–0')).toBeInTheDocument();
  });
});

describe('seeded bracket layout', () => {
  it('orders each column like the official bracket when seeds are published', () => {
    const data = bracket('2023-24');
    const seedOf = (abbr: string) => abbr.charCodeAt(1) - 64;
    const seeded = data.series.map((s) => ({
      ...s,
      seeds: [seedOf(s.teams[0].abbreviation), seedOf(s.teams[1].abbreviation)] as [
        number,
        number,
      ],
    }));
    const east = bracketColumns(seeded).find((c) => c.key === 'east-1')!;
    expect(east.pairs.flat().map((s) => [...s.seeds!].sort((a, b) => a - b))).toEqual([
      [1, 8],
      [4, 5],
      [2, 7],
      [3, 6],
    ]);
  });
});
