import {
  readFileSync as read,
  readdirSync,
  statSync,
  writeFileSync as write,
  existsSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { readPdfPages } from '../backend/build/features/current/injury-pdf.js';
import {
  reportFile,
  parseInjuryReport,
} from '../backend/build/features/current/injury-report.js';
import { easternInstant } from '../backend/build/features/current/eastern-time.js';
import { StintTable } from '../backend/build/features/event-archive/stint-table.js';
import { readMoves } from '../backend/build/features/current/nba-feeds.js';
const sha = (b) => createHash('sha256').update(b).digest('hex');
const dest = 'ml/work/5d/';
if (process.argv[2] === 'stints') {
  const root = 'backend/src/features/event-archive/data/';
  for (const item of JSON.parse(read(root + 'index.json')).seasons.filter(
    (x) => x.season >= '2021' && x.season < '2026',
  )) {
    const path = dest + item.season + '.stints.gz';
    if (existsSync(path)) continue;
    const raw = read(root + item.season + '.stints');
    if (sha(raw) !== item.stints.sha256) throw Error('digest');
    const t = new StintTable(raw);
    const kept = Object.fromEntries(
      t.header.games
        .filter((g) => g[0].startsWith('002'))
        .map((g) => [g[0], { meta: g, rows: [] }]),
    );
    for (const s of t.stints) {
      kept[s.gameId]?.rows.push([
        s.period,
        s.start,
        s.tenths,
        s.homePoints,
        s.awayPoints,
        s.homePossessions,
        s.awayPossessions,
        ...s.home,
        ...s.away,
      ]);
    }
    write(path, gzipSync(JSON.stringify({ sha: item.stints.sha256, kept })));
    console.log(item.season, Object.keys(kept).length, t.stints.length);
  }
} else {
  if (existsSync(dest + 'moves.raw'))
    write(
      dest + 'moves.json',
      JSON.stringify(readMoves(read(dest + 'moves.raw'), '2021-07-01')),
    );
  const reports = [],
    failures = [];
  for (const dir of ['pdf', '5b/pdf', '5d/pdf']) {
    for (const f of readdirSync('ml/work/' + dir).filter((f) => f.endsWith('.pdf'))) {
      const path = 'ml/work/' + dir + '/' + f,
        bytes = read(path);
      try {
        const file = reportFile(f.slice(0, -4)),
          r = parseInjuryReport(bytes);
        if (!file || file.publishedAt !== r.publishedAt) throw Error('header mismatch');
        let day = '',
          time = '';
        const tips = {};
        for (const page of readPdfPages(bytes)) {
          for (const { text } of page.cells
            .slice()
            .sort((a, b) => a.y - b.y || a.x - b.x)) {
            if (/^\d\d\/\d\d\/\d{4}$/.test(text)) {
              day = text.slice(6) + '-' + text.slice(0, 2) + '-' + text.slice(3, 5);
              time = '';
            }
            const m = /^(\d\d):(\d\d) \(ET\)$/.exec(text);
            if (m) time = String((Number(m[1]) % 12) + 12) + ':' + m[2];
            if (/^[A-Z]{3}@[A-Z]{3}$/.test(text) && day && time)
              tips[day + text] = new Date(
                easternInstant(day + 'T' + time),
              ).toISOString();
          }
        }
        reports.push({
          ...file,
          ...r,
          tips,
          original: dir !== '5d/pdf',
          sha: sha(bytes),
          retrieved: statSync(path).mtime.toISOString(),
        });
      } catch (e) {
        failures.push([f, e.message]);
      }
    }
  }
  write(dest + 'reports.json', JSON.stringify({ reports, failures }));
  console.log(reports.length, failures);
}
