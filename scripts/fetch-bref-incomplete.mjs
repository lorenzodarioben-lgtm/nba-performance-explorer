/**
 * Politely fetches and caches Basketball Reference box-score HTML pages for all 118
 * incomplete games listed in test-results/incomplete-boxes-pass2.jsonl.
 * - Rate limit: >= 3.2s between HTTP requests (< 19 req/min, respecting BRef 20 req/min limit)
 * - Caches HTML + metadata (url, retrievedAt, sha256, status) in test-results/bref-cache/
 * - Never re-fetches already cached 200 responses.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const listPath = resolve('test-results/incomplete-boxes-pass2.jsonl');
const cacheDir = resolve('test-results/bref-cache');
mkdirSync(cacheDir, { recursive: true });

const lines = readFileSync(listPath, 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const headers = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let fetched = 0,
  cached = 0,
  failed = 0;

for (let i = 0; i < lines.length; i++) {
  const row = lines[i];
  const htmlPath = resolve(cacheDir, `${row.gameId}.html`);
  const metaPath = resolve(cacheDir, `${row.gameId}.meta.json`);

  if (existsSync(htmlPath) && existsSync(metaPath)) {
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
    if (meta.status === 200) {
      cached++;
      continue;
    }
  }

  let slug = row.brefSlug;
  let url = `https://www.basketball-reference.com/boxscores/${slug}.html`;
  let res;
  let html = '';
  let attempts = 0;

  while (attempts < 3) {
    attempts++;
    res = await fetch(url, { headers });
    html = await res.text();
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after') ?? 30) * 1000;
      console.error(`429 on ${row.gameId} (${slug}), waiting ${wait}ms...`);
      await sleep(Math.max(wait, 15000));
      continue;
    }
    break;
  }

  if (res.status === 404) {
    // Fallback: check the BRef daily boxscores index for neutral-site or alternate home code
    const [y, m, d] = row.date.split('-').map(Number);
    await sleep(3300);
    const idxUrl = `https://www.basketball-reference.com/boxscores/?month=${m}&day=${d}&year=${y}`;
    const idxRes = await fetch(idxUrl, { headers });
    const idxHtml = await idxRes.text();
    const slugs = [...idxHtml.matchAll(/\/boxscores\/(\d{8}0[A-Z]{3})\.html/g)].map(
      (m2) => m2[1],
    );
    const unique = [...new Set(slugs)];
    console.error(
      `404 on ${row.gameId} (${slug}); date index slugs: ${unique.join(',')}`,
    );
    // Try away code if present
    for (const cand of unique) {
      await sleep(3300);
      const tryUrl = `https://www.basketball-reference.com/boxscores/${cand}.html`;
      const tryRes = await fetch(tryUrl, { headers });
      const tryHtml = await tryRes.text();
      if (
        tryRes.status === 200 &&
        tryHtml.includes(String(row.sides[0]?.teamPts ?? ''))
      ) {
        res = tryRes;
        html = tryHtml;
        slug = cand;
        url = tryUrl;
        break;
      }
    }
  }

  const retrievedAt = new Date().toISOString();
  const sha256 = createHash('sha256').update(html).digest('hex');
  writeFileSync(
    metaPath,
    JSON.stringify(
      {
        gameId: row.gameId,
        season: row.season,
        scope: row.scope,
        date: row.date,
        matchup: row.matchup,
        slug,
        url,
        status: res.status,
        retrievedAt,
        sha256,
        bytes: Buffer.byteLength(html),
      },
      null,
      2,
    ),
  );
  if (res.status === 200) {
    writeFileSync(htmlPath, html);
    fetched++;
  } else {
    failed++;
    console.error(`FAILED ${row.gameId} (${slug}): HTTP ${res.status}`);
  }

  if ((i + 1) % 10 === 0 || i + 1 === lines.length) {
    console.log(
      `Progress ${i + 1}/${lines.length}: fetched=${fetched}, cached=${cached}, failed=${failed}`,
    );
  }
  await sleep(3300);
}

console.log(
  JSON.stringify({ done: true, total: lines.length, fetched, cached, failed }),
);
