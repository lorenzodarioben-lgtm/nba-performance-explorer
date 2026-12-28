import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Runs the home page on Playwright's page clock, so a busy computer cannot stretch a swipe or
 * skip the frames in which a droplet is apart. Mouse events, drawing and physics are the app's
 * own; only the passing of time (timers, frames, event times) is stepped, 60 frames a second.
 * The twenty-trial test in liquid-physics.spec.ts keeps real time.
 */
export const startClock = (page: Page) => page.clock.install();

export async function holdClock(page: Page) {
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 1000);
}

/** The ball must come to rest within the same time a visitor would be given. */
export async function settle(page: Page, ball: Locator, limit = 6000) {
  for (let ms = 0; ms < limit; ms += 100) {
    if ((await ball.getAttribute('data-active')) === 'false') return;
    await page.clock.runFor(100);
  }
  expect(await ball.getAttribute('data-active')).toBe('false');
}
