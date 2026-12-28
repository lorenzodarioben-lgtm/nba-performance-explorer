import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Route } from '@playwright/test';

import { routeExamples } from './routes';

// Automated accessibility scan of every route in its settled state. Serious and critical
// violations fail the run; lesser findings are attached to the report for review.
//
// Contrast is most of the work on the recorded archive's 363-row table, so there it gets a test
// of its own. Between them the two parts still run every rule.
const LONG_TABLES = new Set(['lab-recorded']);
const scans = routeExamples.flatMap((route) =>
  LONG_TABLES.has(route.name)
    ? [
        { route, part: 'contrast', label: ' (contrast)' },
        { route, part: 'other', label: ' (every other rule)' },
      ]
    : [{ route, part: 'all', label: '' }],
);

for (const { route, part, label } of scans) {
  test(`${route.name} has no serious accessibility violations${label}`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(route.path);
    await expect(page.locator('h1').first()).toBeVisible();
    await page.waitForLoadState('networkidle');

    const axe = new AxeBuilder({ page });
    if (part === 'contrast') axe.withRules(['color-contrast']);
    if (part === 'other') axe.disableRules(['color-contrast']);
    const results = await axe.analyze();
    if (part === 'contrast') {
      expect(results.passes.map((rule) => rule.id)).toContain('color-contrast');
    }
    const blocking = results.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );
    await info.attach('axe-violations', {
      body: JSON.stringify(results.violations, null, 2),
      contentType: 'application/json',
    });
    expect(
      blocking.map((v) => `${v.id}: ${v.nodes.length} node(s) — ${v.help}`),
    ).toEqual([]);
  });
}

// Loading states are scanned too. The home previews show still frames while their archives load;
// a scan that landed mid-load once caught a still-frame label below text contrast, so this holds
// the archive requests open and scans that state on purpose.
test('home with previews still loading has no serious accessibility violations', async ({
  page,
}, info) => {
  const held: Route[] = [];
  await page.route(/\/api\/(shots\?|league\/(seasons|standings|honours))/, (route) => {
    held.push(route);
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('h1').first()).toBeVisible();
  await expect(page.locator('.preview__still')).toHaveCount(3);

  const results = await new AxeBuilder({ page }).analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  await info.attach('axe-violations', {
    body: JSON.stringify(results.violations, null, 2),
    contentType: 'application/json',
  });
  await Promise.all(held.map((route) => route.abort()));
  expect(blocking.map((v) => `${v.id}: ${v.nodes.length} node(s) — ${v.help}`)).toEqual(
    [],
  );
});
