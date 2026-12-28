// Plays a made-up day through the real ingestion code into a folder of its own, so the pages can
// be watched reacting. Rosters and the schedule start as a copy of a real folder; everything
// after that is invented, and every page says it is a replay.
//   npx tsx src/scripts/replay-current.ts --from <real folder> --dir <new folder> --step start
//   ... --step questionable | out | projected | confirmed | trade | stale | newcomer | moved
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CurrentStore } from '../features/current/current-store.js';
import { addDays, easternDate } from '../features/current/eastern-time.js';
import {
  ingestLineups,
  ingestMoves,
  ingestPlayers,
  ingestReport,
} from '../features/current/ingest.js';
import type { ReportRow } from '../features/current/injury-report.js';
import type { FeedMove, IndexedPlayer } from '../features/current/nba-feeds.js';
import { currentTeamRef, teamIdByCode } from '../features/current/team-names.js';
import { withRefreshLock } from '../features/league/league-refresh-lock.js';

const { values } = parseArgs({
  options: {
    from: { type: 'string' },
    dir: { type: 'string' },
    step: { type: 'string', default: 'start' },
  },
});
if (!values.dir) throw new Error('Give a folder: --dir <new folder>.');
const dir = resolve(values.dir);
const NAME = 'Replay of an invented game day';

if (values.step === 'start') {
  if (!values.from) throw new Error('Give a real folder to copy: --from <folder>.');
  const from = resolve(values.from);
  if (!relative(from, dir) || existsSync(join(dir, 'state.json')))
    throw new Error('The replay needs a new folder of its own.');
  mkdirSync(join(dir, 'games'), { recursive: true });
  for (const f of readdirSync(from))
    if (/^(roster|schedule-[\d-]+)\.jsonl$|^players\.json$/.test(f))
      copyFileSync(join(from, f), join(dir, f));
  if (existsSync(join(from, 'photos')))
    cpSync(join(from, 'photos'), join(dir, 'photos'), { recursive: true });
  const state = JSON.parse(readFileSync(join(from, 'state.json'), 'utf8')) as object;
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ ...state, replay: NAME }));
}

await withRefreshLock(dir, () => {
  const store = new CurrentStore(dir);
  if (store.state.replay !== NAME) throw new Error('That folder is not a replay.');
  const now = Date.now();
  const LAL = teamIdByCode('LAL')!;
  const DAL = teamIdByCode('DAL')!;
  const game = [...store.schedule.values()]
    .filter((g) => (g.home === LAL || g.away === LAL) && g.st === 'scheduled')
    .filter((g) => g.tip && Date.parse(g.tip) > now)
    .sort((a, b) => a.tip!.localeCompare(b.tip!))[0]!;
  const lakers = store
    .roster(LAL)
    .sort(
      (a, b) =>
        (store.profiles.get(b.id)?.points ?? 0) -
        (store.profiles.get(a.id)?.points ?? 0),
    );
  const star = [...store.members.values()].find((m) => m.id === 1629029)!;
  const five = [star, ...lakers.filter((p) => p.id !== star.id)].slice(0, 5);
  const sixth = lakers.find((p) => !five.includes(p) && !p.two)!;
  const printed = (name: string) => {
    const [first, ...last] = name.split(' ');
    return `${last.join(' ')}, ${first}`;
  };
  const other = game.home === LAL ? game.away : game.home;
  const report = (rows: ReportRow[]) => {
    const publishedAt = new Date(now).toISOString();
    const matchup = `${currentTeamRef(game.away).abbreviation}@${currentTeamRef(game.home).abbreviation}`;
    const team = { date: game.date, matchup, submitted: true };
    return ingestReport(
      store,
      {
        publishedAt,
        teams: [
          { ...team, teamId: LAL, rows },
          { ...team, teamId: other, rows: [] },
        ],
      },
      { revision: `Replay-${publishedAt}`, sha: publishedAt },
      now,
    ).changed;
  };
  const listed = (status: ReportRow['status'], reason: string): ReportRow[] => [
    { name: printed(star.name), status, reason },
    {
      name: printed(lakers.at(-1)!.name),
      status: 'out',
      reason: 'G League - Two-Way',
    },
  ];
  const lineup = (state: 'projected' | 'confirmed', players: typeof five) =>
    ingestLineups(
      store,
      [
        {
          gameId: game.id,
          teamId: LAL,
          state,
          stampedAt: new Date(
            Math.max(now, Date.parse(game.tip!) - 30 * 60_000),
          ).toISOString(),
          five: players.map((p, i) => ({
            id: p.id,
            name: p.name,
            spot: ['PG', 'SG', 'SF', 'PF', 'C'][i]!,
          })),
          off: state === 'confirmed' ? [{ id: star.id, name: star.name }] : [],
        },
      ],
      game.date,
      now,
    );
  const today = easternDate(now);
  const trade: FeedMove = {
    id: `${today}:Trade-Replay`,
    date: today,
    type: 'trade',
    order: 0,
    teams: [DAL, LAL],
    lines: [
      `Dallas Mavericks received ${star.name} from Los Angeles Lakers.`,
      `Los Angeles Lakers received Cooper Flagg from Dallas Mavericks.`,
    ],
    players: [
      { id: star.id, name: star.name, from: LAL, to: DAL },
      ...[...store.members.values()]
        .filter((m) => m.name === 'Cooper Flagg')
        .map((m) => ({ id: m.id, name: m.name, from: DAL, to: LAL })),
    ],
  };
  const asListed = (): IndexedPlayer[] =>
    [...store.members.values()].map((m) => ({
      ...(store.profiles.get(m.id) ?? {
        id: m.id,
        name: m.name,
        first: m.name.split(' ')[0]!,
        last: m.name.split(' ').slice(1).join(' '),
        height: null,
        weight: null,
        country: null,
        draft: null,
        fromYear: null,
        points: 0,
      }),
      team: m.team,
      jersey: m.jersey,
      position: m.pos,
      twoWay: m.two,
    }));
  const steps: Record<string, () => unknown> = {
    start: () => 'ready',
    questionable: () =>
      report(listed('questionable', 'Injury/Illness - Left Ankle; Soreness')),
    projected: () => lineup('projected', five),
    out: () => report(listed('out', 'Injury/Illness - Left Ankle; Soreness')),
    confirmed: () => lineup('confirmed', [sixth, ...five.slice(1)]),
    // The same answer twice, as a real feed gives it.
    trade: () => [
      ingestMoves(store, [trade], now).length,
      ingestMoves(store, [trade], now).length,
    ],
    // The full list still shows both players where they were.
    stale: () =>
      ingestPlayers(
        store,
        asListed().map((p) => {
          const back = trade.players.find((x) => x.id === p.id);
          return back ? { ...p, team: back.from } : p;
        }),
        now,
      ),
    newcomer: () =>
      ingestPlayers(
        store,
        [
          ...asListed(),
          {
            id: 9990001,
            name: 'Replay Newcomer',
            first: 'Replay',
            last: 'Newcomer',
            team: LAL,
            jersey: '99',
            position: 'G',
            twoWay: false,
            height: '6-5',
            weight: '205',
            country: 'Australia',
            draft: null,
            fromYear: '2026',
            points: 0,
          },
        ],
        now,
      ),
    moved: () =>
      store.appendSchedule([
        {
          id: game.id,
          at: new Date(now).toISOString(),
          st: 'scheduled',
          home: game.home,
          away: game.away,
          date: addDays(game.date, 1),
          tip: new Date(Date.parse(game.tip!) + 24 * 3600_000).toISOString(),
        },
      ]),
  };
  const step = steps[values.step];
  if (!step) throw new Error(`Unknown step. Use ${Object.keys(steps).join(', ')}.`);
  console.log(`${values.step} (${game.id}):`, step());
});
