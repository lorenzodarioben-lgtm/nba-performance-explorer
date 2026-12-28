/** Photographs rooms of the live site for the door cards and the preview: node photograph.mjs <work>/rooms */
/* global document, getComputedStyle */
import { chromium } from '@playwright/test';
import fs from 'node:fs';

const SITE = 'https://nba-explorer.lorenzodarioben.workers.dev/';
const ROOMS = {
  shots: 'lab/shots?players=201939&season=2015-16&scope=regular-season',
  zones: 'lab/shots?players=201939&season=2015-16&scope=regular-season&view=zones',
  compare: 'compare/recorded?players=203999,203507',
  bracket: 'games/bracket?season=1997-98',
  series: 'games/series/2018-19-r2-PHI-TOR?game=7',
  race: 'standings/race?season=2015-16',
  record: 'history/record-book',
  eras: 'history/eras',
  champions: 'history/champions',
  outlook: 'predictions/season',
  track: 'predictions/record',
  games: 'predictions/games',
  bryant: 'games/nba:0020500591',
};
const [out, ...only] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({
  viewport: { width: 1280, height: 1000 },
  deviceScaleFactor: 1.5,
  colorScheme: 'dark',
  reducedMotion: 'reduce',
});
for (const [name, path] of Object.entries(ROOMS)) {
  if (only.length && !only.includes(name)) continue;
  await page.goto(SITE + path, { waitUntil: 'networkidle', timeout: 60_000 });
  // the notice that says how old the saved copy is floats over the page, so it is left out of a picture
  await page.evaluate(() => {
    for (const node of document.querySelectorAll('body *')) {
      const place = getComputedStyle(node).position;
      if (place === 'fixed' && /Live update/.test(node.textContent))
        node.style.display = 'none';
    }
  });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  console.log(name);
}
await browser.close();
