import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AvailabilityStatus } from '@nba-performance-explorer/contracts';
import { SourceError, type SourceFetch } from './current-http.js';
import { withCurrentRosters } from './current-players.js';
import { createCurrentRouter } from './current-router.js';
import { pauseFor, retryAfter } from './current-scheduler.js';
import { CurrentStore } from './current-store.js';
import { CurrentSync } from './current-sync.js';
import { CurrentView } from './current-view.js';
import { easternInstant } from './eastern-time.js';
import {
  ingestLineups,
  ingestMoves,
  ingestPlayers,
  ingestReport,
  ingestSchedule,
} from './ingest.js';
import { reportFile } from './injury-report.js';
import { knownAt } from './known-at.js';
import type { FeedMove, IndexedPlayer } from './nba-feeds.js';
import { PhotoStore } from './photos.js';
import { teamIdByCode } from './team-names.js';

// Everything here is invented and kept in a folder of its own.
const LAL = teamIdByCode('LAL')!;
const DAL = teamIdByCode('DAL')!;
const BOS = teamIdByCode('BOS')!;
const GAME = '0022600012';
const TIP = Date.parse('2026-12-25T22:00:00Z');
const at = (wall: string) => Date.parse(`2026-12-${wall}Z`);
const LUKA = 1629029;
const CODES =
  'ATL BOS BKN CHA CHI CLE DAL DEN DET GSW HOU IND LAC LAL MEM MIA MIL MIN NOP NYK OKC ORL PHI PHX POR SAC SAS TOR UTA WAS';

function league(patch: Record<number, number | null> = {}): IndexedPlayer[] {
  const out: IndexedPlayer[] = [];
  CODES.split(' ').forEach((code, t) => {
    for (let i = 0; i < 15; i++) {
      const luka = code === 'LAL' && i === 0;
      const id = luka ? LUKA : 2_000_000 + t * 100 + i;
      const last = luka ? 'Dončić' : `${code}man${'abcdefghijklmno'[i]}`;
      out.push({
        id,
        name: `${luka ? 'Luka' : 'Test'} ${last}`,
        first: luka ? 'Luka' : 'Test',
        last,
        team: id in patch ? patch[id]! : teamIdByCode(code)!,
        jersey: String(i),
        position: 'G',
        twoWay: i > 12,
        height: '6-6',
        weight: '210',
        country: 'USA',
        draft: null,
        fromYear: '2020',
        points: 30 - i,
      });
    }
  });
  return out;
}
const raw = (id: string, home: number, away: number, tip: string, extra = {}) => ({
  gameId: id,
  gameStatus: 1,
  gameStatusText: '5:00 pm ET',
  gameDateEst: `${new Date(Date.parse(tip) - 5 * 3600_000).toISOString().slice(0, 10)}T00:00:00Z`,
  gameDateTimeUTC: tip,
  homeTeam: { teamId: home },
  awayTeam: { teamId: away },
  ...extra,
});
const schedule = (
  first: object | null = raw(GAME, LAL, BOS, '2026-12-25T22:00:00Z'),
) => ({
  leagueSchedule: {
    seasonYear: '2026-27',
    gameDates: [
      {
        games: [
          ...(first ? [first] : []),
          ...Array.from({ length: 40 }, (_, i) =>
            raw(
              `00226005${String(i).padStart(2, '0')}`,
              DAL,
              BOS,
              '2027-02-01T00:00:00Z',
            ),
          ),
        ],
      },
    ],
  },
});
const trade: FeedMove = {
  id: '2026-12-24:Trade-1',
  date: '2026-12-24',
  type: 'trade',
  order: 0,
  teams: [DAL, LAL],
  lines: ['Dallas Mavericks received Luka Dončić from Los Angeles Lakers.'],
  players: [{ id: LUKA, name: 'Luka Dončić', from: LAL, to: DAL }],
};

let dir: string;
let store: CurrentStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nba-current-'));
  store = new CurrentStore(dir);
  ingestSchedule(store, schedule(), at('24T10:00:00'));
  ingestPlayers(store, league(), at('24T10:00:00'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const report = (status: AvailabilityStatus, published: string, seen = published) =>
  ingestReport(
    store,
    {
      publishedAt: new Date(at(published)).toISOString(),
      teams: [
        {
          date: '2026-12-25',
          matchup: 'BOS@LAL',
          submitted: true,
          teamId: LAL,
          rows: [
            { name: 'Doncic, Luka', status, reason: 'Injury/Illness - Left Ankle' },
          ],
        },
      ],
    },
    { revision: `r-${published}`, sha: published },
    at(seen),
    published !== seen,
  );
const view = (now: number) =>
  new CurrentView(store, { collecting: true, now: () => now });

describe('trades', () => {
  it('moves a player once, whatever order and however often the sources repeat it', () => {
    const now = at('24T18:00:00');
    expect(ingestMoves(store, [trade], now)).toHaveLength(1);
    expect(ingestMoves(store, [trade], now)).toHaveLength(0);
    // The full list still shows him in Los Angeles, twice.
    expect(ingestPlayers(store, league(), now + 1000).changed).toBe(0);
    expect(ingestPlayers(store, league(), now + 2000).changed).toBe(0);
    expect(store.members.get(LUKA)!.team).toBe(DAL);
    expect(store.roster(LAL).some((p) => p.id === LUKA)).toBe(false);
    expect(store.roster(DAL).filter((p) => p.id === LUKA)).toHaveLength(1);
    const team = view(now).team(`nba:${DAL}`);
    expect(team.moves).toHaveLength(1);
    // Joining a team says nothing about playing or starting.
    const player = view(now).playerNow(String(LUKA));
    expect(player.team?.abbreviation).toBe('DAL');
    expect(player.status).toBeNull();
    // And it survives a restart.
    expect(new CurrentStore(dir).members.get(LUKA)!.team).toBe(DAL);
  });

  it('shows the new team in search and on the profile without touching the rest', async () => {
    ingestMoves(store, [trade], at('24T18:00:00'));
    const base = {
      id: String(LUKA),
      fullName: 'Luka Dončić',
      team: { id: 'x', city: 'Los Angeles', name: 'Lakers', abbreviation: 'LAL' },
      position: 'Guard',
      jerseyNumber: '77',
    };
    const provider = withCurrentRosters(
      {
        searchPlayers: () => Promise.resolve([base]),
        getPlayerById: () => Promise.resolve(base),
      } as never,
      store,
    );
    expect((await provider.searchPlayers('luka', 5))[0]!.team?.abbreviation).toBe(
      'DAL',
    );
    const profile = await provider.getPlayerById(String(LUKA));
    expect(profile).toMatchObject({ position: 'Guard', team: { abbreviation: 'DAL' } });
  });
});

describe('game day', () => {
  it('follows a player from questionable to out and his replacement into the lineup', () => {
    expect(view(at('24T20:00:00')).game(`nba:${GAME}`).teams[1]!.report).not.toBe(
      'submitted',
    );
    report('questionable', '25T18:00:00');
    report('out', '25T18:45:00');
    const five = store
      .roster(LAL)
      .filter((p) => p.id !== LUKA)
      .slice(0, 5);
    ingestLineups(
      store,
      [
        {
          gameId: GAME,
          teamId: LAL,
          state: 'confirmed',
          stampedAt: '2026-12-25T21:30:00.000Z',
          five: five.map((p, i) => ({
            id: p.id,
            name: p.name,
            spot: ['PG', 'SG', 'SF', 'PF', 'C'][i]!,
          })),
          off: [],
        },
      ],
      '2026-12-25',
      at('25T21:31:00'),
    );
    const game = view(at('25T21:32:00')).game(`nba:${GAME}`);
    const lakers = game.teams.find((t) => t.team.abbreviation === 'LAL')!;
    expect(lakers.listed[0]).toMatchObject({ status: 'out', previous: 'questionable' });
    expect(lakers.starters.state).toBe('confirmed');
    expect(lakers.starters.players.map((p) => p.player.playerId)).not.toContain(
      String(LUKA),
    );
    expect(game.changes.map((c) => c.to)).toEqual(
      expect.arrayContaining(['Out', 'Questionable']),
    );
    // The same report again is not news.
    expect(report('out', '25T18:45:00').changed).toBe(0);
  });

  it('answers what was known at a time, and later news cannot change that answer', () => {
    report('questionable', '25T18:00:00');
    const ask = (basis?: 'published') =>
      knownAt(store, GAME, '2026-12-25T18:15:00Z', basis);
    const before = ask();
    report('out', '25T18:45:00');
    expect(ask()).toEqual(before);
    expect(JSON.stringify(before)).toContain('"questionable"');
    expect(JSON.stringify(before)).not.toContain('"out"');
    expect(JSON.stringify(knownAt(store, GAME, '2026-12-25T18:50:00Z'))).toContain(
      '"out"',
    );
  });

  it('never passes a report fetched at seven off as something held at six', () => {
    report('out', '25T18:00:00', '25T19:00:00');
    const observed = knownAt(store, GAME, '2026-12-25T18:30:00Z');
    expect(JSON.stringify(observed)).not.toContain('"out"');
    const published = JSON.stringify(
      knownAt(store, GAME, '2026-12-25T18:30:00Z', 'published'),
    );
    expect(published).toContain('"out"');
    expect(published).toContain('"reconstructed"');
  });
});

describe('schedule', () => {
  it('records a new time, follows a replaced game and refuses a partial file', () => {
    const moved = raw(GAME, LAL, BOS, '2026-12-27T01:00:00Z');
    expect(ingestSchedule(store, schedule(moved), at('24T12:00:00'))).toBe(1);
    expect(store.schedule.get(GAME)).toMatchObject({ date: '2026-12-26' });
    expect(view(at('24T12:01:00')).game(`nba:${GAME}`).changes[0]!.kind).toBe(
      'schedule',
    );
    // The league replaces the game with one of another ID.
    ingestSchedule(
      store,
      schedule(raw('0022601299', LAL, BOS, '2027-01-04T03:00:00Z')),
      at('24T13:00:00'),
    );
    expect(view(at('24T13:01:00')).game(`nba:${GAME}`).gameId).toBe('nba:0022601299');
    const partial = schedule();
    partial.leagueSchedule.gameDates[0]!.games.length = 31;
    expect(() => ingestSchedule(store, partial, at('24T14:00:00'))).toThrow(/partial/);
    expect(store.schedule.size).toBeGreaterThan(40);
  });
});

describe('outage and recovery', () => {
  it('keeps the verified rosters through bad answers and a torn write, then recovers', async () => {
    let answer: () => Buffer = () => Buffer.from('<html>Access denied</html>');
    let now = at('24T18:00:00');
    const sync = new CurrentSync({
      store,
      now: () => now,
      fetch: () => Promise.resolve({ body: answer(), etag: null, lastModified: null }),
      schedule: () => Promise.reject(new Error('NBA.com request timed out.')),
    });
    const before = store.roster(LAL).length;
    for (const task of ['rosters', 'moves', 'injuries', 'schedule'] as const)
      expect((await sync.run(task)).ok).toBe(false);
    answer = () => Buffer.from('{"resultSets":[{"headers":[],"rowSet":[]}]}');
    expect((await sync.run('rosters')).ok).toBe(false);
    expect(store.feed('rosters').failures).toBe(2);
    expect(store.roster(LAL)).toHaveLength(before);
    // A process that stopped halfway through a line.
    const path = join(dir, 'roster.jsonl');
    writeFileSync(path, `${readFileSync(path, 'utf8')}{"t":"member","id":16`);
    const again = new CurrentStore(dir);
    expect(again.roster(LAL)).toHaveLength(before);
    now += 60_000;
    expect(ingestMoves(again, [trade], now)).toHaveLength(1);
    expect(new CurrentStore(dir).members.get(LUKA)!.team).toBe(DAL);
  });

  it('waits longer after each failure and looks more often near tip-off', () => {
    expect(retryAfter(1, 0.5)).toBeLessThan(retryAfter(3, 0.5));
    expect(retryAfter(50, 1)).toBeLessThan(73 * 60_000);
    const near = pauseFor('lineups', [30 * 60_000], TIP);
    expect(near).toBeLessThan(pauseFor('lineups', [], TIP));
  });
});

describe('portraits', () => {
  const png = (fill: number, width = 260, height = 190) => {
    const b = Buffer.alloc(2000, fill);
    Buffer.from('89504e470d0a1a0a', 'hex').copy(b);
    b.writeUInt32BE(width, 16);
    b.writeUInt32BE(height, 20);
    b.write('IEND', b.length - 8, 'latin1');
    return b;
  };
  it('refuses placeholders and damaged files, keeps the last picture, and takes a new one', async () => {
    const grey = png(9);
    let body: Buffer | null = grey;
    const fetch: SourceFetch = (url) => {
      // The placeholder is learned from an ID nobody has.
      if (!url.includes(String(LUKA)))
        return Promise.resolve({ body: grey, etag: 'g', lastModified: null });
      if (!body) return Promise.reject(new SourceError('Down.'));
      return Promise.resolve({ body, etag: 'e', lastModified: null });
    };
    let now = at('24T18:00:00');
    const photos = new PhotoStore(dir, fetch, () => now);
    expect(await photos.refresh(LUKA)).toBe(false);
    expect(photos.small(LUKA)).toBeNull();
    expect(photos.due([LUKA], new Set())).toBeNull();
    now += 25 * 3600_000;
    expect(photos.due([LUKA], new Set())).toBe(LUKA);
    body = png(1);
    expect(await photos.refresh(LUKA)).toBe(true);
    const first = photos.small(LUKA);
    body = png(1).subarray(0, 1700);
    await expect(photos.refresh(LUKA)).rejects.toThrow();
    body = null;
    await expect(photos.refresh(LUKA)).rejects.toThrow();
    expect(photos.small(LUKA)).toEqual(first);
    body = png(2);
    expect(await photos.refresh(LUKA)).toBe(true);
    expect(photos.small(LUKA)).not.toEqual(first);
  });
});

describe('formats and routes', () => {
  it('reads report times as Eastern wall time, in winter and in summer', () => {
    expect(new Date(easternInstant('2026-12-25T17:00:00')).toISOString()).toBe(
      '2026-12-25T22:00:00.000Z',
    );
    expect(new Date(easternInstant('2026-10-25T17:00:00')).toISOString()).toBe(
      '2026-10-25T21:00:00.000Z',
    );
    expect(reportFile('Injury-Report_2026-12-23_06_45PM')?.publishedAt).toBe(
      '2026-12-23T23:45:00.000Z',
    );
  });

  it('serves nothing where current information is not kept', async () => {
    const app = express().use('/api/current', createCurrentRouter());
    const version = await request(app).get('/api/current/version');
    expect(version.body).toEqual({ games: 'off', rosters: 'off', photos: 'off' });
    expect((await request(app).get('/api/current/overview')).status).toBe(404);
  });
});
