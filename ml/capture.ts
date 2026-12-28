import * as fs from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { CurrentStore } from '../backend/src/features/current/current-store';
import { knownAt } from '../backend/src/features/current/known-at';
import {
  reportFile,
  parseInjuryReport,
} from '../backend/src/features/current/injury-report';
const base = 'test-results/preview-current/',
  out = 'ml/work/';
const read = (p: string) => fs.readFileSync(p, 'utf8');
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const pointer = read(base + 'active.json'),
  slot = JSON.parse(pointer)[0];
assert(/^season-[\w-]+$/.test(slot));
fs.mkdirSync(out, { recursive: true });
export const copy = fs.mkdtempSync(out + 'capture-') + '/';
for (const f of ['index.json', '2026-27.games.json.gz', '2026-27.summary.json.gz'])
  fs.copyFileSync(base + slot + '/' + f, copy + f);
const journals = () =>
  fs
    .readdirSync(base + 'current', { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.jsonl') || f === 'state.json')
    .sort();
const files = journals(),
  fingerprints: Record<string, string> = {};
for (const f of files) {
  fs.mkdirSync(resolve(copy, 'current', f, '..'), { recursive: true });
  const b = fs.readFileSync(base + 'current/' + f);
  fingerprints[f] = hash(b);
  fs.writeFileSync(copy + 'current/' + f, b);
}
assert.equal(pointer, read(base + 'active.json'));
assert.equal(read(base + slot + '/index.json'), read(copy + 'index.json'));
assert.deepEqual(files, journals());
for (const f of files)
  assert.equal(fingerprints[f], hash(fs.readFileSync(base + 'current/' + f)));
const live = process.argv[2] === '--live';
const at = live && process.argv[4] ? process.argv[4] : new Date().toISOString();
const store = new CurrentStore(copy + 'current');
store.sync();
assert(!store.state.replay);
const ids = new Set<string>(
  read(copy + 'current/schedule-2026-27.jsonl')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l).id),
);
const fixtures = (live ? [process.argv[3]!] : [...ids])
  .map((id) => knownAt(store, id, at))
  .filter(
    (g) =>
      g?.schedule?.state === 'scheduled' &&
      g.schedule.startTimeUtc &&
      Date.parse(g.schedule.startTimeUtc) > Date.parse(at),
  );
const reports = [];
if (!live && fs.existsSync(out + 'pdf'))
  for (const f of fs.readdirSync(out + 'pdf').sort()) {
    const file = reportFile(f.replace('.pdf', ''))!;
    const bytes = fs.readFileSync(out + 'pdf/' + f);
    try {
      const report = parseInjuryReport(bytes);
      assert.equal(report.publishedAt, file.publishedAt);
      reports.push({
        ...report,
        url: file.url,
        sha256: hash(bytes),
        retrieved: fs.statSync(out + 'pdf/' + f).mtime.toISOString(),
      });
    } catch (e) {
      console.warn(f, String(e));
    }
  }
if (!live) console.log(at, fixtures.length, reports.length);
export const capture = {
  at,
  slot,
  fingerprints,
  fixtures,
  reports,
  feeds: store.state.feeds,
};
if (live) {
  const latest = store.scheduleHistory(process.argv[3]!).at(-1);
  assert(
    latest?.st === 'scheduled' && latest.tip && Date.parse(latest.tip) > Date.now(),
    'No longer scheduled',
  );
  const entry = JSON.parse(read(copy + 'index.json')).seasons.at(-1);
  for (const k of ['games', 'summary'])
    assert.equal(
      hash(fs.readFileSync(copy + '2026-27.' + k + '.json.gz')),
      entry[k + 'Sha256'],
    );
  console.log(JSON.stringify({ ...capture, entry }));
}
