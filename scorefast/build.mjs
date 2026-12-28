import {
  readFileSync as read,
  writeFileSync as write,
  cpSync,
  rmSync,
  mkdirSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';

const root = import.meta.dirname;
const repoRoot = resolve(root, '..');
const { build } = await import(
  pathToFileURL(
    createRequire(resolve(repoRoot, 'frontend/package.json')).resolve('vite'),
  ).href
);

const directoryJson = read(join(root, 'directory.json'), 'utf8');
const standingsJson = read(join(root, 'standings.json'), 'utf8');
const dayRangeJson = read(join(root, 'archive-bounds.json'), 'utf8');

process.chdir(join(repoRoot, 'frontend'));
await build({
  mode: 'preview6c',
  define: {
    'import.meta.env.VITE_DIRECTORY': JSON.stringify(directoryJson),
    'import.meta.env.VITE_SAVED_RECORDS': JSON.stringify(standingsJson),
    'import.meta.env.VITE_DAY_RANGE': JSON.stringify(dayRangeJson),
  },
  logLevel: 'error',
  build: {
    outDir: join(root, 'built'),
    emptyOutDir: true,
    copyPublicDir: false,
    manifest: true,
  },
});

process.chdir(root);
const manifest = JSON.parse(read('built/.vite/manifest.json', 'utf8'));
const routes = {
  '/players': 'PlayersLanding',
  '/players/:playerId': 'PlayerHubLayout PlayerProfilePage',
  '/players/:playerId/records': 'PlayerHubLayout LeaguePlayerRoom',
  '/players/:playerId/insights': 'PlayerHubLayout PlayerInsightsPage',
  '/players/:playerId/games': 'PlayerHubLayout GameResearchPage',
  '/players/:playerId/career': 'PlayerHubLayout CareerResearchPage',
  '/players/:playerId/shooting': 'PlayerHubLayout ShootingResearchPage',
  '/players/:playerId/archive': 'PlayerHubLayout RecordedSeasonRoom',
  '/explore': 'ExplorerPage',
  '/teams': 'TeamsPage',
  '/teams/:teamId/season': 'TeamSeasonPage',
  '/history': 'HistoryPage',
  '/games': 'LeagueGamesPage',
  '/games/:gameId': 'LeagueGamePage',
  '/games/recorded': 'GamesArchivePage',
  '/games/bracket': 'PlayoffBracketPage',
  '/games/shooting': 'ShotBoxPage',
  '/labs': 'LabsLanding',
  '/discover': 'DiscoverPage',
  '/standings': 'LeagueStandingsPage',
  '/standings/race': 'StandingsRacePage',
  '/history/eras': 'LeagueErasPage',
  '/history/champions': 'LeagueHonoursPage',
  '/history/record-book': 'LeagueRecordBookPage',
  '/leaders': 'LeagueLeadersPage',
  '/leaders/movement': 'LeagueMovementPage',
  '/leaders/teams': 'LeagueTeamRankingsPage',
  '/lab/workbench': 'WorkbenchPage',
  '/lab/shots': 'ShotArchivePage',
  '/lab/analytics': 'AnalyticsLabPage',
  '/compare/recorded': 'ComparisonStudioPage',
  '/lab/compare': 'ComparisonLabPage',
  '/predictions': 'Predictions',
  '/predictions/season': 'Predictions',
  '/predictions/playoffs': 'Predictions Bracket',
  '/predictions/what-if': 'Predictions Scenarios',
  '/predictions/record': 'Predictions Evidence',
  '/predictions/games': 'Predictions Games',
};

const base = new Set();
function add(item, set) {
  if (!item || set.has(item.file) || (base !== set && base.has(item.file))) return;
  set.add(item.file);
  for (const file of item.css || []) set.add(file);
  for (const k of item.imports || []) add(manifest[k], set);
}
add(manifest['index.html'], base);
for (const [path, names] of Object.entries(routes)) {
  const files = new Set();
  for (const name of names.split(' ')) {
    const item = Object.values(manifest).find((x) => x.name === name);
    if (!item) throw Error('Missing manifest chunk: ' + name);
    add(item, files);
  }
  routes[path] = [...files];
}

const script = read('start.js', 'utf8')
  .replace('__ROUTE_FILES__', JSON.stringify(routes))
  .replace('__DAY_RANGE__', dayRangeJson.trim());
if (
  script.includes('__ROUTE_FILES__') ||
  script.includes('__DAY_RANGE__') ||
  !script.includes('Predictions-')
)
  throw Error('missing route dependencies');
new Function(script);

const html = read('built/index.html', 'utf8').replace(
  '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
  (s) => s + '\n<script>' + script + '</script>',
);

// Sync frontend static assets (fonts, images, icons) and built hashed assets into public/
// while preserving score-days/ and edge-data/.
mkdirSync('public', { recursive: true });
cpSync(join(repoRoot, 'frontend/public'), 'public', { recursive: true });
rmSync('public/assets', { recursive: true, force: true });
cpSync('built/assets', 'public/assets', { recursive: true });
write('public/index.html', html);

// Aggressive CDN & browser caching for immutable hashed assets, fonts, images, and versioned score-days.
const headers = `/assets/*
  Cache-Control: public, max-age=31536000, immutable
/fonts/*
  Cache-Control: public, max-age=31536000, immutable
/images/*
  Cache-Control: public, max-age=31536000, immutable
/score-days/*
  Cache-Control: public, max-age=31536000, immutable
/favicon.svg
  Cache-Control: public, max-age=604800
/apple-touch-icon.png
  Cache-Control: public, max-age=604800
/icon-192.png
  Cache-Control: public, max-age=604800
/icon-512.png
  Cache-Control: public, max-age=604800
/og-image.jpg
  Cache-Control: public, max-age=604800
/site.webmanifest
  Cache-Control: public, max-age=86400
/index.html
  Cache-Control: no-cache
`;
write('public/_headers', headers);

console.log('Preview built', {
  htmlBytes: html.length,
  routeCount: Object.keys(routes).length,
  teamsFiles: routes['/teams'],
  gamesFiles: routes['/games'],
});
