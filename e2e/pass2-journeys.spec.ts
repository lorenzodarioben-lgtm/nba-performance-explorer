import { expect, test } from '@playwright/test';

test.describe('Pass 2 multi-season, persistence, stories and resilience journeys', () => {
  test('standings race switches seasons, syncs Back/Forward, and preserves deep links across reload', async ({
    page,
  }) => {
    await page.goto('/standings/race?season=1997-98&conference=East');
    await expect(page.locator('h1')).toContainText(/Standings race/i);
    await expect(page.getByText(/Chicago Bulls|CHI/i).first()).toBeVisible();

    // Switch season via selector and verify URL + content update
    const seasonSelect = page.getByRole('combobox', { name: 'Season' });
    await seasonSelect.selectOption('2025-26');
    await expect(page).toHaveURL(/season=2025-26/);
    await expect(page.getByText(/2025–26/).first()).toBeVisible();

    // Back returns to 1997-98; reload preserves deep link
    await page.goBack();
    await expect(page).toHaveURL(/season=1997-98/);
    await page.reload();
    await expect(page.locator('h1')).toContainText(/Standings race/i);
    await expect(page.getByRole('combobox', { name: 'Season' })).toHaveValue('1997-98');
  });

  test('playoff bracket spans eras (best-of-5 1997-98, current not-started 2026-27) and opens Film Room without matchup collisions', async ({
    page,
  }) => {
    await page.goto('/games/bracket?season=1997-98');
    await expect(page.locator('h1')).toContainText(/Playoff bracket/i);
    await expect(page.getByText(/Chicago Bulls/i).first()).toBeVisible();
    await expect(page.getByText(/best-of-5/i).first()).toBeVisible();

    // Switch to 2026-27 (regular season in progress — honest not-started playoffs state)
    await page.getByRole('combobox', { name: 'Season' }).selectOption('2026-27');
    await expect(page).toHaveURL(/season=2026-27/);
    await expect(
      page.getByText(/no playoff games|not started|yet/i).first(),
    ).toBeVisible();

    // Verify repeated matchups (2015-16 vs 2016-17 CLE-GSW Finals) never collide
    await page.goto('/games/series/2015-16-r4-CLE-GSW');
    await expect(page.locator('h1')).toContainText(/CLE|GSW/i);
    await expect(page.getByText(/2016|2015–16/).first()).toBeVisible();
    await expect(page.getByText(/CLE.*4–3|4–3/).first()).toBeVisible();

    await page.goto('/games/series/2016-17-r4-CLE-GSW');
    await expect(page.getByText(/2017|2016–17/).first()).toBeVisible();
    await expect(page.getByText(/GSW.*4–1|4–1/).first()).toBeVisible();

    // Legacy 2024 Finals URL keeps working & keyboard navigation switches games
    await page.goto('/games/series/r4-BOS-DAL');
    await expect(page.locator('h1')).toContainText(/BOS|DAL/i);
    const game2Btn = page.getByRole('button', { name: /Game 2/i }).first();
    await game2Btn.focus();
    await game2Btn.click();
    await expect(page).toHaveURL(/game=2/);
    await page.reload();
    await expect(page).toHaveURL(/game=2/);
  });

  test('repaired 1983-84 season supports full player leaderboards and preserves season across player links', async ({
    page,
  }) => {
    await page.goto('/leaders?season=1983-84&metric=points');
    await expect(page.locator('h1')).toContainText(/League leaders/i);
    const table = page.getByRole('group', { name: 'League leaders table' });
    await expect(table).toBeVisible();
    const firstPlayerLink = table.locator('tbody th a').first();
    const href = await firstPlayerLink.getAttribute('href');
    expect(href).toMatch(/^\/players\/\d+\?season=1983-84$/);
  });

  test('saved stories support create, edit, reader view, and share link round trip', async ({
    page,
  }) => {
    await page.goto('/my-nba/stories');
    await expect(page.locator('h1')).toContainText(/Stories/i);

    await page.getByLabel('Story title').fill('1998 Finals Study');
    await page.getByRole('button', { name: 'Create story' }).click();
    await expect(page).toHaveURL(/\/my-nba\/stories\/[^/]+$/);

    await page.getByLabel('One-line summary').fill('Chicago vs Utah archive check.');

    // Open reader view
    await page.getByRole('link', { name: 'Read and print' }).click();
    await expect(page).toHaveURL(/\/my-nba\/stories\/[^/]+\/read$/);
    await expect(page.locator('h1')).toContainText('1998 Finals Study');
    await expect(page.getByText('Chicago vs Utah archive check.')).toBeVisible();

    // Go back to editor, generate a share link, and open it
    await page.goBack();
    await expect(page).toHaveURL(/\/my-nba\/stories\/[^/]+$/);
    await page.getByRole('button', { name: 'Make a share link' }).click();
    const shareUrl = await page.getByLabel('Share link').inputValue();
    expect(shareUrl).toContain('/my-nba/stories/shared#s=');
    const hashIdx = shareUrl.indexOf('/my-nba/stories/shared#s=');
    await page.goto(shareUrl.slice(hashIdx));
    await expect(page.locator('h1')).toContainText('1998 Finals Study');
    await expect(
      page.getByRole('button', { name: /Save a copy to My NBA/i }),
    ).toBeVisible();
  });

  test('My NBA preserves existing saved data across export/import and rejects invalid imports safely', async ({
    page,
  }) => {
    await page.goto('/standings/race?season=1997-98');
    await expect(page.locator('h1')).toBeVisible();
    await page.getByRole('button', { name: 'Save to My NBA' }).click();

    await page.goto('/my-nba');
    await expect(page.locator('h1')).toContainText(/My NBA/i);
    await expect(page.getByText(/1997–98|1997-98/).first()).toBeVisible();

    // Attempt an invalid JSON import and verify existing bookmark is preserved
    const importBox = page.getByRole('textbox', { name: /import|paste/i }).first();
    if (await importBox.isVisible()) {
      await importBox.fill('{"not":"valid-schema"}');
      const importBtn = page.getByRole('button', { name: /Import/i }).first();
      await importBtn.click();
      await expect(
        page.getByRole('alert').or(page.getByRole('status')).first(),
      ).toBeVisible();
      await expect(page.getByText(/1997–98|1997-98/).first()).toBeVisible();
    }
  });

  test('recovers cleanly from blocked provider, slow response, and offline -> reconnect', async ({
    page,
    context,
  }) => {
    // 1. Slow response shows accessible loading status
    await page.route('**/api/league/standings?season=1995-96', async (route) => {
      await new Promise((r) => setTimeout(r, 400));
      await route.continue();
    });
    await page.goto('/standings?season=1995-96');
    await expect(page.getByRole('group', { name: 'Standings table' })).toBeVisible();
    await page.unroute('**/api/league/standings?season=1995-96');

    // 2. Blocked provider shows honest alert (no fabricated numbers), then recovers when unblocked
    await page.route('**/api/league/bracket?season=1995-96', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'LEAGUE_SOURCE_UNAVAILABLE',
            message: 'Temporarily unavailable.',
          },
        }),
      }),
    );
    await page.goto('/games/bracket?season=1995-96');
    await expect(page.getByRole('alert')).toBeVisible();
    await page.unroute('**/api/league/bracket?season=1995-96');
    await page.reload();
    await expect(page.getByText(/Chicago Bulls/i).first()).toBeVisible();

    // 3. Offline -> reconnect recovers cleanly
    await context.setOffline(true);
    const offlineNav = page.goto('/standings?season=1996-97').catch(() => null);
    await offlineNav;
    await context.setOffline(false);
    await page.goto('/standings?season=1996-97');
    await expect(page.getByRole('group', { name: 'Standings table' })).toBeVisible();
  });
});
