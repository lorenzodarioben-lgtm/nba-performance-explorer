// Writes what was known about one game at one moment, from the journals alone.
//   npm run known-at -- --game 0022600012 --at 2026-12-25T21:15:00Z [--basis published] [--dir <folder>]
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { KnownAtQuerySchema } from '@nba-performance-explorer/contracts';
import { currentDirectory } from '../features/current/current-dir.js';
import { CurrentStore } from '../features/current/current-store.js';
import { knownAt } from '../features/current/known-at.js';

const { values } = parseArgs({
  options: {
    dir: { type: 'string' },
    game: { type: 'string' },
    at: { type: 'string' },
    basis: { type: 'string', default: 'observed' },
  },
});
const dir = values.dir ? resolve(values.dir) : currentDirectory();
const game = /^(?:nba:)?(00[1-6]\d{7})$/.exec(values.game ?? '')?.[1];
const query = KnownAtQuerySchema.safeParse({ at: values.at, basis: values.basis });
if (!dir || !existsSync(join(dir, 'state.json')) || !game || !query.success) {
  console.error(
    'Usage: known-at --game <NBA game ID> --at <ISO time with offset> [--basis observed|published] [--dir <folder>]',
  );
  process.exit(2);
}
if (Date.parse(query.data.at) > Date.now()) {
  console.error('That moment has not come yet, so its answer could still change.');
  process.exit(2);
}
const answer = knownAt(new CurrentStore(dir), game, query.data.at, query.data.basis);
if (!answer) {
  console.error('Nothing about that game had been recorded by then.');
  process.exit(1);
}
console.log(JSON.stringify(answer, null, 2));
