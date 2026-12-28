import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { LeagueArchive, value } from '../league/league-archive.js';
import {
  ByteReader,
  ByteWriter,
  HEADER_PREFIX,
  headerLength,
  pack,
  unpack,
} from './codec.js';
import { EventArchive } from './event-archive.js';
import { scopeOfGame } from './event-manifest.js';
import { onOffOf, ratingsOf, unitKey, unitsOf, type TeamStint } from './lineup-book.js';
import {
  decodeGame,
  encodePlays,
  PLAY_MAGIC,
  type PlayHeader,
  type PlayRow,
} from './play-file.js';
import { readRotation, stintsFromRotation } from './rotation-stints.js';
import {
  checkUpdate,
  gamesToFetch,
  updateSeason,
  type GameSources,
  type UpdateGame,
} from './season-update.js';
import { encodeShots, ShotTable } from './shot-table.js';
import { stintProblem } from './stint-check.js';
import { encodeStints, type Stint } from './stint-table.js';

const committed = new EventArchive();
const league = new LeagueArchive();
const SEASON = '2026-27';
/** NBA.com's shot chart, plays and rotation for one game, as answered. */
const GAME = '0022600421';
const answers = JSON.parse(
  gunzipSync(
    readFileSync(new URL(`./fixtures/${GAME}.json.gz`, import.meta.url)),
  ).toString('utf8'),
) as GameSources;
const root = mkdtempSync(join(tmpdir(), 'events-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const data = league.seasonGames(SEASON).scopes['regular-season'];
const games: UpdateGame[] = data.games.map(([id, date, homeId, awayId, hs, as]) => ({
  id,
  date,
  homeId,
  awayId,
  homeScore: hs,
  awayScore: as,
  lines: [],
}));
const byId = new Map(games.map((g) => [g.id, g]));
for (const l of data.playerLines) {
  const n = (k: Parameters<typeof value>[1]) =>
    value(l.slice(3) as (number | null)[], k);
  byId.get(l[0])!.lines.push({
    playerId: l[1],
    teamId: l[2],
    minutes: n('min'),
    freeThrows: n('ftm'),
    points: n('pts'),
    tally: [n('fgm') ?? 0, n('fga') ?? 0, n('fg3m') ?? 0, n('fg3a') ?? 0],
  });
}

/** The committed season without one game, as it stood before that game was played. */
function prepare(name: string) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const t = committed.shots(SEASON),
    st = committed.stints(SEASON)!;
  const list = t.header.games
    .filter((g) => g[0] !== GAME)
    .map(([id, date, homeId, awayId]) => ({ id, date, homeId, awayId }));
  const rows = Array.from({ length: t.count }, (_, i) => t.row(i)).filter(
    (r) => r.gameId !== GAME,
  );
  const files = {
    shots: encodeShots(SEASON, list, new Map(t.header.players), rows, 1),
    plays: encodePlays(SEASON, new Map()),
    stints: encodeStints(
      SEASON,
      st.header.games
        .filter((g) => g[0] !== GAME)
        .map(([id, date, homeId, awayId, excluded]) => ({
          id,
          date,
          homeId,
          awayId,
          excluded,
        })),
      new Map(st.header.players),
      st.stints.filter((s) => s.gameId !== GAME),
      1,
    ),
  };
  const entry = structuredClone(committed.entry(SEASON)!);
  for (const [k, bytes] of Object.entries(files)) {
    writeFileSync(join(dir, `${SEASON}.${k}`), bytes);
    entry[k as keyof typeof files] = { sha256: digest(bytes), bytes: bytes.length };
  }
  writeFileSync(
    join(dir, 'index.json'),
    JSON.stringify({ kind: 'nba-event-archive', version: 1, seasons: [entry] }),
  );
  return dir;
}
let prepared: string | undefined;
const before = () =>
  new EventArchive(undefined, open((prepared ??= prepare('before'))));
const digest = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const open = (dir: string) => new EventArchive(pathToFileURL(dir + sep));
function save(name: string, files: ReadonlyMap<string, Buffer>) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  for (const [k, b] of files) writeFileSync(join(dir, k), b);
  return dir;
}

describe('event files', () => {
  it('round-trips signed and unsigned numbers of every size', () => {
    const w = new ByteWriter();
    const values = [0, 1, -1, 63, -64, 127, 128, 16384, -99999, 2 ** 31 - 1];
    for (const v of values) w.int(v);
    w.uint(300);
    w.byte(255);
    const r = new ByteReader(unpack(pack(w.finish())));
    expect(values.map(() => r.int())).toEqual(values);
    expect(r.uint()).toBe(300);
    expect(r.byte()).toBe(255);
    expect(r.done).toBe(true);
  });

  it('writes the same bytes from the same rows, in any order', () => {
    const t = committed.shots('1998-99');
    const rows = Array.from({ length: t.count }, (_, i) => t.row(i));
    const list = t.header.games.map(([id, date, homeId, awayId]) => ({
      id,
      date,
      homeId,
      awayId,
    }));
    const names = new Map(t.header.players);
    const bytes = (from: typeof rows) =>
      digest(encodeShots('1998-99', list, names, from, 1));
    expect(bytes([...rows].reverse())).toBe(bytes(rows));
    // A committed file comes out byte for byte: repeating an import changes nothing.
    const st = committed.stints(SEASON)!;
    expect(
      digest(
        encodeStints(
          SEASON,
          st.header.games.map(([id, date, homeId, awayId, excluded]) => ({
            id,
            date,
            homeId,
            awayId,
            excluded,
          })),
          new Map(st.header.players),
          st.stints,
        ),
      ),
    ).toBe(committed.entry(SEASON)!.stints!.sha256);
  });

  it('keeps play text exactly, including a repeated surname', () => {
    const rows: PlayRow[] = [
      {
        period: 1,
        remaining: 702.5,
        side: 'home',
        playerId: '201939',
        player: 'S. Curry',
        type: 'made-shot',
        description: "Curry 28' 3PT Jump Shot (3 PTS) (S. Curry 1 AST)",
        score: [3, 0],
      },
      {
        period: 2,
        remaining: 0,
        side: null,
        playerId: null,
        player: null,
        type: 'period',
        description: '',
        score: null,
      },
    ];
    const bytes = encodePlays('2015-16', new Map([['0021500001', rows]]));
    const body = HEADER_PREFIX + headerLength(PLAY_MAGIC, bytes);
    const header = JSON.parse(
      unpack(bytes.subarray(HEADER_PREFIX, body)).toString('utf8'),
    ) as PlayHeader;
    expect(decodeGame(header, bytes.subarray(body), 0, 1)).toEqual(rows);
  });

  it('refuses a file that does not match its digest', () => {
    before();
    const dir = join(root, 'damaged');
    cpSync(prepared!, dir, { recursive: true });
    const name = join(dir, `${SEASON}.shots`);
    const bytes = readFileSync(name);
    bytes[bytes.length >> 1]! ^= 1;
    writeFileSync(name, bytes);
    expect(() => open(dir).shots(SEASON)).toThrow(/does not match its recorded digest/);
  });

  it('credits a player listed under a second ID the way the shot chart does', () => {
    const table = committed.shots('1996-97');
    for (const [game, player, second] of [
      ['0029601136', '511', '775'],
      ['0029600021', '1489', '471'],
    ] as const) {
      const plays = committed.plays(game)!;
      const shots = Array.from({ length: table.event.length }, (_, i) => i)
        .filter((i) => table.row(i).gameId === game)
        .map((i) => table.row(i))
        .filter((r) => String(r.playerId) === player);
      const taken = plays.filter((p) => p.playerId === player && /shot$/.test(p.type));
      expect(taken).toHaveLength(shots.length);
      expect(taken.filter((p) => p.type === 'made-shot')).toHaveLength(
        shots.filter((r) => r.made).length,
      );
      expect(plays.some((p) => p.playerId === second)).toBe(false);
    }
  });
  it('knows the competition from the game ID and keeps leading zeros', () => {
    expect(scopeOfGame('0022600421')).toBe('regular-season');
    expect(scopeOfGame('0041500407')).toBe('playoffs');
    expect(scopeOfGame('0052200131')).toBe('play-in');
    expect(scopeOfGame('0012600001')).toBeNull();
    expect(committed.seasonOfGame('0029700001')).toBe('1997-98');
    expect(committed.plays('0029700001')!.length).toBeGreaterThan(300);
    expect(committed.plays('0028400274')).toBeNull();
  });
});

describe('adding last night’s games', () => {
  it('asks only for the missing game and rebuilds it exactly', () => {
    const base = before();
    expect(base.shots(SEASON).gameAt(GAME)).toBeUndefined();
    expect(gamesToFetch(base, SEASON, games)).toContain(GAME);
    expect(
      gamesToFetch(base, SEASON, games).filter(
        (id) => committed.shots(SEASON).gameAt(id) === undefined,
      ),
    ).toEqual([]);
    const out = updateSeason(
      base,
      committed,
      SEASON,
      games,
      new Map(),
      new Map([[GAME, answers]]),
    );
    expect(out.added).toEqual([GAME]);
    const next = open(save('night-next', out.files));
    checkUpdate(base, next, SEASON);
    const a = committed.shots(SEASON),
      b = next.shots(SEASON);
    expect(b.count).toBe(a.count);
    const rows = (t: ShotTable) =>
      Array.from({ length: t.count }, (_, i) => t.row(i)).filter(
        (r) => r.gameId === GAME,
      );
    expect(rows(b)).toEqual(rows(a));
    const own = (t: EventArchive) =>
      t.stints(SEASON)!.stints.filter((s) => s.gameId === GAME);
    // The clock, the fives and the points agree with the published stints of the same game.
    expect(own(next).reduce((x, s) => x + s.homePoints, 0)).toBe(
      byId.get(GAME)!.homeScore,
    );
    expect(new Set(own(next).map((s) => unitKey(s.home)))).toEqual(
      new Set(own(committed).map((s) => unitKey(s.home))),
    );
    expect(next.entry(SEASON)!.shotCoverage).toEqual(
      committed.entry(SEASON)!.shotCoverage,
    );
    // Running it again with nothing new changes no shot or lineup.
    const joined = new EventArchive(undefined, next);
    expect(gamesToFetch(joined, SEASON, games)).not.toContain(GAME);
    const again = updateSeason(joined, committed, SEASON, games, new Map(), new Map());
    expect(digest(again.files.get(`${SEASON}.shots`)!)).toBe(
      digest(out.files.get(`${SEASON}.shots`)!),
    );
    expect(digest(again.files.get(`${SEASON}.stints`)!)).toBe(
      digest(out.files.get(`${SEASON}.stints`)!),
    );
  });

  it('asks again for a game whose box score was corrected', () => {
    const changed = structuredClone(games);
    const line = changed.find((g) => g.id === GAME)!.lines.find((l) => l.tally[1] > 0)!;
    line.tally[1]++;
    expect(gamesToFetch(committed, SEASON, changed)).toContain(GAME);
  });

  it('waits for plays that reach the official final', () => {
    const base = before();
    const cut = structuredClone(answers) as {
      plays: { game: { actions: unknown[] } };
    } & GameSources;
    cut.plays.game.actions = cut.plays.game.actions.slice(0, 200);
    const out = updateSeason(
      base,
      committed,
      SEASON,
      games,
      new Map(),
      new Map([[GAME, cut]]),
    );
    expect(out.added).toEqual([]);
  });

  it('refuses an update that lost a game', () => {
    expect(() => checkUpdate(committed, before(), SEASON)).toThrow(/lost a game/);
  });
});

describe('lineups from official rotations', () => {
  const rows = committed.plays(GAME)!;
  const game = byId.get(GAME)!;
  const box = game.lines.map((l) => ({
    playerId: l.playerId,
    teamIsHome: l.teamId === game.homeId,
    minutes: l.minutes,
  }));
  const final = [game.homeScore, game.awayScore] as const;
  const good = stintsFromRotation(GAME, readRotation(answers.rotation), rows)!;

  it('passes every check and gives the points of the final score', () => {
    expect(stintProblem(good, box, final)).toBeNull();
  });
  it.each<[string, (s: Stint[]) => Stint[], RegExp]>([
    ['a missing stretch', (s) => s.filter((_, i) => i !== 3), /overlap or leave a gap/],
    [
      'a sixth man',
      (s) => [{ ...s[0]!, home: s[0]!.home.slice(1) }, ...s.slice(1)],
      /five players/,
    ],
    [
      'a stranger',
      (s) => [{ ...s[0]!, home: [1, ...s[0]!.home.slice(1)] }, ...s.slice(1)],
      /not in the box score/,
    ],
    [
      'a wrong score',
      (s) => [{ ...s[0]!, homePoints: s[0]!.homePoints + 1 }, ...s.slice(1)],
      /final score/,
    ],
    ['no record', () => [], /No lineup record/],
  ])('rejects %s', (_, change, reason) => {
    expect(stintProblem(change(good), box, final)).toMatch(reason);
  });
});

describe('lineup sums', () => {
  const stint = (over: Partial<TeamStint>): TeamStint => ({
    gameId: 'a',
    period: 1,
    start: 0,
    tenths: 6000,
    home: true,
    five: [1, 2, 3, 4, 5],
    pointsFor: 22,
    pointsAgainst: 20,
    possessions: 20,
    opponentPossessions: 20,
    ...over,
  });
  const list = [
    stint({}),
    stint({ five: [6, 2, 3, 4, 5], pointsFor: 10, pointsAgainst: 20 }),
    // Player 1 was not with the team for this game.
    stint({ gameId: 'b', five: [6, 2, 3, 4, 5], pointsFor: 40, pointsAgainst: 0 }),
  ];
  it('adds up units whatever order their players are named in', () => {
    const units = unitsOf(list);
    expect([...units.keys()]).toEqual(['1-2-3-4-5', '2-3-4-5-6']);
    expect(units.get('2-3-4-5-6')!.games.size).toBe(2);
    expect(ratingsOf(units.get('1-2-3-4-5')!.total)).toEqual({
      minutes: 10,
      possessions: 20,
      offRating: 110,
      defRating: 100,
      netRating: 10,
    });
  });
  it('compares on and off only in games the player appeared in', () => {
    const one = onOffOf(list).find((p) => p.playerId === 1)!;
    expect(one.on.pointsFor).toBe(22);
    expect(one.off).toMatchObject({ pointsFor: 10, pointsAgainst: 20, tenths: 6000 });
  });
  it('leaves a rating unknown without possessions', () => {
    expect(ratingsOf(stint({ possessions: 0, opponentPossessions: 0 }))).toMatchObject({
      offRating: null,
      defRating: null,
      netRating: null,
    });
  });
});
