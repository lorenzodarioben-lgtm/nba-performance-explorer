// Brings a small sample of past injury reports into a staging folder of its own, for looking at
// what was publicly known before old games. It never writes to the folder the app serves.
// Everything it adds is marked with the real time of import, so a cutoff question only sees it
// under the "published" basis, labelled reconstructed.
//   npm run import:reports -- --date 2026-12-23 --times 1:00PM,6:00PM --dir <staging folder>
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createSourceFetch, SourceError } from '../features/current/current-http.js';
import { currentDirectory } from '../features/current/current-dir.js';
import { CurrentStore } from '../features/current/current-store.js';
import { easternDate } from '../features/current/eastern-time.js';
import {
  ingestPlayers,
  ingestReport,
  ingestSchedule,
} from '../features/current/ingest.js';
import { parseInjuryReport, reportFile } from '../features/current/injury-report.js';
import { readPlayerIndex, URLS, JSON_REQUEST } from '../features/current/nba-feeds.js';
import { NbaLiveClient } from '../features/league/league-live.js';
import { withRefreshLock } from '../features/league/league-refresh-lock.js';

const MAX_REPORTS = 12;
const STAGING = 'Past reports, imported after the fact';
const fail = (message: string): never => {
  console.error(message);
  process.exit(2);
};
const { values } = parseArgs({
  options: {
    dir: { type: 'string' },
    date: { type: 'string' },
    times: { type: 'string' },
  },
});
const date = values.date ?? '';
if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > easternDate(Date.now()))
  fail('Give a past date: --date YYYY-MM-DD.');
const times = (values.times ?? '1:00PM,5:30PM').split(',').map((t) => {
  const m = /^(\d{1,2}):(00|15|30|45)(AM|PM)$/i.exec(t.trim());
  if (!m) return fail(`Times are quarter hours, Eastern, such as 5:30PM; got ${t}.`);
  return `${m[1]!.padStart(2, '0')}_${m[2]}${m[3]!.toUpperCase()}`;
});
if (times.length > MAX_REPORTS) fail(`At most ${MAX_REPORTS} reports a run.`);
if (!values.dir) fail('Give a staging folder: --dir <folder>.');
const dir = resolve(values.dir!);
const served = currentDirectory();
if (served && !relative(served, dir))
  fail('That is the folder the app serves. Use another.');
if (
  existsSync(join(dir, 'state.json')) &&
  new CurrentStore(dir).state.replay !== STAGING
)
  fail('That folder holds something other than imported reports. Use another.');

mkdirSync(dir, { recursive: true });
await withRefreshLock(dir, async () => {
  const store = new CurrentStore(dir);
  const fetch = createSourceFetch();
  store.writeState({ replay: STAGING });
  if (!store.members.size) {
    const live = new NbaLiveClient({ timeoutMs: 30_000 });
    ingestSchedule(store, (await live.schedule()).value, Date.now());
    const season = store.state.season!;
    const got = await fetch(URLS.players(season), JSON_REQUEST);
    ingestPlayers(store, readPlayerIndex(got.body!, season), Date.now());
  }
  for (const time of times) {
    const file = reportFile(`Injury-Report_${date}_${time}`)!;
    if (store.reports.has(file.revision)) {
      console.log(`${file.revision}: already imported`);
      continue;
    }
    try {
      const got = await fetch(file.url, { types: /pdf/i, maxBytes: 3_000_000 });
      const report = parseInjuryReport(got.body!);
      // A file is only evidence for its own time: one stamped otherwise, or published later than
      // its name says, may carry what was not yet known.
      const drift = Date.parse(report.publishedAt) - Date.parse(file.publishedAt);
      const written = got.lastModified ? Date.parse(got.lastModified) : 0;
      if (Math.abs(drift) > 5 * 60_000)
        throw new Error('stamped with another time than its name');
      if (written - Date.parse(file.publishedAt) > 2 * 3600_000)
        throw new Error('changed on the server more than two hours after its time');
      const sha = createHash('sha256').update(got.body!).digest('hex').slice(0, 16);
      const r = ingestReport(
        store,
        report,
        { revision: file.revision, sha },
        Date.now(),
        true,
      );
      console.log(
        `${file.revision}: ${report.teams.length} teams, ${r.rows} players, ${r.changed} changes` +
          (r.unmatched.length ? `; unmatched: ${r.unmatched.join('; ')}` : ''),
      );
    } catch (error) {
      const why =
        error instanceof SourceError && error.absent
          ? 'not published'
          : error instanceof Error
            ? error.message
            : 'unknown reason';
      console.log(`${file.revision}: skipped, ${why}`);
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
});
