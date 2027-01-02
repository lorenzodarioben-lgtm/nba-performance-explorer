import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CurrentGameResponseSchema,
  CurrentOverviewResponseSchema,
  type CurrentGameResponse,
  type CurrentOverviewResponse,
} from '@nba-performance-explorer/contracts';
import { currentPlayerImage, playerFace } from '../players/current-image';
import { changeText, plainReason, surname, untilTip } from './current-format';
import { setCurrentState } from './current-updates';
import { GameNow, PregameRecord } from './GameNow';
import { NextUp } from './NextUp';

const LAL = { id: 'nba:1610612747', abbreviation: 'LAL', name: 'Los Angeles Lakers' };
const BOS = { id: 'nba:1610612738', abbreviation: 'BOS', name: 'Boston Celtics' };
const luka = { playerId: '1629029', name: 'Luka Dončić', jersey: '77', position: 'G' };
const seen = '2026-12-25T18:45:00.000Z';
const side = (
  team: typeof LAL,
  home: boolean,
): CurrentGameResponse['teams'][number] => ({
  team,
  home,
  report: 'pending',
  reportPublishedAt: null,
  listed: [],
  starters: { state: 'pending', observedAt: null, players: [] },
  lastStarted: null,
  inactive: [],
  unmatched: 0,
});
const change = (to: 'Out' | 'Questionable', from: string | null) => ({
  id: `c-${to}`,
  kind: 'availability' as const,
  gameId: 'nba:0022600012',
  team: LAL,
  player: luka,
  from,
  to,
  reason: 'Injury/Illness - Left Ankle; Soreness',
  publishedAt: seen,
  observedAt: seen,
  late: false,
  afterTip: false,
  source: 'injury-report' as const,
  revision: 'r1',
});
const game = (status: 'out' | 'questionable' | null): CurrentGameResponse => {
  const lakers = side(LAL, true);
  const changes = [
    ...(status === 'out' ? [change('Out', 'Questionable')] : []),
    ...(status ? [change('Questionable', null)] : []),
  ];
  const feed = { state: 'current' as const, checkedAt: seen, publishedAt: seen };
  return CurrentGameResponseSchema.parse({
    recorded: true,
    replay: null,
    gameId: 'nba:0022600012',
    date: '2026-12-25',
    startTimeUtc: '2026-12-25T22:00:00.000Z',
    closed: false,
    teams: [
      side(BOS, false),
      status
        ? {
            ...lakers,
            report: 'submitted',
            reportPublishedAt: seen,
            listed: [
              {
                player: luka,
                status,
                reason: 'Injury/Illness - Left Ankle; Soreness',
                assignment: false,
                previous: status === 'out' ? 'questionable' : null,
                sincePublishedAt: seen,
                observedAt: seen,
              },
            ],
          }
        : lakers,
    ],
    changes,
    headline: changes[0]?.id ?? null,
    feeds: { report: feed, starters: feed },
    servedAt: seen,
  });
};
type Answer = CurrentGameResponse | CurrentOverviewResponse;
function show(ui: React.ReactNode, first: Answer) {
  let answer = first;
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(answer)))),
  );
  setCurrentState({ on: true });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
  return async (next: Answer) => {
    answer = next;
    await act(() => client.invalidateQueries({ queryKey: ['current'] }));
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  act(() => setCurrentState({ on: false, photos: {} }));
});

const overview = (count: number, state: 'current' | 'stale' = 'current') => {
  const feed = { state, checkedAt: seen, publishedAt: seen };
  return CurrentOverviewResponseSchema.parse({
    recorded: true,
    replay: null,
    date: '2026-12-25',
    games: [
      {
        gameId: 'nba:0022600012',
        date: '2026-12-25',
        startTimeUtc: '2099-12-25T22:00:00.000Z',
        home: LAL,
        away: BOS,
        sides: [],
      },
    ],
    changes: Array.from({ length: count }, (_, i) => ({
      ...change('Out', null),
      id: `c${i}`,
      player: { ...luka, playerId: String(1000 + i), name: `Player ${i}` },
    })),
    moves: [],
    feeds: { report: feed, moves: feed },
    servedAt: seen,
  });
};

describe('the next slate on the home page', () => {
  it('keeps the forecast link in the same cell as the games, never over them', async () => {
    show(<NextUp />, overview(0));
    const link = await screen.findByRole('link', { name: /Game forecasts/ });
    const games = document.querySelector('.nextup__games')!;
    expect(link.previousElementSibling).toBe(games);
    // The column shares two grid rows; a third child would be drawn on top of the second.
    for (const column of document.querySelectorAll('.nextup__col'))
      expect(column.children).toHaveLength(2);
  });

  it('opens every update from its label and hands focus back on Escape', async () => {
    show(<NextUp />, overview(7));
    const label = await screen.findByRole('button', { name: 'Latest updates' });
    const list = document.getElementById(label.getAttribute('aria-controls')!)!;
    expect(label).toHaveAttribute('aria-expanded', 'false');
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    fireEvent.click(label);
    expect(label).toHaveAttribute('aria-expanded', 'true');
    expect(within(list).getAllByRole('listitem')).toHaveLength(7);
    const link = within(list).getAllByRole('link')[6]!;
    link.focus();
    fireEvent.keyDown(link, { key: 'Escape' });
    expect(label).toHaveFocus();
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
  });

  it('tells a quiet day from a source that stopped answering', async () => {
    const update = show(<NextUp />, overview(0));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'No injury or roster changes to report.',
    );
    expect(screen.queryByRole('button', { name: 'Latest updates' })).toBeNull();
    await update(overview(0, 'stale'));
    await vi.waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Injury news:'),
    );
  });
});

describe('the matchup sheet', () => {
  it('goes from pending to out in place, keeping the open list open', async () => {
    const update = show(<GameNow gameId="nba:0022600012" />, game(null));
    expect(await screen.findAllByText(/not handed in its report/)).toHaveLength(2);
    await update(game('questionable'));
    const strip = await screen.findByRole('region', { name: 'What changed' });
    fireEvent.click(within(strip).getByRole('button', { name: /updates/ }));
    await update(game('out'));
    const lead = strip.querySelector('[aria-live="polite"]')!;
    await vi.waitFor(() => expect(lead).toHaveTextContent('Luka Dončić is out'));
    expect(lead).toHaveTextContent('was questionable');
    expect(within(strip).getByRole('button', { name: 'Hide' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const lakers = screen.getByRole('article', { name: 'Los Angeles Lakers' });
    expect(within(lakers).getByText('Out')).toBeVisible();
    expect(within(lakers).getByText('Left Ankle, Soreness')).toBeVisible();
  });

  it('keeps the pregame record folded once the game has begun', async () => {
    show(<PregameRecord gameId="nba:0022600012" />, { ...game('out'), closed: true });
    const summary = await screen.findByText('Before tip-off');
    expect(summary.closest('details')).not.toHaveAttribute('open');
  });

  it('asks for nothing on a server that keeps no current information', () => {
    show(<GameNow gameId="nba:0022600012" />, game(null));
    vi.mocked(fetch).mockClear();
    act(() => setCurrentState({ on: false }));
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('words and pictures', () => {
  it('writes changes, names and waits plainly', () => {
    expect(changeText(change('Out', 'Questionable'))).toEqual({
      main: 'Luka Dončić is out',
      was: 'was questionable',
    });
    expect(plainReason('Injury/Illness - Left Ankle; Soreness')).toBe(
      'Left Ankle, Soreness',
    );
    expect(surname('Jaren Jackson Jr.')).toBe('Jackson Jr.');
    expect(surname('Nenê')).toBe('Nenê');
    const tip = '2026-12-25T22:00:00Z';
    expect(untilTip(tip, Date.parse(tip) - 90 * 60_000)).toBe('in 1 h 30 min');
    expect(untilTip(tip, Date.parse(tip) + 1)).toBeNull();
  });

  it('fills gaps with league portraits and leaves game photography alone', () => {
    const photos = {
      '1629029': { v: 'a', modified: '2026-12-01' },
      '99': { v: 'b', modified: null },
    };
    expect(playerFace('99', photos)?.src).toContain('/photos/99?v=b');
    expect(playerFace('98', photos)).toBeNull();
    expect(currentPlayerImage('1629029', photos)?.kind).toBe('action');
  });
});
