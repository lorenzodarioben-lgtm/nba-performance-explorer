import { readFileSync } from 'node:fs';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ShotQuerySchema,
  type DirectoryTeam,
  type ShotAttempt,
} from '@nba-performance-explorer/contracts';
import { createApp } from '../../app.js';
import { staticTeamDirectoryProvider } from '../teams/team-directory-provider.js';
import { studyRows, testShotProvider } from './shot-fixtures.js';
import { parseShotCsv } from './shot-parser.js';
import type { ShotArchiveProvider } from './shot-provider.js';

let provider: ShotArchiveProvider,
  teams: readonly DirectoryTeam[],
  study: Awaited<ReturnType<typeof studyRows>>;
const csv = readFileSync(new URL('./shot-events.csv', import.meta.url), 'utf8');
const [header, row] = csv.split(/\r?\n/);
const ask = (q: Record<string, string>) => provider.analyze(ShotQuerySchema.parse(q));
const points = (rows: { made: boolean; type: string }[]) =>
  rows.reduce((s, r) => s + (r.made ? (r.type === '3PT' ? 3 : 2) : 0), 0);
/** Every row of a selection, page by page, exactly as a reader would page through it. */
async function everyRow(q: Record<string, string>) {
  const out: ShotAttempt[] = [];
  for (let page = 1; ; page++) {
    const r = await ask({ ...q, pageSize: '200', page: String(page) });
    out.push(...r.shots);
    if (out.length >= r.filteredAttempts || !r.shots.length) return out;
  }
}

describe('the original 2018 playoff study', () => {
  beforeAll(async () => {
    provider = testShotProvider();
    teams = await staticTeamDirectoryProvider.listTeams();
    study = await studyRows();
  });
  it('still holds all 82 games and every original row, unchanged', async () => {
    const r = await ask({});
    expect(r).toMatchObject({
      season: '2017-18',
      scope: 'playoffs',
      sourceFrom: '2018-04-14',
      sourceTo: '2018-06-08',
      sourceGames: 82,
      filteredAttempts: 13816,
    });
    const table = provider.events.shots('2017-18');
    const served = new Map<string, ReturnType<typeof table.row>>();
    for (let i = 0; i < table.count; i++) {
      const s = table.row(i);
      if (s.gameId.startsWith('004')) served.set(`nba:${s.gameId}:${s.eventId}`, s);
    }
    expect(study).toHaveLength(13816);
    expect(served.size).toBe(13816);
    const changed = study.filter((s) => {
      const a = served.get(`${s.gameId}:${s.eventId}`);
      return (
        !a ||
        String(a.playerId) !== s.playerId ||
        a.made !== s.made ||
        a.three !== (s.type === '3PT') ||
        a.x !== s.x ||
        a.y !== s.y ||
        a.zone !== s.zone ||
        a.distance !== s.distanceFeet ||
        a.period !== s.period
      );
    });
    expect(changed).toEqual([]);
    expect((await provider.directory('2017-18', 'playoffs')).players).toHaveLength(203);
    expect((await provider.directory('2017-18', 'playoffs')).teams).toHaveLength(16);
  });
  it('serves NBA.com’s published league averages, never narrowed by filters', async () => {
    const b = (await ask({})).groups[0]!.baseline!;
    expect([b.games, b.attempts, b.makes]).toEqual([82, 13816, 6294]);
    const zone = (z: string) => b.zones.find((x) => x.zone === z)!;
    expect(zone('Restricted Area')).toMatchObject({ attempts: 4437, makes: 2835 });
    expect(zone('Above the Break 3')).toMatchObject({ attempts: 3756, makes: 1263 });
    expect(zone('Backcourt')).toMatchObject({ attempts: 41, makes: 2 });
    expect(b.zones.reduce((a, z) => a + z.share, 0)).toBeCloseTo(1, 10);
    for (const z of b.zones)
      expect(z.attempts).toBe(study.filter((r) => r.zone === z.zone).length);
    // NBA.com publishes the same totals itself, by zone, area and range.
    const official = JSON.parse(
      readFileSync(new URL('./league-zone-averages.json', import.meta.url), 'utf8'),
    ) as { rows: [string, string, string, number, number][] };
    for (const z of b.zones) {
      const rows = official.rows.filter((r) => r[0] === z.zone);
      expect(
        rows.reduce((s, r) => s + r[3], 0),
        z.zone,
      ).toBe(z.attempts);
      expect(
        rows.reduce((s, r) => s + r[4], 0),
        z.zone,
      ).toBe(z.makes);
    }
    const filtered = await ask({ players: '2544', zone: 'Restricted Area' });
    expect(filtered.groups[0]!.baseline).toEqual(b);
  });
  it('puts offensive corners on the right sides and distances in feet from the basket', () => {
    expect(study.filter((r) => r.zone === 'Left Corner 3').every((r) => r.x! < 0)).toBe(
      true,
    );
    expect(
      study.every((r) => Math.floor(Math.hypot(r.x!, r.y!) / 10) === r.distanceFeet),
    ).toBe(true);
    expect(study.some((r) => r.y! > 417.5)).toBe(true);
  });
  it('rejects duplicate, conflicting and corrupt source rows', () => {
    const one = `${header}\n${row}\n`;
    expect(() => parseShotCsv(`${one}${row}\n`, teams)).toThrow('Duplicate');
    expect(() =>
      parseShotCsv(one.replace(',26,-168,206,', ',26,-168,600,'), teams),
    ).toThrow('scale');
    expect(() => parseShotCsv(one.replace('Missed Shot', 'Made Shot'), teams)).toThrow(
      'Invalid',
    );
    expect(() =>
      parseShotCsv(one.replace('LeBron James', '"Unclosed Fixture Name'), teams),
    ).toThrow();
    expect(() => parseShotCsv(one.replace('GRID_TYPE', 'BAD_COLUMN'), teams)).toThrow(
      'columns',
    );
    const fields = row!.split(',');
    fields[2] = '150';
    fields[21] = '20180416';
    expect(() => parseShotCsv(`${one}${fields.join(',')}\n`, teams)).toThrow(
      'Conflicting',
    );
  });
});

describe('shot questions across seasons', () => {
  beforeAll(() => {
    provider ??= testShotProvider();
  });
  it('offers every season since 1996–97 with its competitions, newest first', () => {
    const seasons = provider.available();
    expect(seasons.at(-1)).toEqual({
      season: '1996-97',
      scopes: ['regular-season', 'playoffs'],
    });
    expect(seasons.map((s) => s.season)).toEqual(
      Array.from({ length: seasons.length }, (_, i) => {
        const y = 1996 + seasons.length - 1 - i;
        return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
      }),
    );
    expect(seasons.find((s) => s.season === '2022-23')!.scopes).toEqual([
      'regular-season',
      'playoffs',
      'play-in',
    ]);
  });
  it('matches Stephen Curry’s official 2015–16 season totals and his own rows', async () => {
    const q = { players: '201939', season: '2015-16', scope: 'regular-season' };
    const g = (await ask(q)).groups[0]!;
    expect([g.makes, g.attempts]).toEqual([805, 1598]);
    const threes = (await ask({ ...q, type: '3PT' })).groups[0]!;
    expect([threes.makes, threes.attempts]).toEqual([402, 886]);
    const rows = await everyRow(q);
    expect(rows).toHaveLength(1598);
    expect(new Set(rows.map((r) => r.id)).size).toBe(1598);
    expect(g.pointsPerAttempt).toBeCloseTo(points(rows) / 1598, 12);
    expect(g.efgPercentage).toBeCloseTo(points(rows) / (2 * 1598), 12);
    expect(g.rim.attempts).toBe(rows.filter((r) => r.position === 'rim').length);
    expect(g.marks!.shots).toHaveLength(
      rows.filter((r) => r.position === 'located').length,
    );
    // Rows run in playing order.
    const order = rows.map(
      (r) =>
        `${r.date}|${r.gameId}|${r.period}|${9999 - r.minutesRemaining * 60 - r.secondsRemaining}`,
    );
    expect([...order].sort()).toEqual(order);
  });
  it('keeps two players, and one player in two seasons, as separate courts', async () => {
    const two = await ask({ players: '2544,201939', pageSize: '1', minAttempts: '1' });
    expect(two.shots).toHaveLength(1);
    expect(two.groups.map((g) => g.playerId)).toEqual(['2544', '201939']);
    expect(two.filteredAttempts).toBe(two.groups.reduce((s, g) => s + g.attempts, 0));
    const lebron = await ask({
      players: '2544',
      season: '2009-10',
      scope: 'regular-season',
      vs: '2544:2012-13:regular-season',
    });
    expect(
      lebron.groups.map((g) => [
        g.season,
        g.makes,
        g.attempts,
        g.teams.map((t) => t.abbreviation).join(),
      ]),
    ).toEqual([
      ['2009-10', 768, 1528, 'CLE'],
      ['2012-13', 765, 1354, 'MIA'],
    ]);
    // Each court is judged against its own season.
    expect(lebron.groups[0]!.baseline).not.toEqual(lebron.groups[1]!.baseline);
  });
  it('counts every filtered attempt once in zones, distances, cells and position groups', async () => {
    for (const q of [
      { players: '201939' },
      { players: '406', season: '2000-01', scope: 'playoffs' },
      { season: '1996-97', scope: 'playoffs' },
      { season: '2022-23', scope: 'play-in' },
    ] as Record<string, string>[]) {
      const g = (await ask({ ...q, minAttempts: '10' })).groups[0]!;
      const total = (list: { attempts: number }[]) =>
        list.reduce((s, x) => s + x.attempts, 0);
      expect(total(g.cells) + g.rim.attempts + g.missingCoordinates).toBe(g.attempts);
      expect(total(g.distances) + g.missingDistance).toBe(g.attempts);
      expect(total(g.zones)).toBeLessThanOrEqual(g.attempts);
      for (const x of [...g.zones, ...g.distances, ...g.cells])
        expect(x.fgPercentage === null).toBe(x.attempts < 10);
    }
  });
  it('profiles distance in three-foot bins from the recorded rows', async () => {
    const rows = study.filter((r) => r.playerId === '201939');
    const g = (await ask({ players: '201939' })).groups[0]!;
    expect(g.distances.map((b) => [b.fromFeet, b.toFeet])).toEqual([
      [0, 2],
      [3, 5],
      [6, 8],
      [9, 11],
      [12, 14],
      [15, 17],
      [18, 20],
      [21, 23],
      [24, 26],
      [27, 29],
      [30, null],
    ]);
    for (const b of g.distances) {
      const inside = rows.filter(
        (r) => r.distanceFeet >= b.fromFeet && r.distanceFeet <= (b.toFeet ?? 999),
      );
      expect(b.attempts).toBe(inside.length);
      expect(b.makes).toBe(inside.filter((r) => r.made).length);
      expect(b.threePointAttempts).toBe(inside.filter((r) => r.type === '3PT').length);
    }
    expect(g.meanDistanceFeet).toBeCloseTo(
      rows.reduce((s, r) => s + r.distanceFeet, 0) / rows.length,
    );
    for (const cell of g.cells) {
      const inCell = rows.filter(
        (r) =>
          Math.floor(r.x! / 50) * 5 === cell.x && Math.floor(r.y! / 50) * 5 === cell.y,
      );
      expect(inCell).toHaveLength(cell.attempts);
      if (cell.attempts >= 10)
        expect(cell.pointsPerAttempt).toBeCloseTo(points(inCell) / cell.attempts);
      else expect(cell.pointsPerAttempt).toBeNull();
    }
  });
  it('applies game, team, type, result, action and date filters together', async () => {
    const rows = study.filter(
      (r) =>
        r.gameId === 'nba:0041700402' &&
        r.team.abbreviation === 'GSW' &&
        r.type === '3PT' &&
        r.made,
    );
    const r = await ask({
      game: 'nba:0041700402',
      team: 'nba:1610612744',
      type: '3PT',
      result: 'made',
      from: '2018-06-01',
      to: '2018-06-08',
      minAttempts: '1000',
    });
    expect(r.filteredAttempts).toBe(rows.length);
    expect(new Set(r.shots.map((s) => s.id))).toEqual(
      new Set(rows.map((s) => `${s.gameId}:${s.eventId}`)),
    );
    expect(r.groups[0]!.fgPercentage).toBeNull();
    const step = await ask({ players: '201939', action: 'Step Back Jump shot' });
    expect(step.filteredAttempts).toBeGreaterThan(0);
    expect(step.shots.every((s) => s.action === 'Step Back Jump shot')).toBe(true);
  });
  it('keeps only attempts with a measured spot inside a court region', async () => {
    const inside = study.filter(
      (r) =>
        r.playerId === '201939' &&
        r.x! >= -80 &&
        r.x! <= 80 &&
        r.y! >= -60 &&
        r.y! <= 80,
    );
    const r = await ask({ players: '201939', region: '-8,-6,8,8', minAttempts: '1' });
    expect(r.region).toEqual({ x1: -8, y1: -6, x2: 8, y2: 8 });
    expect(r.groups[0]).toMatchObject({
      attempts: inside.length,
      makes: inside.filter((s) => s.made).length,
      missingCoordinates: 0,
      rim: { attempts: 0, makes: 0 },
    });
    // Unmeasured layups never enter a region, even one drawn around the basket.
    const shaq = { players: '406', season: '2000-01', scope: 'playoffs' };
    const all = (await ask(shaq)).groups[0]!;
    const paint = (await ask({ ...shaq, region: '-8,-6,8,19' })).groups[0]!;
    expect(all.rim.attempts).toBeGreaterThan(0);
    expect(paint.attempts).toBeLessThanOrEqual(all.attempts - all.rim.attempts);
    for (const bad of ['8,-6,-8,8', '-30,0,0,10', '0,0,10,95', '1,2,3', '0,0,10,x'])
      expect(ShotQuerySchema.safeParse({ region: bad }).success, bad).toBe(false);
  });
  it('never gives coordinates to an attempt without a measured spot', async () => {
    const rows = await everyRow({
      players: '406',
      season: '2000-01',
      scope: 'playoffs',
    });
    expect(rows).toHaveLength(344);
    const unmeasured = rows.filter((r) => r.position !== 'located');
    expect(unmeasured.length).toBeGreaterThan(0);
    expect(unmeasured.every((r) => r.x === null && r.y === null)).toBe(true);
  });
});

describe('shot routes', () => {
  const app = () => createApp(undefined, { shotArchiveProvider: provider });
  it('rejects malformed, repeated and contradictory filters', async () => {
    for (const query of [
      'season=2015-17',
      'scope=summer-league',
      'players=2544,2544',
      'players=2544&players=201939',
      'minDistance=30&maxDistance=2',
      'from=2018-05-01&to=2018-04-01',
      'pageSize=201',
      'zone=fake',
      'game=0041700402',
      'game=nba:41700402',
      'vs=2544:2012-13:regular-season',
      'players=2544&team=nba:1610612739&vs=2544:2012-13:regular-season',
      'colour=red',
    ])
      expect((await request(app()).get(`/api/shots?${query}`)).status, query).toBe(400);
  });
  it('says plainly when a selection does not exist, and never swaps in another', async () => {
    const missing = async (q: string) => {
      const r = await request(app()).get(`/api/shots?${q}`);
      expect(r.status, q).toBe(404);
      return r.body.error.message as string;
    };
    expect(await missing('players=999')).toContain('no recorded field-goal attempt');
    expect(await missing('season=2018-19&scope=play-in')).toContain('No play-in');
    expect(await missing('season=1995-96&scope=regular-season')).toContain(
      'begin with 1996–97',
    );
    expect(await missing('season=2098-99&scope=regular-season')).toContain('2098–99');
    expect(
      await missing('season=2015-16&scope=regular-season&game=nba:0041700402'),
    ).toContain('another season');
  });
  it('opens a link that names only a game in that game’s own season', async () => {
    const r = await request(app()).get('/api/shots?game=nba:0020500591&players=977');
    expect(r.body).toMatchObject({ season: '2005-06', scope: 'regular-season' });
    expect(r.body.groups[0]).toMatchObject({ makes: 28, attempts: 46 });
  });
  it('answers with its source, and reports a missing archive as unavailable', async () => {
    expect((await request(createApp()).get('/api/shots')).status).toBe(503);
    expect((await request(app()).post('/api/shots')).status).toBe(405);
    const r = await request(app()).get('/api/shots?players=201939&type=3PT&pageSize=5');
    expect(r.status).toBe(200);
    expect(r.body.provenance.source).toBe('kaggle-nba-stats');
    expect(r.body.source.licence).toContain('CC0');
    expect(r.body.shots).toHaveLength(5);
    const other = await request(app()).get(
      '/api/shots?players=201939&season=2015-16&scope=regular-season',
    );
    expect(other.body.provenance.source).toBe('nba-stats');
    expect(other.body.source.title).toBe('NBA.com shot charts, 2015–16');
  });
  it('lists the seasons a player shot in, with the same totals as the chart', async () => {
    const r = await request(app()).get('/api/shots/players/977');
    expect(r.status).toBe(200);
    expect(r.body.seasons[0]).toMatchObject({ season: '2015-16' });
    for (const s of r.body.seasons.slice(-4)) {
      const g = await ask({ players: '977', season: s.season, scope: s.scope });
      expect(g.filteredAttempts).toBe(s.attempts);
    }
    expect(
      (await request(app()).get('/api/shots/players/999999999')).body.seasons,
    ).toEqual([]);
    expect((await request(app()).get('/api/shots/players/abc')).status).toBe(400);
    expect((await request(app()).get('/api/shots/players/977?x=1')).status).toBe(400);
  });
  it('exports the whole selection, ready for a spreadsheet', async () => {
    const r = await request(app()).get(
      '/api/shots/export?players=201939&season=2015-16&scope=regular-season&type=3PT',
    );
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    const lines = r.text
      .replace(/^\uFEFF/, '')
      .trimEnd()
      .split(/\r?\n/);
    const at = lines.findIndex((l) => l.startsWith('"Shot ID"'));
    expect(at).toBeGreaterThan(0);
    expect(lines.length - at - 1).toBe(886);
    expect(lines.every((l) => !/(^|,)"[=+@-]/.test(l.replace(/"-?\d+"/g, '""')))).toBe(
      true,
    );
    const tooMany = await request(app()).get(
      '/api/shots/export?season=2015-16&scope=regular-season',
    );
    expect(tooMany.status).toBe(422);
    expect(tooMany.body.error.message).toMatch(/25,000/);
  });
});
