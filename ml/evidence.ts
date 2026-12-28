import { CurrentStore } from '../backend/src/features/current/current-store';
import { knownAt } from '../backend/src/features/current/known-at';
import {
  parseInjuryReport,
  reportFile,
} from '../backend/src/features/current/injury-report';
import * as fs from 'node:fs';
import { createHash } from 'node:crypto';
const dir = process.argv[2]!;
if (dir === 'pdf') {
  const root = 'ml/work/5b/pdf/';
  console.log(
    JSON.stringify(
      fs
        .readdirSync(root)
        .filter((f) => f.endsWith('.pdf'))
        .map((f) => {
          const file = reportFile(f.slice(0, -4))!;
          const bytes = fs.readFileSync(root + f);
          const report = parseInjuryReport(bytes);
          if (report.publishedAt !== file.publishedAt) throw Error('report mismatch');
          return {
            ...report,
            url: file.url,
            sha256: createHash('sha256').update(bytes).digest('hex'),
            retrieved: fs.statSync(root + f).mtime.toISOString(),
          };
        }),
    ),
  );
} else {
  const store = new CurrentStore(dir);
  store.sync();
  if (store.state.replay) throw Error('replay source');
  const at = process.argv[3]!;
  const rows = [...store.schedule.values()]
    .filter((g) => g.tip && g.tip > at && g.st === 'scheduled' && /^00[245]/.test(g.id))
    .map((g) => {
      const f = knownAt(store, g.id, at)!;
      const unmatched = [g.home, g.away].some((team) => {
        const last = store
          .gameLines(g.id)
          .filter(
            (l) =>
              l.t === 'report' &&
              l.team === team &&
              l.day === g.date &&
              l.at <= at &&
              l.pub <= at,
          )
          .at(-1);
        return last?.t === 'report' && last.unmatched > 0;
      });
      return { ...f, unmatched };
    });
  console.log(JSON.stringify(rows));
}
