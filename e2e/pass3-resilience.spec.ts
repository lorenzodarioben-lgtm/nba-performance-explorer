import { expect, test, type Page } from '@playwright/test';

// The awkward visits: broken links, quick changes of mind, lost connections, small screens, and
// the whole life of a private note. Everything runs on the committed archive.
const errorsOf = (page: Page) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
};

const broken = [
  '/lab/shots?season=1980-81&scope=regular-season',
  '/lab/shots?season=nonsense&players=abc',
  '/lab/shots?season=2015-16&scope=regular-season&players=201939&game=nba:9',
  '/lab/shots?season=2015-16&scope=play-in&players=201939',
  '/lab/shots?season=2015-16&scope=regular-season&players=201939&vs=1:2:3',
  '/lab/lineups/nba?season=1990-91&team=nba:1610612747',
  '/lab/lineups/nba?season=2000-01&team=nba:1&scope=finals',
  '/games/nba:0099999999',
  '/games/nba:12',
  '/games?date=2020-02-31',
  '/games/series/1997-98-r9-XXX-YYY',
  '/games/bracket?season=1890-91',
  '/standings?season=1997-99',
  '/standings/race?season=1997-98&date=yesterday&team=nba:0',
  '/teams/nba:999?season=1997-98',
  '/teams/nba:1610612741/season?season=2050-51',
  '/leaders?season=1997-98&metric=luck',
  '/players/not-a-number/records',
  '/my-nba/stories/never-made',
  '/my-nba/stories/shared#s=%%%',
];

test('broken links explain themselves and offer a way on', async ({ page }) => {
  const errors = errorsOf(page);
  for (const path of broken) {
    await page.goto(path);
    await expect(page.locator('h1').first(), path).toBeVisible();
    // Some words about what is wrong, or a page that fell back to a valid view.
    await expect
      .poll(async () => (await page.locator('main').innerText()).length, {
        message: path,
      })
      .toBeGreaterThan(60);
    const text = await page.locator('main').innerText();
    expect(text, path).not.toMatch(/\bundefined\b|\bNaN\b|\[object|Invalid Date/);
    expect(await page.locator('main a, header a').count(), path).toBeGreaterThan(0);
  }
  expect(errors).toEqual([]);
});

test('quick changes of season settle on the last choice, and Back retraces them', async ({
  page,
}) => {
  const errors = errorsOf(page);
  // Earlier answers arrive last, as on a slow connection.
  let late = false;
  await page.route(/\/api\/league\/standings\?season=1996-97/, async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    // The page may have given up on it by now.
    await route.continue().catch(() => undefined);
    late = true;
  });
  await page.goto('/standings?season=1995-96');
  const table = page.getByRole('group', { name: 'Standings table' });
  await expect(table).toContainText(/Chicago Bulls\s*72\s*10/);
  const season = page.getByRole('combobox', { name: /Season/ }).first();
  await season.selectOption('1996-97');
  await season.selectOption('2015-16');
  await expect(page).toHaveURL(/season=2015-16/);
  await expect(table).toContainText(/Golden State Warriors\s*73\s*9/);
  await expect.poll(() => late).toBe(true);
  await expect(table).toContainText(/Golden State Warriors\s*73\s*9/);
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(/season=1995-96/);
  await expect(table).toContainText(/Chicago Bulls\s*72\s*10/);
  await page.reload();
  await expect(table).toContainText(/Chicago Bulls\s*72\s*10/);
  expect(errors).toEqual([]);
});

test('a lost connection says so in Shot Studio, and the choice loads on reconnecting', async ({
  page,
  context,
}) => {
  await page.goto('/lab/shots?season=2015-16&scope=regular-season&players=201939');
  const panel = page.getByRole('region', { name: 'Stephen Curry shot summary' });
  await expect(panel).toContainText('1,598');
  await context.setOffline(true);
  const rail = page.locator('details.studio__rail');
  if (!(await rail.evaluate((d) => (d as HTMLDetailsElement).open)))
    await rail.locator('> summary').click();
  await page.getByLabel('Shot type').selectOption('3PT');
  await expect(page.getByText(/You are offline/)).toBeVisible();
  // It loads by itself on reconnecting, with the new selection's own numbers.
  await context.setOffline(false);
  await expect(page.getByText(/You are offline/)).toBeHidden();
  await expect(panel).toContainText('886');
  await expect(panel).toContainText('402');
});

test('a private note is written, kept, exported, restored and deleted, and never sent', async ({
  page,
  browser,
  baseURL,
}, info) => {
  const secret = 'only-for-me-7391';
  const sent: string[] = [];
  page.on('request', (r) => sent.push(`${r.url()} ${r.postData() ?? ''}`));
  await page.goto('/standings/race?season=1997-98');
  await page.getByRole('button', { name: 'Save to My NBA' }).click();
  await page.goto('/my-nba');
  await page
    .getByRole('button', { name: /^Edit / })
    .first()
    .click();
  await page.getByLabel(/note/i).first().fill(secret);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.reload();
  await expect(page.getByText(secret)).toBeVisible();
  await page
    .getByRole('button', { name: /^Export/ })
    .first()
    .click();
  const json = await page.getByLabel('Exported preferences JSON').inputValue();
  expect(json).toContain(secret);

  const clean = await browser.newContext({
    ...info.project.use,
    ...(baseURL ? { baseURL } : {}),
  });
  const other = await clean.newPage();
  await other.goto('/my-nba');
  const box = other.getByLabel('Import preferences JSON');
  const go = other.getByRole('button', { name: /^Import JSON/ });
  // Damaged first: refused, and nothing changes. Then the real file.
  await box.fill(json.slice(0, -20));
  await go.click();
  await expect(other.getByText(/Import rejected/)).toBeVisible();
  await expect(other.getByText(/Saved research \(0\/100\)/)).toBeVisible();
  await box.fill(json.replace('/standings/race', 'https://example.com/standings/race'));
  await go.click();
  await expect(other.getByText(/Import rejected/)).toBeVisible();
  await box.fill(json);
  await go.click();
  await expect(other.getByText(secret)).toBeVisible();
  await expect(other.getByText(/Saved research \(1\/100\)/)).toBeVisible();
  await other.getByRole('button', { name: /^Remove / }).click();
  await expect(other.getByText(/Saved research \(0\/100\)/)).toBeVisible();
  await other.reload();
  await expect(other.getByText(secret)).toHaveCount(0);
  await clean.close();
  expect(sent.filter((r) => r.includes(secret))).toEqual([]);
});

test('a story prints without its controls and can be deleted for good', async ({
  page,
}) => {
  await page.goto('/my-nba/stories');
  await page.getByLabel('Story title').fill('A page to print');
  await page.getByRole('button', { name: 'Create story' }).click();
  await page.getByLabel('One-line summary').fill('Two teams, one page.');
  const editor = page.url();
  await page.getByRole('link', { name: 'Read and print' }).click();
  await expect(
    page.getByRole('button', { name: 'Print or save as PDF' }),
  ).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByText('Two teams, one page.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeHidden();
  await expect(page.getByRole('button', { name: /Search/ })).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await page.goto(editor);
  await page.getByRole('button', { name: 'Delete story' }).click();
  await page.getByRole('button', { name: 'Confirm delete' }).click();
  await expect(page).toHaveURL(/\/my-nba\/stories$/);
  await expect(page.getByText('A page to print')).toHaveCount(0);
  await page.goto(editor);
  await expect(page.locator('main')).toContainText(/not (on|in|saved|found)|import/i);
});

test('nothing slides off a 320-pixel screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of [
    '/',
    '/games/nba:0020500591',
    '/games/bracket?season=2022-23',
    '/standings/race?season=1997-98',
    '/teams/nba:1610612741/season?season=1997-98',
    '/lab/shots?season=2009-10&scope=regular-season&players=2544&vs=2544:2012-13:regular-season',
    '/lab/lineups/nba?season=2000-01&team=nba:1610612747&scope=playoffs',
    '/leaders?season=1983-84&metric=points',
    '/history/champions',
    '/my-nba/stories',
    '/lab/workbench?view=relationship&metric=pointsPerGame&y=assistsPerGame',
    '/lab/compare?players=2544,201939&seasons=2023-24,2023-24',
  ]) {
    await page.goto(path);
    await expect(page.locator('h1').first(), path).toBeVisible();
    await page.waitForLoadState('networkidle');
    // Names whatever sticks out, so a failure says what to fix.
    const wide = await page.evaluate(() =>
      document.documentElement.scrollWidth <= 321
        ? []
        : [...document.querySelectorAll('body *')]
            .filter((e) => e.getBoundingClientRect().right > 321)
            .map((e) => `${e.tagName} ${e.className} ${e.textContent?.slice(0, 40)}`)
            .slice(-12),
    );
    expect(wide, path).toEqual([]);
    // Fitting must not be bought by breaking a label's words into columns of letters.
    const broken = await page.evaluate(() =>
      [...document.querySelectorAll('main label, main legend, main button')]
        .filter((e) => {
          const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
          const range = document.createRange();
          for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            if (n.parentElement?.closest('.sr-only, option')) continue;
            for (const m of (n.nodeValue ?? '').matchAll(/[A-Za-z]{3,14}/g)) {
              range.setStart(n, m.index);
              range.setEnd(n, m.index + m[0].length);
              const lines = [...range.getClientRects()].filter((r) => r.width > 0);
              if (new Set(lines.map((r) => Math.round(r.top))).size > 1) return true;
            }
          }
          return false;
        })
        .map((e) => e.textContent?.slice(0, 40)),
    );
    expect(broken, path).toEqual([]);
  }
  await page.goto('/standings');
  await page.getByRole('button', { name: /menu/i }).click();
  await expect(page.getByRole('link', { name: 'Seasons' }).first()).toBeVisible();
});
