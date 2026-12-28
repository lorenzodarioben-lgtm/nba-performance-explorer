import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import {
  LeaguePendingResponseSchema,
  type LeaguePendingResponse,
} from '@nba-performance-explorer/contracts';
import { server } from '../../test/server';
import { GamePending, PlayerPending } from './PendingFigures';

const game = { id: 'nba:0022600432', date: '2026-12-23', label: 'MIN at MIL' };
const answer = (players: LeaguePendingResponse['players']) =>
  LeaguePendingResponseSchema.parse({
    season: '2026-27',
    throughDate: '2026-12-23',
    summary: null,
    players,
  });

it('names what is held for a player and game, and clears itself once settled', async () => {
  let pending = answer([
    {
      playerId: '1631260',
      name: 'AJ Green',
      fields: ['minutes', 'plus-minus'],
      tableBehind: false,
      note: 'Held back until its feeds agree: minutes and plus-minus.',
      games: [game],
    },
  ]);
  server.use(
    http.get('http://localhost/api/league/pending', () => HttpResponse.json(pending)),
  );
  const client = new QueryClient();
  const { container } = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PlayerPending playerId="1631260" season="2026-27" source="box-scores" />
        <PlayerPending playerId="1631260" season="2025-26" source="box-scores" />
        <PlayerPending playerId="2544" season="2026-27" source="box-scores" />
        <GamePending gameId="nba:0022600432" />
        <GamePending gameId="nba:0022600433" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(
    await screen.findAllByText('Minutes and plus-minus pending verification.'),
  ).toHaveLength(2);
  expect(screen.getByRole('link', { name: 'MIN at MIL, Dec 23' })).toHaveAttribute(
    'href',
    '/games/nba:0022600432',
  );
  pending = answer([]);
  await act(() => client.invalidateQueries());
  await vi.waitFor(() => expect(container).toBeEmptyDOMElement());
});
