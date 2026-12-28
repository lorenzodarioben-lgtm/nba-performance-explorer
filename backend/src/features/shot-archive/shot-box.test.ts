import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../app.js';
import type { ShotArchiveProvider } from './shot-provider.js';
import { testShotProvider } from './shot-fixtures.js';

let provider: ShotArchiveProvider;
describe('game shooting tables', () => {
  beforeAll(() => {
    provider = testShotProvider();
  });
  it('adds players up to teams, and field goals plus free throws up to points, in every 2018 playoff game', async () => {
    const { games } = await provider.directory('2017-18', 'playoffs');
    expect(games).toHaveLength(82);
    for (const g of games) {
      const d = await provider.shootingBox(g.id, 1);
      expect(d.reconciled).toBe(true);
      expect(d.observedAttempts).toBe(d.teams.reduce((s, t) => s + t.attempts, 0));
      for (const p of d.players)
        expect(p.totalPoints).toBe(p.fieldGoalPoints + p.freeThrows!);
      for (const t of d.teams) {
        const rows = d.players.filter((p) => p.team.id === t.team.id);
        expect(t.attempts).toBe(rows.reduce((s, p) => s + p.attempts, 0));
        expect(t.makes).toBe(rows.reduce((s, p) => s + p.makes, 0));
        expect(t.fieldGoalPoints).toBe(2 * t.twoMakes + 3 * t.threeMakes);
        expect(t.totalPoints).toBe(t.fieldGoalPoints + t.freeThrows!);
      }
    }
  });
  it('gives Kobe Bryant 81: 28 field goals, 7 threes and 18 of 20 free throws', async () => {
    const d = await provider.shootingBox('nba:0020500591', 1);
    expect(d).toMatchObject({
      season: '2005-06',
      scope: 'regular-season',
      reconciled: true,
      difference: null,
    });
    expect(d.players.find((p) => p.playerId === '977')).toMatchObject({
      makes: 28,
      attempts: 46,
      threeMakes: 7,
      threeAttempts: 13,
      fieldGoalPoints: 63,
      freeThrows: 18,
      freeThrowAttempts: 20,
      totalPoints: 81,
    });
    expect(d.teams.map((t) => [t.team.abbreviation, t.totalPoints]).sort()).toEqual([
      ['LAL', 122],
      ['TOR', 104],
    ]);
  });
  it('keeps both records when a game’s shots and box score disagree', async () => {
    const d = await provider.shootingBox('nba:0020300778', 1);
    expect(d.reconciled).toBe(false);
    expect(d.difference).toBeTruthy();
  });
  it('covers play-in games, with free throws from the plays', async () => {
    const d = await provider.shootingBox('nba:0052200101', 1);
    expect(d.scope).toBe('play-in');
    expect(d.teams.map((t) => [t.team.abbreviation, t.totalPoints]).sort()).toEqual([
      ['ATL', 116],
      ['MIA', 105],
    ]);
  });
  it('withholds only the ratios below the minimum, never the counts', async () => {
    const d = await provider.shootingBox('nba:0041700404', 1000);
    expect(
      d.players.every(
        (p) =>
          p.fgPercentage === null &&
          p.threePercentage === null &&
          p.efgPercentage === null,
      ),
    ).toBe(true);
    expect(d.players.reduce((s, p) => s + p.attempts, 0)).toBe(d.observedAttempts);
    expect(d.players.some((p) => p.fieldGoalPoints > 0)).toBe(true);
  });
  it('rejects malformed links and says when a game has no shots', async () => {
    const app = createApp(undefined, { shotArchiveProvider: provider });
    for (const q of [
      'game=nba:0011700001',
      'game=nba:0041700402&game=nba:0041700401',
      'game=nba:0041700402&minAttempts=0',
      'game=nba:0041700402&season=2023-24',
    ])
      expect((await request(app).get('/api/shots/box?' + q)).status, q).toBe(400);
    for (const id of ['nba:0041799999', 'nba:0028400274'])
      expect((await request(app).get('/api/shots/box?game=' + id)).status, id).toBe(
        404,
      );
    expect(
      (await request(createApp()).get('/api/shots/box?game=nba:0041700402')).status,
    ).toBe(503);
    expect((await request(app).post('/api/shots/box')).status).toBe(405);
    const r = await request(app).get('/api/shots/box?game=nba:0041700402');
    expect(r.status).toBe(200);
    expect(r.body.source.licence).toContain('CC0');
  });
});
