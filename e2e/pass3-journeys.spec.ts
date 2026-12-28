import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// Seven whole journeys with known answers. Everything here reads the committed NBA.com archive, so
// the numbers hold in demo mode too. The player's own game log is asked of NBA.com on request, so
// those steps run only against a server started with NBA_DATA_PROVIDER=nba-stats.
async function liveProvider(page: Page) {
  const response = await page.request.get('/api/players/977');
  const body = (await response.json()) as { player?: { fullName?: string } };
  return response.ok() && body.player?.fullName === 'Kobe Bryant';
}

const panel = (page: Page, name: string) =>
  page.getByRole('region', { name: `${name} shot summary` });
const stat = (page: Page, name: string, term: string) =>
  panel(page, name)
    .locator('dl.studio__stats div')
    .filter({ has: page.locator('dt', { hasText: new RegExp(`^${term}$`) }) })
    .locator('dd');
const table = (page: Page, name: string) => page.getByRole('group', { name });
/** One row's cells, by its row heading. */
const cells = async (page: Page, name: string, row: string | RegExp) => {
  const found = table(page, name)
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: row }) })
    .first();
  await expect(found).toBeVisible();
  return (await found.getByRole('cell').allTextContents()).map((s) => s.trim());
};
async function openFilters(page: Page) {
  const summary = page.locator('details.studio__rail > summary');
  if (await summary.isVisible())
    if (
      !(await page
        .locator('details.studio__rail')
        .evaluate((d) => (d as HTMLDetailsElement).open))
    )
      await summary.click();
}

test('1. Curry 2015–16: shot map, threes, one game, box score and back', async ({
  page,
}) => {
  await page.goto('/lab/shots?season=2015-16&scope=regular-season&players=201939');
  await expect(stat(page, 'Stephen Curry', 'Att')).toHaveText('1,598');
  await expect(stat(page, 'Stephen Curry', 'Makes')).toHaveText('805');

  // Every attempt is drawn, counted beyond half court, or listed as having no spot.
  const api = await page.request.get(
    '/api/shots?season=2015-16&scope=regular-season&players=201939&minAttempts=1',
  );
  const group = (
    (await api.json()) as {
      groups: {
        attempts: number;
        rim: { attempts: number };
        missingCoordinates: number;
        marks: unknown[];
      }[];
    }
  ).groups[0]!;
  expect(group.attempts).toBe(1598);
  expect(group.missingCoordinates).toBe(0);

  await openFilters(page);
  await page.getByLabel('Shot type').selectOption('3PT');
  await expect(stat(page, 'Stephen Curry', 'Att')).toHaveText('886');
  await expect(stat(page, 'Stephen Curry', 'Makes')).toHaveText('402');
  await page.getByLabel('Shot result').selectOption('made');
  await expect(page.getByTestId('shot-selection')).toContainText('402 attempts');
  await page.getByLabel('Shot result').selectOption('missed');
  await expect(page.getByTestId('shot-selection')).toContainText('484 attempts');
  await page.getByLabel('Shot result').selectOption('');
  await page.getByLabel('Shot game').selectOption('nba:0021500855');
  await expect(page.getByTestId('shot-selection')).toContainText(
    '15 attempts in 1 game',
  );
  await expect(stat(page, 'Stephen Curry', 'Makes')).toHaveText('10');
  const filtered = page.url();
  expect(filtered).toContain('type=3PT');
  expect(filtered).toContain('game=nba%3A0021500855');

  await table(page, 'Shot event exact values').getByRole('link').first().click();
  await expect(page).toHaveURL(/\/games\/nba:0021500855/);
  const line = await cells(page, 'Golden State Warriors box score', /Stephen Curry/);
  // MIN, PTS, FG, 3P, FT
  expect(line.slice(1, 5)).toEqual(['51', '20-27', '10-15', '1-1']);

  await page.goBack();
  await expect(page).toHaveURL(filtered);
  await expect(page.getByTestId('shot-selection')).toContainText(
    '15 attempts in 1 game',
  );
  await expect(stat(page, 'Stephen Curry', 'Makes')).toHaveText('10');
});

test('2. Kobe’s 81: chart, periods, scoring equation, log and result', async ({
  page,
}) => {
  await page.goto('/games/nba:0020500591');
  await expect(page.locator('h1')).toHaveText(/TOR at LAL/i);
  const periods = await cells(page, 'Line score', /LAL/);
  expect(periods).toEqual(['29', '20', '42', '31', '122']);
  expect(await cells(page, 'Line score', /TOR/)).toEqual([
    '36',
    '27',
    '22',
    '19',
    '104',
  ]);

  const line = await cells(page, 'Los Angeles Lakers box score', /Kobe Bryant/);
  expect(line.slice(1, 5)).toEqual(['81', '28-46', '7-13', '18-20']);

  await page.getByLabel('Shooter').selectOption('977');
  const chart = page.locator('figure.shotcard');
  await expect(chart).toContainText('Kobe Bryant: 28 of 46');
  await expect(chart).toContainText('33 twos and 13 threes');

  await page.getByRole('link', { name: 'Shooting table for every player' }).click();
  const shooting = await cells(page, 'Observed player shooting', 'Kobe Bryant');
  // Field goals make 63 points (21 twos, 7 threes); 18 free throws complete the 81.
  expect(21 * 2 + 7 * 3 + 18).toBe(81);
  // Team, FG, twos, threes, …, field-goal points, FT, points.
  expect(shooting.slice(0, 4)).toEqual(['LAL', '28/46', '21/33', '7/13']);
  expect(shooting.slice(7, 10)).toEqual(['63', '18/20', '81']);

  await page.goto('/teams/nba:1610612747/season?season=2005-06&game=41');
  await page.getByText(/^Show all \d+ games as a table$/).click();
  const win = table(page, 'Los Angeles Lakers 2005-06 game ledger')
    .getByRole('row')
    .filter({ hasText: '2006-01-22' });
  await expect(win).toContainText('W 122–104');

  if (await liveProvider(page)) {
    await page.goto('/players/977/games?season=2005-06');
    await page.getByLabel('From date').fill('2006-01-22');
    await page.getByLabel('To date').fill('2006-01-22');
    await page.getByRole('button', { name: 'Apply game filters' }).click();
    await expect(page).toHaveURL(/from=2006-01-22.*to=2006-01-22/);
    const log = table(page, 'Raw game ledger')
      .getByRole('row')
      .filter({ hasText: '2006-01-22' });
    await expect(log.getByRole('cell').nth(6)).toHaveText('81');
    await log.getByRole('link').click();
    await expect(page).toHaveURL(/\/games\/nba:0020500591/);
  }
});

test('3. LeBron in Cleveland and Miami: compare, export and reopen', async ({
  page,
}) => {
  await page.goto('/lab/shots?season=2009-10&scope=regular-season&players=2544');
  await expect(stat(page, 'LeBron James', 'Att')).toHaveText('1,528');
  await openFilters(page);
  await page.getByLabel('Second season').selectOption('2012-13');
  const cle = 'LeBron James, 2009–10';
  const mia = 'LeBron James, 2012–13';
  await expect(stat(page, cle, 'Att')).toHaveText('1,528');
  await expect(stat(page, cle, 'Makes')).toHaveText('768');
  await expect(stat(page, mia, 'Att')).toHaveText('1,354');
  await expect(stat(page, mia, 'Makes')).toHaveText('765');
  await expect(panel(page, cle)).toContainText('Cleveland Cavaliers');
  await expect(panel(page, mia)).toContainText('Miami Heat');
  // Each court is measured against its own season's league.
  await expect(panel(page, cle)).toContainText('2009–10 regular season');
  await expect(panel(page, mia)).toContainText('2012–13 regular season');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Export 2,882 shots/ }).click(),
  ]);
  const rows = readFileSync(await download.path(), 'utf8')
    .trim()
    .split(/\r?\n/);
  const data = rows.filter(
    (r) => /^"?nba:00/.test(r) || /,"?nba:00/.test(r) || /00\d{8}/.test(r),
  );
  expect(data).toHaveLength(1528 + 1354);

  const link = await page.getByLabel('Shareable shot URL').inputValue();
  const again = await page.context().newPage();
  await again.goto(link);
  await expect(stat(again, cle, 'Makes')).toHaveText('768');
  await expect(stat(again, mia, 'Makes')).toHaveText('765');
  await again.close();
});

test('4. 2000–01 Lakers: lineups, one unit and the stints behind it', async ({
  page,
}) => {
  await page.goto('/lab/lineups/nba?season=2000-01&team=nba:1610612747');
  await expect(page.getByTestId('lineup-basis')).toContainText('Rebuilt ratings');
  await expect(page.getByTestId('lineup-basis')).toContainText(
    /8[0-2] of 82 games counted/,
  );
  await page.getByLabel('Competition').selectOption('playoffs');
  await expect(page).toHaveURL(/scope=playoffs/);
  await expect(page.getByTestId('lineup-basis')).toContainText(
    '16 of 16 games counted',
  );

  const unit = "Horace Grant, Rick Fox, Shaquille O'Neal, Derek Fisher, Kobe Bryant";
  const row = table(page, 'Lineups').getByRole('row').filter({ hasText: unit });
  const shown = (await row.getByRole('cell').allTextContents()).map((s) => s.trim());
  expect(shown.slice(-7)).toEqual([
    '16',
    '289',
    '560',
    '109.5',
    '93.5',
    '+15.9',
    '92.7',
  ]);
  await page.getByRole('button', { name: `Stints for ${unit}` }).click();
  const stints = table(page, 'Lineup stints');
  await expect(stints).toBeVisible();

  // The stints add up to the unit: 613 for, 521 against, over 289.2 minutes in 16 games.
  const api = (await (
    await page.request.get(
      '/api/league/lineups/stints?season=2000-01&team=nba:1610612747&scope=playoffs&unit=270-296-406-965-977',
    )
  ).json()) as {
    pointsFor: number;
    pointsAgainst: number;
    games: {
      seconds: number;
      stints: { seconds: number; pointsFor: number; pointsAgainst: number }[];
    }[];
  };
  const all = api.games.flatMap((g) => g.stints);
  const sum = (key: 'seconds' | 'pointsFor' | 'pointsAgainst') =>
    all.reduce((a, s) => a + s[key], 0);
  expect(api.games).toHaveLength(16);
  expect([sum('pointsFor'), sum('pointsAgainst')]).toEqual([613, 521]);
  expect(sum('seconds') / 60).toBeCloseTo(289.2, 1);
  await stints.getByRole('link').first().click();
  await expect(page).toHaveURL(/\/games\/nba:00400000/);
});

test('5. 1997–98 Bulls and other eras: race, game, Film Room', async ({ page }) => {
  await page.goto('/standings/race?season=1997-98&team=nba:1610612741');
  const east = page.getByRole('region', { name: /Eastern Conference on/ });
  await expect(east.getByRole('listitem').first()).toContainText(/CHI.*62–20/s);
  await page.goto('/standings/race?season=1997-98&team=nba:1610612762');
  const west = page.getByRole('region', { name: /Western Conference on/ });
  await expect(west.getByRole('listitem').filter({ hasText: 'UTA' })).toContainText(
    '62–20',
  );

  await page.goto('/games/bracket?season=1997-98');
  await page.goto('/games/series/1997-98-r4-CHI-UTA?game=6');
  await expect(page.locator('h1')).toContainText(/CHI vs UTA/i);
  await expect(table(page, 'Game 6 period scores')).toBeVisible();
  await page
    .getByRole('link', { name: /Open box score/i })
    .first()
    .click();
  await expect(page).toHaveURL(/\/games\/nba:0049700088/);
  // Jordan's 45 in an 87–86 win.
  expect((await cells(page, 'Chicago Bulls box score', /Michael Jordan/))[1]).toBe(
    '45',
  );
  expect((await cells(page, 'Line score', /CHI/)).at(-1)).toBe('87');
  expect((await cells(page, 'Line score', /UTA/)).at(-1)).toBe('86');

  // 2023 play-in: Miami lost the 7th-seed game, won the last one and entered as the 8th seed.
  await page.goto('/games/bracket?season=2022-23');
  const playIn = page.getByRole('region', { name: 'Play-in games' });
  await expect(playIn).toContainText(/ATL 116/);
  await expect(playIn).toContainText(/MIA 102/);
  // 2016 Finals, Game 7.
  await page.goto('/games/nba:0041500407');
  expect((await cells(page, 'Line score', /CLE/)).at(-1)).toBe('93');
  expect((await cells(page, 'Line score', /GSW/)).at(-1)).toBe('89');
  expect((await cells(page, 'Cleveland Cavaliers box score', /LeBron James/))[1]).toBe(
    '27',
  );
  // A link saved before other seasons existed still means 2024.
  await page.goto('/games/series/r4-BOS-DAL');
  await expect(page.locator('h1')).toContainText(/BOS vs DAL/i);
  await expect(page.getByText(/2023–24|2024/).first()).toBeVisible();
  // December 1983: Detroit 186, Denver 184 in three overtimes.
  await page.goto('/games?date=1983-12-13');
  await page.getByRole('link', { name: /186/ }).first().click();
  expect((await cells(page, 'Line score', /DET/)).at(-1)).toBe('186');
  expect((await cells(page, 'Line score', /DEN/)).at(-1)).toBe('184');
});

test('6. A recent week: a role player’s game, log, team season and standings agree', async ({
  page,
}) => {
  await page.goto('/games?date=2026-12-20');
  await page.locator('a[href*="0022600402"]').first().click();
  const line = await cells(page, 'Memphis Grizzlies box score', /Cedric Coward/);
  expect(line.slice(0, 2)).toEqual(['36', '31']);
  if (await liveProvider(page)) {
    await page.goto('/players/1642907/games?season=2026-27');
    const log = table(page, 'Raw game ledger')
      .getByRole('row')
      .filter({ hasText: '2026-12-20' });
    await expect(log.getByRole('cell').nth(5)).toHaveText('36');
    await expect(log.getByRole('cell').nth(6)).toHaveText('31');
  }
  await page.goto('/teams/nba:1610612763/season?season=2026-27');
  await page.getByText(/^Show all \d+ games as a table$/).click();
  const game = table(page, 'Memphis Grizzlies 2026-27 game ledger')
    .getByRole('row')
    .filter({ hasText: '2026-12-20' });
  await expect(game).toContainText('L 96–105');
  const record = (await game.getByRole('cell').allTextContents()).find((s) =>
    /^\d+–\d+$/.test(s.trim()),
  )!;
  await page.goto('/standings/race?season=2026-27&team=nba:1610612763&date=2026-12-20');
  await expect(
    page
      .getByRole('region', { name: /Western Conference on/ })
      .getByRole('listitem')
      .filter({ hasText: 'MEM' }),
  ).toContainText(record.trim());

  // A rookie, and a player who did not play, on the same night.
  await page.goto('/games/nba:0022600400');
  expect((await cells(page, 'Washington Wizards box score', /AJ Dybantsa/))[1]).toBe(
    '10',
  );
  await expect(page.getByText(/Did not play:.*Deandre Ayton/).first()).toBeVisible();
  await expect(
    table(page, 'Washington Wizards box score').getByText('Deandre Ayton'),
  ).toHaveCount(0);
  await page.goto('/players/1643407/records');
  await expect(table(page, 'Career timeline')).toContainText('Washington Wizards');

  // A traded player keeps one stint per team: 22 games and 447 points for Brooklyn, then New Orleans.
  await page.goto('/players/1629008/records');
  const stints = table(page, 'Career timeline');
  await expect(
    stints.getByRole('row').filter({ hasText: 'Brooklyn Nets' }).first(),
  ).toContainText(/2026-10-21.*2026-12-10.*22.*447/s);
  await expect(
    stints.getByRole('row').filter({ hasText: 'New Orleans Pelicans' }).first(),
  ).toContainText('2026-12-13');
});

test('7. A filtered comparison survives a story, export and a clean browser', async ({
  page,
  browser,
  baseURL,
}, info) => {
  const path =
    '/lab/shots?season=2009-10&scope=regular-season&players=2544&vs=2544:2012-13:regular-season&type=3PT&view=zones';
  await page.goto(path);
  const cle = 'LeBron James, 2009–10';
  const mia = 'LeBron James, 2012–13';
  // His official threes: 129 of 387, then 103 of 254.
  await expect(stat(page, cle, 'Makes')).toHaveText('129');
  await expect(stat(page, cle, 'Att')).toHaveText('387');
  await expect(stat(page, mia, 'Makes')).toHaveText('103');
  await expect(stat(page, mia, 'Att')).toHaveText('254');
  await page.getByRole('button', { name: 'Save to My NBA' }).click();
  await expect(page.getByText('Saved in My NBA on this device.')).toBeVisible();

  await page.goto('/my-nba/stories');
  await page.getByLabel('Story title').fill('LeBron’s threes, twice');
  await page.getByRole('button', { name: 'Create story' }).click();
  await expect(page).toHaveURL(/\/my-nba\/stories\/[^/]+$/);
  await page.getByLabel('Add a saved analysis').selectOption({ index: 1 });
  // A long saved title must fit inside its control, not widen the page.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - (window.visualViewport?.width ?? 0),
    ),
  ).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Add analysis' }).click();
  await page.goto('/my-nba/stories');
  await page.getByRole('button', { name: 'Export all stories JSON' }).click();
  const json = await page.getByLabel('Exported stories JSON').inputValue();
  expect(json).toContain('vs=2544');

  const clean = await browser.newContext({
    ...info.project.use,
    ...(baseURL ? { baseURL } : {}),
  });
  const other = await clean.newPage();
  await other.goto('/my-nba/stories');
  await other.getByLabel('Import stories JSON').fill(json);
  await other.getByRole('button', { name: 'Import and keep existing stories' }).click();
  await expect(other.getByText(/Imported 1 story/)).toBeVisible();
  await other.getByRole('link', { name: 'LeBron’s threes, twice' }).first().click();
  await other.getByRole('link', { name: /Read/ }).first().click();
  const embed = other.locator('.story-embed').first();
  for (const n of ['129', '387', '103', '254']) await expect(embed).toContainText(n);
  await embed.getByRole('link', { name: /Open in/ }).click();
  await expect(other).toHaveURL(new RegExp('type=3PT'));
  await expect(stat(other, cle, 'Makes')).toHaveText('129');
  await expect(stat(other, mia, 'Makes')).toHaveText('103');
  await clean.close();
});
