import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { type ShotBoxResponse } from '@nba-performance-explorer/contracts';
import { renderApp } from '../../test/renderApp';
import { server } from '../../test/server';
import { directory as shots, source } from './shot-fixtures';
import { homeTeam, awayTeam, leagueFixture } from '../wiki-archive/archive-fixtures';
// Compile the subject before assertion timers; the app still renders its actual lazy route.
import './ShotBoxPage';
const counts = {
  attempts: 4,
  makes: 2,
  twoAttempts: 2,
  twoMakes: 1,
  threeAttempts: 2,
  threeMakes: 1,
  fgPercentage: 0.5,
  threePercentage: 0.5,
  efgPercentage: 0.625,
  fieldGoalPoints: 5,
  freeThrows: 3,
  freeThrowAttempts: 4,
  totalPoints: 8,
  minutes: 31.4,
  rebounds: 6,
  assists: null,
};
const game = 'nba:0041700402';
const data: ShotBoxResponse = {
  gameId: game,
  date: '2018-06-03',
  home: homeTeam,
  away: awayTeam,
  minAttempts: 1,
  observedAttempts: 8,
  season: '2017-18',
  scope: 'playoffs',
  reconciled: true,
  difference: null,
  players: [
    { ...counts, playerId: '2544', name: 'Fixture Shooter A', team: homeTeam },
    { ...counts, playerId: '201939', name: 'Fixture Shooter B', team: awayTeam },
  ],
  teams: [
    { ...counts, team: awayTeam },
    { ...counts, team: homeTeam },
  ],
  source,
  provenance: leagueFixture.provenance,
};
function directory(seen: string[] = []) {
  server.use(
    http.get('http://localhost/api/shots/directory', ({ request }) => {
      const q = new URL(request.url).searchParams;
      seen.push(q.toString());
      const listed = q.get('scope') === 'playoffs' || q.has('team');
      return HttpResponse.json({
        ...shots,
        season: q.get('season'),
        scope: q.get('scope'),
        gamesListed: listed,
        games: listed
          ? [
              {
                id: game,
                date: data.date,
                home: homeTeam.abbreviation,
                away: awayTeam.abbreviation,
                attempts: 8,
              },
            ]
          : [],
      });
    }),
  );
}
describe('observed game shooting view', () => {
  it('shows shooting, free throws and points for each player, with links to the chart and the game', async () => {
    directory();
    server.use(
      http.get('http://localhost/api/shots/box', () => HttpResponse.json(data)),
    );
    renderApp(`/games/shooting?game=${game}`);
    const table = await screen.findByRole('group', {
      name: 'Observed player shooting',
    });
    expect(screen.getAllByText('2/4')).toHaveLength(4);
    const row = within(table).getByRole('row', { name: /^Fixture Shooter A/ });
    expect(
      within(row)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual([
      homeTeam.abbreviation,
      '2/4',
      '1/2',
      '1/2',
      '50.0%',
      '50.0%',
      '62.5%',
      '5',
      '3/4',
      '8',
      '31',
      '6',
      '—',
    ]);
    expect(
      screen.getByText(/attempts, makes and threes equal the box score/),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Shot chart' })).toHaveAttribute(
      'href',
      `/lab/shots?season=2017-18&scope=playoffs&game=${encodeURIComponent(game)}`,
    );
    expect(screen.getByRole('link', { name: 'Game page' })).toHaveAttribute(
      'href',
      `/games/${game}`,
    );
    // The picker lands on the season and competition of the game being read.
    expect(screen.getByLabelText('Shooting season')).toHaveValue('2017-18');
    expect(screen.getByLabelText('Shooting competition')).toHaveValue('playoffs');
    fireEvent.click(screen.getByRole('button', { name: 'Save to My NBA' }));
    expect(
      await screen.findByText('Saved in My NBA on this device.'),
    ).toBeInTheDocument();
  });
  it('says how a game’s shots differ from its box score', async () => {
    directory();
    server.use(
      http.get('http://localhost/api/shots/box', () =>
        HttpResponse.json({
          ...data,
          reconciled: false,
          difference: 'The box score has 7 attempts.',
        }),
      ),
    );
    renderApp(`/games/shooting?game=${game}`);
    expect(await screen.findByText(/The box score has 7 attempts/)).toBeInTheDocument();
  });
  it('finds a game by season, competition and team', async () => {
    const asked: string[] = [];
    directory(asked);
    const requests: string[] = [];
    server.use(
      http.get('http://localhost/api/shots/box', ({ request }) => {
        requests.push(request.url);
        return HttpResponse.json(data);
      }),
    );
    renderApp('/games/shooting');
    expect(
      await screen.findByText('Choose a game to see its shooting.'),
    ).toBeInTheDocument();
    expect(requests).toEqual([]);
    await waitFor(() =>
      expect(screen.getByLabelText('Shooting season')).toHaveValue('2018-19'),
    );
    const games = screen.getByLabelText('Recorded shooting game');
    await waitFor(() => expect(games).toHaveTextContent('Choose a team first'));
    expect(games).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Shooting team'), {
      target: { value: homeTeam.id },
    });
    await waitFor(() => expect(games).toBeEnabled());
    expect(asked.at(-1)).toContain('season=2018-19&scope=regular-season&team=');
    fireEvent.change(games, { target: { value: game } });
    await screen.findByRole('group', { name: 'Observed team shooting' });
    fireEvent.change(screen.getByLabelText('Shooting box minimum attempts'), {
      target: { value: '1001' },
    });
    expect(screen.getByRole('alert')).toHaveTextContent('minimum from 1 to 1000');
    fireEvent.change(screen.getByLabelText('Shooting box minimum attempts'), {
      target: { value: '5' },
    });
    await waitFor(() => expect(requests.at(-1)).toContain('minAttempts=5'));
  });
  it('rejects repeated direct URLs before fetch and shows source-disabled feedback', async () => {
    directory();
    const read = vi.fn(() => new HttpResponse(null, { status: 503 }));
    server.use(http.get('http://localhost/api/shots/box', read));
    const view = renderApp(`/games/shooting?game=${game}&game=${game}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('does not name a game');
    expect(read).not.toHaveBeenCalled();
    view.unmount();
    renderApp(`/games/shooting?game=${game}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
  });
});
