import { checkTouchSurface } from './touch-surface';
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

import { holdClock, settle, startClock } from './liquid-clock';

const output =
  process.env.LIQUID_PHYSICS_EVIDENCE_DIR ?? 'e2e/.artifacts/evidence/liquid-physics-3';
mkdirSync(output, { recursive: true });
type Stroke = {
  speed: number;
  y?: number;
  angle?: number;
  segments?: number;
  captureContact?: string;
};
/** Lets time pass: on the wall clock, or on the page clock where a test holds it. */
type Pass = (ms: number) => Promise<void>;

async function prepare(page: Page) {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  const ball = page.locator('.homecmp__vs');
  await ball.evaluate((el) =>
    el.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  await expect(ball).toHaveAttribute('data-liquid', 'ready');
  await page.waitForTimeout(900);
  return ball;
}

async function stroke(
  page: Page,
  { speed, y = 0, angle = 0, segments = 8, captureContact }: Stroke,
  pass: Pass = (ms) => page.waitForTimeout(ms),
) {
  const box = (await page.locator('.homecmp__vs').boundingBox())!;
  const cx = box.x + 44,
    cy = box.y + 44;
  const point = (x: number) => ({
    x: cx + x * Math.cos(angle) - y * Math.sin(angle),
    y: cy + x * Math.sin(angle) + y * Math.cos(angle),
  });
  const start = point(-95),
    end = point(95);
  // Route outside the disk before starting: repositioning must not add a hidden swipe.
  const current = await page.evaluate(
    () => (window as unknown as { liquidMouse?: { x: number; y: number } }).liquidMouse,
  );
  if (current) {
    const vx = current.x - cx,
      vy = current.y - cy,
      scale = 135 / Math.max(1, Math.hypot(vx, vy));
    await page.mouse.move(cx + vx * scale, cy + vy * scale);
    // A perimeter arc uses short chords safely beyond the original radius.
    const from = Math.atan2(vy, vx),
      to = Math.atan2(start.y - cy, start.x - cx);
    let delta = to - from;
    while (delta > Math.PI) delta -= 2 * Math.PI;
    while (delta < -Math.PI) delta += 2 * Math.PI;
    for (let i = 1; i <= 8; i++)
      await page.mouse.move(
        cx + 135 * Math.cos(from + (delta * i) / 8),
        cy + 135 * Math.sin(from + (delta * i) / 8),
      );
  } else await page.mouse.move(cx - 135, cy - 135);
  await page.mouse.move(start.x, start.y);
  const time = () => page.evaluate(() => Date.now());
  const begin = await time();
  for (let i = 1; i <= segments; i++) {
    await pass((190 / segments / speed) * 1000);
    const p = point(-95 + (190 * i) / segments);
    await page.mouse.move(p.x, p.y);
    if (captureContact && i === Math.ceil(segments / 2)) {
      const vp = page.viewportSize() ?? { width: 1440, height: 900 };
      const clipX = Math.max(0, Math.min(cx - 104, vp.width - 208));
      const clipY = Math.max(0, Math.min(cy - 104, vp.height - 208));
      await page.screenshot({
        path: `${output}/${captureContact}-contact.png`,
        clip: { x: clipX, y: clipY, width: 208, height: 208 },
      });
    }
  }
  const finished = await time();
  await page.evaluate((p) => {
    Object.assign(window, { liquidMouse: p });
  }, end);
  return {
    requestedSpeed: speed,
    wallSpeed: 190 / ((finished - begin) / 1000),
    segments,
  };
}

async function totals(page: Page) {
  return page.locator('.homecmp__vs').evaluate((el) => ({
    count: Number((el as HTMLElement).dataset.emitted),
    mass: Number((el as HTMLElement).dataset.emittedMass),
  }));
}
function histogram(values: number[]) {
  return Object.fromEntries(
    [...new Set(values)]
      .sort((a, b) => a - b)
      .map((n) => [n, values.filter((v) => v === n).length]),
  );
}
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

test('organic liquid has varied actual mouse outcomes across twenty slow, medium and fast trials', async ({
  page,
}, info) => {
  if (info.project.name === 'mobile') return checkTouchSurface(page, 'repeated');
  test.setTimeout(360_000);
  const ball = await prepare(page);
  const groups: Record<string, { count: number; mass: number; wallSpeed: number }[]> =
    {};
  for (const [name, speed, segments] of [
    ['slow', 220, 8],
    ['medium', 650, 8],
    ['fast', 1500, 1],
  ] as const) {
    const results = [];
    for (let i = 0; i < 20; i++) {
      await expect(ball).toHaveAttribute('data-active', 'false', { timeout: 6500 });
      const before = await totals(page);
      const measurement = await stroke(page, { speed, segments });
      if (name === 'fast' && i < 3) {
        await ball.evaluate((el) =>
          el.scrollIntoView({ block: 'center', behavior: 'instant' }),
        );
        const box = (await ball.boundingBox())!;
        const vp = page.viewportSize() ?? { width: 1440, height: 900 };
        const clipX = Math.max(0, Math.min(box.x - 60, vp.width - 208));
        const clipY = Math.max(0, Math.min(box.y - 60, vp.height - 208));
        for (let frame = 0; frame < 2; frame++) {
          await page.waitForTimeout(frame ? 60 : 18);
          await page.screenshot({
            path: `${output}/fast-trial-${i + 1}-${frame}.png`,
            clip: { x: clipX, y: clipY, width: 208, height: 208 },
          });
        }
      }
      await expect(ball).toHaveAttribute('data-active', 'false', { timeout: 6500 });
      const after = await totals(page);
      results.push({
        count: after.count - before.count,
        mass: +(after.mass - before.mass).toFixed(3),
        wallSpeed: +measurement.wallSpeed.toFixed(1),
      });
    }
    groups[name] = results;
  }
  const summary = Object.fromEntries(
    Object.entries(groups).map(([name, rows]) => [
      name,
      {
        counts: rows.map((r) => r.count),
        histogram: histogram(rows.map((r) => r.count)),
        meanCount: mean(rows.map((r) => r.count)),
        meanMass: mean(rows.map((r) => r.mass)),
        meanWallSpeed: mean(rows.map((r) => r.wallSpeed)),
      },
    ]),
  );
  writeFileSync(
    `${output}/browser-trials.json`,
    JSON.stringify(
      {
        trialsPerGroup: 20,
        source:
          'Unseeded production model; actual Playwright mouse events; total new detachments including zeros.',
        summary,
        groups,
      },
      null,
      2,
    ) + '\n',
  );
  console.log('Actual liquid trials:', JSON.stringify(summary));
  expect(new Set(groups.fast!.map((r) => r.count)).size).toBeGreaterThan(2);
  expect(groups.slow!.some((r) => r.count > 0)).toBe(true);
  expect(mean(groups.fast!.map((r) => r.mass))).toBeGreaterThan(
    mean(groups.slow!.map((r) => r.mass)) * 2,
  );
  expect(mean(groups.medium!.map((r) => r.mass))).toBeGreaterThan(
    mean(groups.slow!.map((r) => r.mass)),
  );
});

test('organic liquid visibly pinches off, varies by trajectory, recovers and keeps its layout', async ({
  page,
}, info) => {
  if (info.project.name === 'mobile') return checkTouchSurface(page, 'rotate');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await startClock(page);
  const ball = await prepare(page);
  await holdClock(page);
  const pass: Pass = (ms) => page.clock.runFor(ms);
  await pass(900);
  const box = (await ball.boundingBox())!;
  const clip = {
    x: Math.max(0, Math.min(box.x - 60, 1440 - 208)),
    y: Math.max(0, Math.min(box.y - 60, 900 - 208)),
    width: 208,
    height: 208,
  };
  const positions = await page
    .locator('.homecmp__vs-label,.homecmp__title,.homecmp__photo')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
  await page.screenshot({ path: `${output}/00-rest.png`, clip });
  const scenarios: [string, Stroke][] = [
    ['very-slow', { speed: 40, captureContact: 'very-slow' }],
    ['gentle', { speed: 100, captureContact: 'gentle' }],
    ['slow', { speed: 220 }],
    ['medium', { speed: 650 }],
    ['fast-horizontal', { speed: 1500, segments: 1 }],
    ['fast-vertical', { speed: 1500, angle: Math.PI / 2, segments: 1 }],
    ['fast-diagonal', { speed: 1500, angle: Math.PI / 4, segments: 1 }],
    ['fast-edge', { speed: 1500, y: 38, segments: 1 }],
    ['fast-variation', { speed: 1500, segments: 1 }],
  ];
  const records = [];
  for (const [name, input] of scenarios) {
    await settle(page, ball, 6500);
    const before = await totals(page);
    const actual = await stroke(page, input, pass);
    for (let frame = 0; frame < 4; frame++) {
      await pass(frame ? 55 : 12);
      await page.screenshot({ path: `${output}/${name}-${frame}.png`, clip });
    }
    await settle(page, ball, 6500);
    const after = await totals(page);
    records.push({
      name,
      ...actual,
      count: after.count - before.count,
      mass: after.mass - before.mass,
    });
  }
  await page.evaluate(() => {
    const state = { draws: 0 };
    Object.assign(window, { liquid3Probe: state });
    const ctx = document
      .querySelector<HTMLCanvasElement>('.homecmp__liquid')!
      .getContext('2d')!;
    const clear = ctx.clearRect.bind(ctx);
    ctx.clearRect = (...args) => {
      state.draws++;
      clear(...args);
    };
  });
  const before = await totals(page);
  for (let i = 0; i < 6; i++)
    await stroke(
      page,
      { speed: 1500, segments: 1, angle: i % 2 ? Math.PI / 4 : 0 },
      pass,
    );
  for (let frame = 0; frame < 4; frame++) {
    await pass(45);
    await page.screenshot({ path: `${output}/repeated-${frame}.png`, clip });
    expect(Number(await ball.getAttribute('data-droplets'))).toBeLessThanOrEqual(16);
  }
  await settle(page, ball, 6500);
  const after = await totals(page);
  records.push({
    name: 'repeated-during-recovery',
    count: after.count - before.count,
    mass: after.mass - before.mass,
  });
  await page.screenshot({ path: `${output}/99-recovered.png`, clip });
  expect(
    await page
      .locator('.homecmp__vs-label,.homecmp__title,.homecmp__photo')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON())),
  ).toEqual(positions);
  const draws = () =>
    page.evaluate(
      () =>
        (window as unknown as { liquid3Probe: { draws: number } }).liquid3Probe.draws,
    );
  const atRest = await draws();
  await pass(300);
  expect(await draws()).toBe(atRest);
  expect(errors).toEqual([]);
  writeFileSync(
    `${output}/motion-checks.json`,
    JSON.stringify(
      {
        viewport: { width: 1440, height: 900 },
        clip,
        records,
        draws: atRest,
        idleDrawsStable: true,
        errors,
      },
      null,
      2,
    ) + '\n',
  );
});
