import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
const files = {};
for (const base of ['frontend/dist', 'backend/dist', 'packages/contracts/dist', 'ml']) {
  for (const rel of fs.readdirSync(base, { recursive: true }).sort()) {
    const path = join(base, rel).replaceAll('\\', '/');
    if (path.includes('__pycache__') || !fs.statSync(path).isFile()) continue;
    if (/(\.joblib|\.pem|\.key|\.env|\/work\/)/.test(path)) throw Error(path);
    const raw = fs.readFileSync(path);
    files[path] = [raw.length, createHash('sha256').update(raw).digest('hex')];
  }
}
const base = 'backend/dist/features/event-archive/data/';
const idx = JSON.parse(fs.readFileSync(base + 'index.json'));
function check(file, meta) {
  if (meta && files[base + file]?.[1] !== meta.sha256)
    throw Error('Missing or damaged archive ' + file);
}
check('players.index', idx.players);
for (const row of idx.seasons)
  for (const k of ['shots', 'plays', 'stints']) check(row.season + '.' + k, row[k]);
const manifest = JSON.stringify(files, null, 1);
if (process.argv[2] === 'seal') fs.writeFileSync('assets.json', manifest);
else if (fs.readFileSync('assets.json', 'utf8') !== manifest)
  throw Error('Incomplete release. Restore image.');
console.log(Object.keys(files).length, 'runtime assets verified');
