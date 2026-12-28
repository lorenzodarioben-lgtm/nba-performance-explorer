import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { renderApp } from '../../test/renderApp';
import { server } from '../../test/server';
// Compile the subject before assertion timers; the app still renders its actual lazy route.
import './TeamsPage';

const team = {
  id: 'nba:1610612744',
  sourceId: '1610612744',
  abbreviation: 'GSW',
  name: 'Golden State Warriors',
};
const provenance = {
  source: 'nba-api-static',
  servedAt: '2026-10-13T16:00:00.000Z',
  retrievedAt: null,
  asOf: null,
  isLive: false,
  scope: 'directory',
  coverage: 'Current identity facts only.',
  warnings: ['MIT-licensed directory, Swar Patel.'],
};

describe('team pages', () => {
  it('filters via shareable URL and links namespaced current identities', async () => {
    let search = '';
    server.use(
      http.get('http://localhost/api/teams', ({ request }) => {
        search = new URL(request.url).searchParams.get('search') ?? '';
        return HttpResponse.json({ teams: [team], provenance });
      }),
    );
    renderApp('/teams');
    expect(await screen.findByRole('link', { name: team.name })).toHaveAttribute(
      'href',
      '/teams/nba:1610612744',
    );
    fireEvent.change(screen.getByLabelText('Team name or abbreviation'), {
      target: { value: 'GSW' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Find teams' }));
    await waitFor(() => expect(search).toBe('GSW'));
  });
  it('sums up the season the visitor chose, not another one', async () => {
    const asked: (string | null)[] = [];
    server.use(
      http.get('http://localhost/api/teams/:teamId', () =>
        HttpResponse.json({
          team,
          provenance,
          availability: {
            roster: false,
            schedule: false,
            statistics: false,
            reason: 'No rights-cleared season source.',
          },
        }),
      ),
      http.get('http://localhost/api/league/team-season', ({ request }) => {
        asked.push(new URL(request.url).searchParams.get('season'));
        return HttpResponse.json(
          { error: { code: 'X', message: 'x' } },
          { status: 503 },
        );
      }),
    );
    renderApp('/teams/nba:1610612744?season=1997-98');
    await waitFor(() => expect(asked).toContain('1997-98'));
    expect(asked.every((s) => s === '1997-98')).toBe(true);
  });
  it('discloses missing rosters/schedules instead of rendering fake records', async () => {
    server.use(
      http.get('http://localhost/api/teams/:teamId', () =>
        HttpResponse.json({
          team,
          provenance,
          availability: {
            roster: false,
            schedule: false,
            statistics: false,
            reason: 'No rights-cleared season source.',
          },
        }),
      ),
    );
    renderApp('/teams/nba:1610612744');
    await screen.findByRole('heading', { name: team.name, level: 1 });
    expect(screen.getByText('Season intelligence')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save to My NBA' })).toBeInTheDocument();
  });
  it('handles empty matches and source failures', async () => {
    server.use(
      http.get('http://localhost/api/teams', () =>
        HttpResponse.json({ teams: [], provenance }),
      ),
    );
    const view = renderApp('/teams?search=unknown');
    expect(
      await screen.findByText('No current teams match this search.'),
    ).toBeInTheDocument();
    view.unmount();
    server.use(
      http.get(
        'http://localhost/api/teams',
        () => new HttpResponse(null, { status: 503 }),
      ),
    );
    renderApp('/teams');
    expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
  });
});

describe('team wall records', () => {
  const directory = { teams: [team], provenance };
  const rankings = {
    season: '2026-27',
    basis: 'published',
    conferences: [
      {
        conference: 'West',
        rows: [
          {
            team: { id: team.id, name: team.name, abbreviation: team.abbreviation },
            rank: 3,
            wins: 18,
            losses: 9,
            winPercentage: 18 / 27,
            gamesBehind: 2,
            division: null,
            home: null,
            road: null,
            lastTen: null,
            streak: null,
            clinch: null,
          },
        ],
      },
    ],
    resultsAgreement: null,
    provenance: {
      source: 'nba-stats',
      mode: 'live',
      servedAt: provenance.servedAt,
      retrievedAt: provenance.servedAt,
      sourceUpdatedAt: null,
      coverage: 'Current standings',
      warnings: [],
    },
  };
  it('adds each 2026-27 record to its plate and its accessible name', async () => {
    server.use(
      http.get('http://localhost/api/teams', () => HttpResponse.json(directory)),
      http.get('http://localhost/api/league/standings/current', () =>
        HttpResponse.json(rankings),
      ),
    );
    renderApp('/teams');
    const plate = await screen.findByRole('link', {
      name: 'Golden State Warriors team hub, 2026-27 record 18–9',
    });
    expect(plate).toHaveTextContent('18–9');
  });

  it('keeps plain plates when the current standings are unavailable', async () => {
    server.use(
      http.get('http://localhost/api/teams', () => HttpResponse.json(directory)),
      http.get(
        'http://localhost/api/league/standings/current',
        () => new HttpResponse(null, { status: 503 }),
      ),
    );
    renderApp('/teams');
    expect(
      await screen.findByRole('link', { name: 'Golden State Warriors team hub' }),
    ).toBeInTheDocument();
  });
});
