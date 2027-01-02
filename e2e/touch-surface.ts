import { expect, type Page } from '@playwright/test';

/** Touch devices deliberately keep the static VS mark. Exercise genuine touch
 * input and assert the hidden simulation does no canvas work. */
export async function checkTouchSurface(
  page: Page,
  action: 'tap' | 'swipe' | 'repeated' | 'rotate',
) {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const mark = page.locator('.homecmp__vs');
  await mark.scrollIntoViewIfNeeded();
  await expect(mark.locator('.homecmp__vs-label')).toBeVisible();
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
  const box = await mark.boundingBox();
  const x = Math.round(box!.x + box!.width / 2),
    y = Math.round(box!.y + box!.height / 2);
  if (action === 'swipe') {
    const client = await page.context().newCDPSession(page);
    for (const [i, offset] of [0, 12, 28, 44].entries()) {
      await client.send('Input.dispatchTouchEvent', {
        type: i ? 'touchMove' : 'touchStart',
        touchPoints: [{ x, y: y - offset }],
      });
    }
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await client.detach();
  } else if (action === 'rotate') {
    await page.setViewportSize({ width: 844, height: 390 });
    await mark.scrollIntoViewIfNeeded();
    await expect(mark).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
  } else {
    for (let i = 0; i < (action === 'repeated' ? 20 : 1); i++)
      await page.touchscreen.tap(x, y);
  }
  await mark.scrollIntoViewIfNeeded();
  await expect(mark).not.toHaveAttribute('data-liquid', 'ready');
  await expect(mark.locator('canvas')).toHaveJSProperty('width', 0);
  await expect(mark.locator('canvas')).toHaveCSS('opacity', '0');
  await expect(mark.locator('.homecmp__vs-label')).toHaveText('VS');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBe(0);
}
