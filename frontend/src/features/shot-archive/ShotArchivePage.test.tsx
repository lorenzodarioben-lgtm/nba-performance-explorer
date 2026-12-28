import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { ShotZoneSchema, type ShotResponse } from '@nba-performance-explorer/contracts';
import { renderApp } from '../../test/renderApp';
import { server } from '../../test/server';
import { homeTeam } from '../wiki-archive/archive-fixtures';
import { data, directory } from './shot-fixtures';
import { shotSvgExport } from './shot-export';
import { feetFromSvg, regionFromCorners } from './shot-region';
// Compile the subject before assertion timers; the app still renders its actual lazy route.
import './ShotArchivePage';
/** The directory answers for whichever season is asked about. */
function routes(read: Parameters<typeof http.get>[1] = () => HttpResponse.json(data)) {
  server.use(
    http.get('http://localhost/api/shots/directory', ({ request }) => {
      const q = new URL(request.url).searchParams;
      return HttpResponse.json({
        ...directory,
        season: q.get('season'),
        scope: q.get('scope'),
      });
    }),
    http.get('http://localhost/api/shots', read),
  );
}
describe('recorded shot studio', () => {
  it('exports a labelled SVG without letting names become markup', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '-270 -900 540 990');
    svg.setAttribute('aria-hidden', 'true');
    const exported = shotSvgExport(
      svg,
      data,
      data.groups[0]!,
      '<script>Fixture</script>',
      'type 3PT',
    );
    expect(exported).toContain('&lt;script&gt;Fixture&lt;/script&gt;');
    expect(exported).toContain('shots, 2017–18 playoffs');
    expect(exported).toContain('Filters: type 3PT.');
    expect(exported).toContain('CC0: Public Domain');
    expect(exported).not.toContain('aria-hidden');
    expect(exported).toContain('viewBox="-270 -900 540 990"');
    const reopened = new DOMParser().parseFromString(exported, 'image/svg+xml');
    expect(reopened.querySelector('parsererror')).toBeNull();
    expect(reopened.documentElement.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
  });
  it('exports the whole selection from the server and shows why when it is refused', async () => {
    const asked: string[] = [];
    let refuse = false;
    routes();
    server.use(
      http.get('http://localhost/api/shots/export', ({ request }) => {
        asked.push(new URL(request.url).search);
        return refuse
          ? HttpResponse.json(
              {
                error: {
                  code: 'X',
                  message: 'Too many shots for one file.',
                  status: 400,
                },
              },
              { status: 400 },
            )
          : new HttpResponse('"Season"\r\n', {
              headers: { 'Content-Type': 'text/csv' },
            });
      }),
    );
    const names: string[] = [];
    Object.assign(URL, { createObjectURL: () => 'blob:csv', revokeObjectURL: vi.fn() });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        names.push(this.download);
      });
    renderApp('/lab/shots?players=2544&type=3PT&page=2&view=zones');
    const button = await screen.findByRole('button', { name: 'Export 2 shots (CSV)' });
    fireEvent.click(button);
    await waitFor(() =>
      expect(names).toEqual(['shots-all-players-2017-18-playoffs-type-3pt.csv']),
    );
    expect(asked).toEqual(['?players=2544&type=3PT']);
    refuse = true;
    fireEvent.click(
      await screen.findByRole('button', { name: 'Export 2 shots (CSV)' }),
    );
    expect(await screen.findByText('Too many shots for one file.')).toBeInTheDocument();
    click.mockRestore();
  });
  it('exports each panel from its own court, not by position on the page', async () => {
    const marks = data.groups[0]!.marks!;
    const twoPanels: ShotResponse = {
      ...data,
      groups: [
        {
          ...data.groups[0]!,
          playerId: '2544',
          label: 'Fixture Main',
          marks: { ...marks, shots: [marks.shots[0]!] },
        },
        {
          ...data.groups[0]!,
          playerId: '201939',
          label: 'Fixture Peer',
          marks: { ...marks, shots: [marks.shots[1]!] },
        },
      ],
    };
    routes(() => HttpResponse.json(twoPanels));
    const blobs: Blob[] = [];
    const create = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return 'blob:shot-export';
    });
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    renderApp('/lab/shots?players=2544,201939&minAttempts=1');
    fireEvent.click(
      await screen.findByRole('button', { name: 'Export Fixture Peer plot SVG' }),
    );
    expect(create).toHaveBeenCalledTimes(1);
    const exported = await blobs[0]!.text();
    expect(exported).toContain('Fixture Peer: shots, 2017–18 playoffs');
    expect(exported).toContain('data-shot="nba:0041700131:150"');
    expect(exported).not.toContain('data-shot="nba:0041700131:149"');
    const reopened = new DOMParser().parseFromString(exported, 'image/svg+xml');
    expect(reopened.querySelector('parsererror')).toBeNull();
    click.mockRestore();
  });
  it('renders observed make/miss marks with exact table parity and source/coverage evidence', async () => {
    routes();
    const view = renderApp('/lab/shots?minAttempts=1');
    const table = await screen.findByRole('group', {
      name: 'Shot event exact values',
    });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    // One readable mark per shot on the court (the distance profile has its own bin titles).
    expect(view.container.querySelectorAll('svg.shotcourt title')).toHaveLength(2);
    // Marks carry their outcome and the raw recorded coordinates as semantic hooks (the colour
    // is a design decision; the data is what is asserted).
    expect(
      view.container.querySelector(
        '[data-result="made"][data-raw-x="-168"][data-raw-y="206"]',
      ),
    ).toBeInTheDocument();
    expect(
      view.container.querySelector(
        '[data-result="missed"][data-raw-x="0"][data-raw-y="-6"]',
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Shot dataset attribution')).toHaveTextContent(
      'CC0: Public Domain',
    );
    expect(screen.getByTestId('shot-selection')).toHaveTextContent('2017–18 playoffs');
    // NBA.com's league baseline sits beside each zone, labelled as unfiltered.
    const zones = screen.getByRole('group', {
      name: 'All players shot zones',
    });
    const atb = within(zones).getByRole('row', { name: /^Above the Break 3/ });
    expect(atb).toHaveTextContent('25.0%');
    expect(atb).toHaveTextContent('34.0%');
    expect(atb).toHaveTextContent('+16.0 pts');
    // A zone the filtered group never shot from has no gap, not a zero.
    expect(
      within(zones).getByRole('row', { name: /^Restricted Area/ }),
    ).toHaveTextContent('Unavailable');
    expect(zones).toHaveTextContent('ignore the filters');
    expect(screen.getByTestId('league-zone-baseline')).toHaveTextContent(
      '1,000 attempts in 82 games',
    );
  });
  it('uses full-filter density values and leaves filter controls editable after invalid input', async () => {
    routes();
    const view = renderApp('/lab/shots?minAttempts=1&view=density');
    await screen.findByRole('group', {
      name: 'All players density values',
    });
    expect(view.container.querySelectorAll('svg [data-cell]')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Minimum shot distance (ft)'), {
      target: { value: '91' },
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid shot filters');
    expect(screen.getByLabelText('Maximum shot distance (ft)')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Minimum shot distance (ft)'), {
      target: { value: '0' },
    });
    await screen.findByRole('group', {
      name: 'All players density values',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save to My NBA' }));
    expect(
      await screen.findByText('Saved in My NBA on this device.'),
    ).toBeInTheDocument();
    expect(
      (screen.getByLabelText('Shareable shot URL') as HTMLInputElement).value,
    ).toContain('scope=playoffs');
  });
  it('shares comparison filters and resets pagination on scope controls without duplicating players', async () => {
    const requests: string[] = [];
    server.use(
      http.get('http://localhost/api/shots/directory', () =>
        HttpResponse.json(directory),
      ),
      http.get('http://localhost/api/shots', ({ request }) => {
        requests.push(request.url);
        return HttpResponse.json(data);
      }),
    );
    renderApp('/lab/shots?players=2544&page=2');
    await screen.findByRole('group', { name: 'Shot event exact values' });
    fireEvent.change(screen.getByLabelText('Compare shot player'), {
      target: { value: '201939' },
    });
    await waitFor(() => expect(requests.at(-1)).toContain('players=2544%2C201939'));
    expect(requests.at(-1)).not.toContain('page=2');
    expect(
      within(screen.getByLabelText('Compare shot player')).getByRole('option', {
        name: /Fixture Main/,
      }),
    ).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Shot result'), {
      target: { value: 'made' },
    });
    await screen.findByText(/Only makes are shown/);
  });
  it('rejects repeated/unsupported URL state before event fetch and displays unavailable source', async () => {
    const read = vi.fn(() => new HttpResponse(null, { status: 503 }));
    routes(read);
    const view = renderApp('/lab/shots?players=2544&players=201939');
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid');
    expect(read).not.toHaveBeenCalled();
    view.unmount();
    renderApp('/lab/shots?minAttempts=10');
    expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
  });
});

describe('shot studio 3.0 tools', () => {
  it('filters by zone from the zone buttons and sends the zone to the API', async () => {
    const seen: string[] = [];
    routes(({ request }) => {
      seen.push(new URL(request.url).searchParams.get('zone') ?? '');
      return HttpResponse.json(data);
    });
    renderApp('/lab/shots?view=zones&minAttempts=1');
    const zones = await screen.findByRole('group', { name: 'Filter by source zone' });
    const corner = within(zones).getByRole('button', { name: 'Left Corner 3' });
    fireEvent.click(corner);
    await waitFor(() => expect(seen).toContain('Left Corner 3'));
    expect(corner).toHaveAttribute('aria-pressed', 'true');
    // Choosing the active zone again clears it.
    fireEvent.click(corner);
    await waitFor(() => expect(corner).toHaveAttribute('aria-pressed', 'false'));
    expect(within(zones).getByRole('button', { name: 'All zones' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('shows the distance profile with exact values for every filtered attempt', async () => {
    routes();
    renderApp('/lab/shots?minAttempts=1');
    const table = await screen.findByRole('group', {
      name: 'All players shot distance profile',
    });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(12);
    expect(rows[1]).toHaveTextContent('0–2');
    expect(rows[9]).toHaveTextContent('24–26');
    expect(rows[9]).toHaveTextContent('100.0%');
    expect(rows[11]).toHaveTextContent('30+');
    expect(screen.getByText('Mean source distance 12.5 ft')).toBeInTheDocument();
  });

  it('compares two players zone by zone as shares of their own attempts', async () => {
    const peer = {
      ...data.groups[0]!,
      playerId: '201939',
      label: 'Fixture Peer',
      attempts: 4,
      zones: data.groups[0]!.zones.map((z, i) => ({ ...z, attempts: i === 5 ? 4 : 0 })),
    };
    routes(() =>
      HttpResponse.json({
        ...data,
        groups: [{ ...data.groups[0]!, playerId: '2544', label: 'Fixture Main' }, peer],
      }),
    );
    renderApp('/lab/shots?players=2544,201939&minAttempts=1');
    const table = await screen.findByRole('group', { name: 'Zone share comparison' });
    const rows = within(table).getAllByRole('row');
    // Only zones with any attempt are listed; the fixture has one.
    expect(rows).toHaveLength(2);
    expect(rows[1]).toHaveTextContent(ShotZoneSchema.options[5]!);
    expect(rows[1]).toHaveTextContent('100.0%');
  });

  it('saves, lists and deletes named studio views in local research storage', async () => {
    localStorage.clear();
    routes();
    renderApp('/lab/shots?type=3PT&minAttempts=1');
    fireEvent.change(await screen.findByLabelText('Name this view'), {
      target: { value: 'Threes only' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save view' }));
    const link = await screen.findByRole('link', { name: 'Threes only' });
    expect(link.getAttribute('href')).toMatch(/^\/lab\/shots\?.*type=3PT/);
    expect(localStorage.getItem('nba-explorer.research.v1')).toContain('Threes only');
    expect(screen.getByRole('button', { name: 'Already saved' })).toBeDisabled();
    fireEvent.click(
      screen.getByRole('button', { name: 'Delete saved view Threes only' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: 'Threes only' })).toBeNull(),
    );
    expect(localStorage.getItem('nba-explorer.research.v1')).not.toContain(
      'Threes only',
    );
  });
});

describe('shot studio efficiency view', () => {
  it('colours only qualified cells, relative to the panel FG%, and outlines thin cells', async () => {
    // Panel 1.0 points per attempt: a qualified cell at 1.5 (above), one at 0.4 (below) and a
    // thin cell. A 50% three-point cell (1.5) outranks the panel even with a lower FG%.
    const group = {
      ...data.groups[0]!,
      fgPercentage: 0.5,
      pointsPerAttempt: 1,
      cells: [
        {
          x: -20,
          y: 20,
          attempts: 12,
          makes: 6,
          fgPercentage: 0.5,
          pointsPerAttempt: 1.5,
        },
        {
          x: 0,
          y: -5,
          attempts: 10,
          makes: 2,
          fgPercentage: 0.2,
          pointsPerAttempt: 0.4,
        },
        {
          x: 10,
          y: 0,
          attempts: 2,
          makes: 1,
          fgPercentage: null,
          pointsPerAttempt: null,
        },
      ],
    };
    routes(() => HttpResponse.json({ ...data, minAttempts: 10, groups: [group] }));
    const view = renderApp('/lab/shots?view=efficiency&minAttempts=10');
    await screen.findByText(
      /Efficiency colours only 5×5 foot cells with at least 10 attempts/,
    );
    const cells = view.container.querySelectorAll('.shotcourt__efficiency rect');
    expect(cells).toHaveLength(3);
    const byCell = (key: string) =>
      view.container.querySelector(`.shotcourt__efficiency [data-cell="${key}"]`)!;
    expect(byCell('-20:20')).toHaveAttribute('data-qualified', 'true');
    expect(byCell('-20:20').getAttribute('fill')).toMatch(/^rgba\(239,68,68,/);
    expect(byCell('0:-5').getAttribute('fill')).toMatch(/^rgba\(59,130,246,/);
    expect(byCell('10:0')).toHaveAttribute('data-qualified', 'false');
    expect(byCell('10:0')).toHaveAttribute('fill', 'none');
    expect(byCell('10:0').textContent).toMatch(/2 attempts, too few for a rate/);
    expect(byCell('-20:20').textContent).toMatch(
      /6\/12, 1.50 points per attempt vs panel 1.00/,
    );
    // The exact values table lists every cell, qualified or not, with its counts.
    const table = screen.getByRole('group', { name: /density values/ });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
  });
});

describe('shot studio court region', () => {
  it('inverts the court projection and snaps dragged corners to whole feet', () => {
    // The basket sits at SVG (250, 417.5) in the half-court crop.
    expect(feetFromSvg(250, 417.5)).toEqual({ x: 0, y: 0 });
    expect(feetFromSvg(0, 0)).toEqual({ x: -25, y: 41.75 });
    // Corners in any order become an ordered box, widened outward to whole feet.
    expect(regionFromCorners({ x: 7.2, y: 8.4 }, { x: -7.6, y: -2.1 })).toEqual({
      x1: -8,
      y1: -3,
      x2: 8,
      y2: 9,
    });
    // Clamped to the court and the distance cap.
    expect(regionFromCorners({ x: -40, y: -9 }, { x: 30, y: 120 })).toEqual({
      x1: -25,
      y1: -6,
      x2: 25,
      y2: 90,
    });
    // A click or a sliver is not a region.
    expect(regionFromCorners({ x: 1, y: 1 }, { x: 1.4, y: 9 })).toBeNull();
  });

  it('applies a region from the keyboard fields, outlines it and labels every export', async () => {
    const seen: string[] = [];
    routes(({ request }) => {
      const region = new URL(request.url).searchParams.get('region');
      seen.push(region ?? '');
      return HttpResponse.json({
        ...data,
        region: region ? { x1: -8, y1: -6, x2: 8, y2: 8 } : null,
      });
    });
    const view = renderApp('/lab/shots?minAttempts=10');
    const apply = await screen.findByRole('button', { name: 'Apply region' });
    expect(apply).toBeDisabled();
    const values = ['-8', '-6', '8', '8'];
    for (const [i, label] of [
      'Region left edge (ft across)',
      'Region near edge (ft out)',
      'Region right edge (ft across)',
      'Region far edge (ft out)',
    ].entries())
      fireEvent.change(screen.getByLabelText(label), { target: { value: values[i] } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply region' }));
    await waitFor(() => expect(seen.at(-1)).toBe('-8,-6,8,8'));
    expect(
      await screen.findByText(/across -8 to 8 ft, out -6 to 8 ft from the basket/),
    ).toBeInTheDocument();
    const outline = view.container.querySelector('.shotcourt__region')!;
    expect(outline).toHaveAttribute('data-region', '-8,-6,8,8');
    // 16 ft wide and 14 ft deep in source units, with its top edge at 8 ft out.
    expect(outline).toHaveAttribute('width', '160');
    expect(outline).toHaveAttribute('height', '140');
    expect(outline).toHaveAttribute('y', String(417.5 - 80));
    const regionData = { ...data, region: { x1: -8, y1: -6, x2: 8, y2: 8 } };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    expect(shotSvgExport(svg, regionData, data.groups[0]!, 'Fixture', '')).toContain(
      'Court region across -8 to 8 ft',
    );
    // The share link carries the region; clearing it returns to the whole court.
    expect(
      (screen.getByLabelText('Shareable shot URL') as HTMLInputElement).value,
    ).toContain('region=-8%2C-6%2C8%2C8');
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear region' })[0]!);
    // The whole-court result is already cached, so it returns without a new request.
    await waitFor(() =>
      expect(view.container.querySelector('.shotcourt__region')).toBeNull(),
    );
  });

  it('offers a drawing mode and rejects regions that are off the court or out of order', async () => {
    routes();
    renderApp('/lab/shots?minAttempts=10');
    const draw = await screen.findByRole('button', { name: 'Draw a court region' });
    expect(draw).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(draw);
    expect(
      screen.getByRole('button', { name: 'Drawing a region: drag on a court' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelector('.shotcourt__picker')).not.toBeNull();
  });

  it.each(['8,-6,-8,8', '-30,0,5,5', '-8,-6,8', '1.5,0,5,5'])(
    'rejects the malformed region %s',
    async (bad) => {
      routes();
      renderApp(`/lab/shots?region=${bad}`);
      expect(await screen.findByRole('alert')).toHaveTextContent('court region');
    },
  );
});

describe('shot studio across seasons', () => {
  it('opens the bare address on the newest season, and an old link on the 2018 playoffs', async () => {
    const seen: string[] = [];
    routes(({ request }) => {
      seen.push(new URL(request.url).search);
      return HttpResponse.json(data);
    });
    const view = renderApp('/lab/shots');
    await waitFor(() => expect(seen).toEqual(['?season=2018-19&scope=regular-season']));
    view.unmount();
    seen.length = 0;
    renderApp('/lab/shots?players=201939&view=zones');
    await waitFor(() => expect(seen).toEqual(['?players=201939']));
    expect(await screen.findByLabelText('Shot season')).toHaveValue('2017-18');
    expect(screen.getByLabelText('Shot competition')).toHaveValue('playoffs');
  });
  it('opens a link that names only a game in that game’s season', async () => {
    const seen: string[] = [];
    routes(({ request }) => {
      seen.push(new URL(request.url).search);
      return HttpResponse.json(data);
    });
    renderApp('/lab/shots?game=nba:0021800001');
    await waitFor(() =>
      expect(seen[0]).toBe(
        '?game=nba%3A0021800001&season=2018-19&scope=regular-season',
      ),
    );
    expect(await screen.findByLabelText('Shot season')).toHaveValue('2018-19');
  });
  it('keeps the player and drops season-bound filters when the season changes', async () => {
    routes();
    renderApp(
      `/lab/shots?players=2544&team=${homeTeam.id}&from=2018-04-20&type=3PT&page=3`,
    );
    const season = await screen.findByLabelText('Shot season');
    await within(season).findByRole('option', { name: '2018–19' });
    fireEvent.change(season, {
      target: { value: '2018-19' },
    });
    const share = () =>
      new URL((screen.getByLabelText('Shareable shot URL') as HTMLInputElement).value)
        .search;
    await waitFor(() => expect(share()).toContain('season=2018-19'));
    const p = new URLSearchParams(share());
    expect(Object.fromEntries(p)).toEqual({
      players: '2544',
      type: '3PT',
      season: '2018-19',
      scope: 'playoffs',
    });
  });
  it('never leaves the previous player’s chart up while another player loads', async () => {
    let release = () => {};
    routes(async ({ request }) => {
      const player = new URL(request.url).searchParams.get('players');
      if (player === '201939') await new Promise<void>((r) => (release = r));
      const label = player === '2544' ? 'Fixture Main' : 'Fixture Peer';
      return HttpResponse.json({
        ...data,
        groups: [{ ...data.groups[0]!, playerId: player, label }],
      });
    });
    renderApp('/lab/shots?players=2544');
    await screen.findByRole('region', { name: 'Fixture Main shot summary' });
    fireEvent.change(screen.getByLabelText('Shot player'), {
      target: { value: '201939' },
    });
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Fixture Main shot summary' }),
      ).toBeNull(),
    );
    release();
    await screen.findByRole('region', { name: 'Fixture Peer shot summary' });
  });
  it('sets one player beside another season and names each court by its season', async () => {
    const seen: string[] = [];
    routes(({ request }) => {
      const q = new URL(request.url).searchParams;
      seen.push(q.get('vs') ?? '');
      const main = { ...data.groups[0]!, playerId: '2544', label: 'Fixture Main' };
      return HttpResponse.json({
        ...data,
        groups: q.get('vs')
          ? [main, { ...main, season: '2018-19', scope: 'regular-season' }]
          : [main],
      });
    });
    renderApp(`/lab/shots?players=2544&team=${homeTeam.id}`);
    const second = await screen.findByLabelText('Second season');
    await within(second).findByRole('option', { name: '2018–19' });
    fireEvent.change(second, {
      target: { value: '2018-19' },
    });
    await waitFor(() => expect(seen).toContain('2544:2018-19:regular-season'));
    expect(
      await screen.findByRole('heading', { name: 'Fixture Main, 2017–18 playoffs' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Fixture Main, 2018–19' }),
    ).toBeInTheDocument();
    // A team belongs to one season, so it cannot narrow both.
    expect(screen.queryByLabelText('Shot team')).toBeNull();
    expect(
      (screen.getByLabelText('Shareable shot URL') as HTMLInputElement).value,
    ).not.toContain('team=');
  });
  it('counts attempts without a measured spot instead of drawing them', async () => {
    const group = {
      ...data.groups[0]!,
      attempts: 12,
      makes: 7,
      rim: { attempts: 9, makes: 6 },
      missingCoordinates: 1,
    };
    routes(() => HttpResponse.json({ ...data, filteredAttempts: 12, groups: [group] }));
    const view = renderApp('/lab/shots?minAttempts=1');
    expect(
      await screen.findByText(/9 layups, dunks and tips have no measured spot/),
    ).toHaveTextContent('1 attempts have no recorded spot');
    expect(view.container.querySelectorAll('svg.shotcourt [data-shot]')).toHaveLength(
      2,
    );
    expect(screen.getByRole('row', { name: /^No zone recorded/ })).toHaveTextContent(
      '10',
    );
  });
  it('shows density when there are too many attempts for dots, and says so', async () => {
    const group = { ...data.groups[0]!, marks: null };
    routes(() => HttpResponse.json({ ...data, groups: [group] }));
    const view = renderApp('/lab/shots?minAttempts=1');
    expect(
      await screen.findByText(/Too many attempts to draw one by one/),
    ).toBeVisible();
    expect(view.container.querySelectorAll('svg.shotcourt [data-shot]')).toHaveLength(
      0,
    );
    expect(view.container.querySelectorAll('svg [data-cell]').length).toBeGreaterThan(
      0,
    );
  });
  it('passes on the server’s reason when a season has no such shots', async () => {
    routes(() =>
      HttpResponse.json(
        {
          error: {
            code: 'SHOT_SELECTION_NOT_FOUND',
            message:
              'This player has no recorded field-goal attempt in the 2017–18 playoffs.',
            status: 404,
          },
        },
        { status: 404 },
      ),
    );
    renderApp('/lab/shots?players=999');
    expect(
      await screen.findByText(/no recorded field-goal attempt/),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'or show everyone in this one' }),
    );
    await waitFor(() => expect(screen.getByLabelText('Shot player')).toHaveValue(''));
  });
});
