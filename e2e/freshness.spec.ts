import { expect, test } from '@playwright/test';

for (const timezoneId of ['Australia/Sydney', 'America/New_York']) {
  test.describe(timezoneId, () => {
    test.use({ timezoneId });
    test('tip-off alone never establishes live play, even across midnight', async ({
      page,
    }) => {
      const start = '2027-03-14T04:45:00.000Z';
      await page.clock.install({ time: new Date('2027-03-14T04:44:00Z') });
      await page.route('**/api/current/version', (r) =>
        r.fulfill({ json: { games: '1', photos: '1', rosters: '1' } }),
      );
      await page.route('**/api/current/photos', (r) =>
        r.fulfill({ json: { photos: {} } }),
      );
      const feed = { state: 'current', checkedAt: start, publishedAt: start };
      const game = {
        gameId: 'nba:0022600012',
        date: '2027-03-13',
        startTimeUtc: start,
        home: { id: 'nba:1610612747', abbreviation: 'LAL', name: 'Los Angeles Lakers' },
        away: { id: 'nba:1610612738', abbreviation: 'BOS', name: 'Boston Celtics' },
        sides: [],
      };
      const data = {
        recorded: true,
        replay: null,
        date: game.date,
        games: [game],
        changes: [],
        moves: [],
        feeds: { report: feed, moves: feed },
        servedAt: '2027-03-14T04:43:00.000Z',
      };
      await page.route('**/api/current/overview', (r) => r.fulfill({ json: data }));
      await page.goto('/');
      const title = page.locator('#nextup-title');
      await expect(title).toContainText(/first tip-off/i);
      await expect(title).toContainText(/Mar 13, 2027.*ET/i);
      const list = (await page.locator('.nextup__games').boundingBox())!;
      const forecasts = (await page.locator('.nextup__forecasts').boundingBox())!;
      expect(forecasts.y).toBeGreaterThanOrEqual(list.y + list.height);
      await page.context().setOffline(true);
      await page.clock.fastForward(3 * 3600_000);
      await expect(title).toContainText(/status unconfirmed/i);
      await expect(title).not.toContainText(/under way|live now/i);
      await expect(page.locator('.nextup__games time')).toHaveAttribute(
        'datetime',
        start,
      );
      await expect(page.locator('.nextup')).toContainText(/as of/i);
    });
  });
}

test('failed photos retry at the same version without delaying game updates', async ({
  page,
}) => {
  let version = '1',
    photos = 0,
    overviews = 0;
  await page.route('**/api/current/version', (r) =>
    r.fulfill({ json: { games: version, rosters: version, photos: version } }),
  );
  await page.route('**/api/current/photos', (r) =>
    r.fulfill({ status: ++photos === 2 ? 503 : 200, json: { photos: {} } }),
  );
  await page.route('**/api/current/overview', (r) => {
    overviews++;
    const feed = { state: 'off', checkedAt: null, publishedAt: null };
    return r.fulfill({
      json: {
        recorded: false,
        replay: null,
        date: null,
        games: [],
        changes: [],
        moves: [],
        feeds: { report: feed, moves: feed },
        servedAt: new Date().toISOString(),
      },
    });
  });
  await page.goto('/');
  await expect.poll(() => [photos, overviews]).toEqual([1, 1]);
  const poll = () => page.evaluate(() => window.dispatchEvent(new Event('online')));
  version = '2';
  await poll();
  await expect.poll(() => [photos, overviews]).toEqual([2, 2]);
  await poll();
  await expect.poll(() => [photos, overviews]).toEqual([3, 2]);
});

test('a snapshot with no schedule keeps the selected date and recovers independently', async ({
  page,
  request,
}) => {
  const data = await (await request.get('/api/league/snapshot')).json();
  const ready = {
    season: data.season,
    phase: 'regular-season',
    regularSeasonStart: null,
    gamesPlayed: 0,
  };
  let mode = 0;
  await page.route('**/api/league/snapshot', (r) =>
    r.fulfill({
      status: mode === 1 ? 503 : 200,
      json: {
        ...data,
        provenance: {
          ...data.provenance,
          coverage: 'Local test',
          mode: 'live',
          retrievedAt: new Date().toISOString(),
        },
        current: mode === 2 ? ready : null,
        recent: [],
        upcoming: [],
      },
    }),
  );
  await page.goto('/games?date=2019-05-12');
  const snapshot = page.getByRole('region', { name: 'League snapshot' });
  await expect(snapshot).toContainText(/could not be reached|unavailable/i);
  await expect(snapshot).not.toContainText(/no (upcoming|completed) games/i);
  const retry = snapshot.getByRole('button', { name: /retry schedule/i });
  mode = 1;
  await retry.click();
  await expect(snapshot).toContainText(/refresh failed/i);
  await expect(snapshot).toContainText('East leaders');
  mode = 2;
  await retry.click();
  await expect(snapshot).toContainText(/no upcoming games/i);
  await expect(page.locator('.games-day')).toContainText('May 12, 2019');
  await expect(page.locator('.scorecards').first()).toContainText('Toronto Raptors');
});
