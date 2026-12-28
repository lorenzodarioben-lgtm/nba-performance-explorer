import { describe, expect, it } from 'vitest';
import {
  LINE_FIELDS,
  type Line,
  type LineField,
  type ScopeGames,
} from './league-data.js';
import {
  compareTotals,
  disputeNote,
  disputeSummary,
  judge,
  tooManyDisputes,
  type PublishedTotals,
} from './league-totals-check.js';

const line = (v: Partial<Record<LineField, number>>): Line =>
  LINE_FIELDS.map((f) => v[f] ?? 0);
const add = (a: Line, b: Line) => a.map((x, i) => x! + b[i]!);

// One player, two games: an old settled one and last night's, which the season table still holds
// in an earlier version (12 points where both box feeds say 19).
const OLD = line({ min: 30, pts: 20, fgm: 8, fga: 15, reb: 5 });
const NEW = line({ min: 33, pts: 19, fgm: 8, fga: 14, reb: 19 });
const games: ScopeGames = {
  games: [
    ['0022600100', '2026-11-20', 1, 2, 20, 10, 0],
    ['0022600432', '2026-12-23', 1, 2, 19, 10, 0],
  ],
  teamLines: [
    ['0022600100', 1, ...OLD],
    ['0022600432', 1, ...NEW],
  ] as ScopeGames['teamLines'],
  playerLines: [
    ['0022600100', 77, 1, ...OLD],
    ['0022600432', 77, 1, ...NEW],
  ] as ScopeGames['playerLines'],
};
const box = new Map([[77, { gp: 2, line: add(OLD, NEW) }]]);
const published = (l: Line, gp = 2): PublishedTotals[] => [
  { playerId: 77, name: 'Test Player', gp, line: l },
];
const lagging = add(OLD, line({ min: 26, pts: 12, fgm: 5, fga: 11, reb: 12 }));
const run = async (p: PublishedTotals[], second: Line | null) =>
  judge(compareTotals(p, box).open, games, async () =>
    second ? new Map([[77, second]]) : null,
  );

describe('season totals that disagree with the box scores', () => {
  it('uses box totals both feeds prove, and names the player', async () => {
    const [d] = await run(published(lagging), NEW);
    expect(d!.held).toEqual([]);
    expect(d!.games).toEqual(['0022600432']);
    expect(disputeNote(d!)).toContain('added up from box scores');
  });

  it('holds back only the figure the second feed disputes', async () => {
    const [d] = await run(published(lagging), [39, ...NEW.slice(1)]);
    expect(d!.held).toEqual(['min']);
    expect(disputeNote(d!)).toContain('minutes');
  });

  it('holds back everything it cannot check, and never averages', async () => {
    const [unread] = await run(published(lagging), null);
    expect(unread!.held).toEqual(expect.arrayContaining(['pts', 'reb', 'min']));
    // Published above the box scores: not a table that is behind.
    const [ahead] = await run(published(add(box.get(77)!.line, line({ pts: 9 }))), NEW);
    expect(ahead!.held).toEqual(['pts']);
    // The box scores lack a game.
    const [short] = await run(published(box.get(77)!.line, 3), NEW);
    expect(short!.held).toHaveLength(LINE_FIELDS.length);
  });

  it('clears the dispute once the season table is corrected, and gives a retry the same answer', async () => {
    expect(compareTotals(published(box.get(77)!.line), box)).toMatchObject({
      matched: 1,
      open: [],
    });
    expect(await run(published(lagging), NEW)).toEqual(
      await run(published(lagging), NEW),
    );
  });

  it('holds a contested game’s figures for everyone in it, and only those', async () => {
    const mate = line({ min: 20, pts: 8, pm: 4 });
    const calm = line({ min: 12, pts: 3, pm: 1 });
    const wide: ScopeGames = {
      ...games,
      playerLines: [
        ...games.playerLines,
        ['0022600432', 78, 2, ...mate],
        ['0022600432', 79, 2, ...calm],
      ] as ScopeGames['playerLines'],
    };
    const open = compareTotals(published(lagging), box).open;
    const feed = async () =>
      new Map([
        [77, [39, ...NEW.slice(1)] as Line],
        [78, line({ min: 24, pts: 8, pm: 1 })],
        [79, line({ min: 12.4, pts: 3, pm: 1 })],
      ]);
    const names = new Map([[78, 'Other Side']]);
    const first = await judge(open, wide, feed, names);
    expect(first.map((d) => [d.playerId, d.table, d.held])).toEqual([
      [77, true, ['min']],
      [78, false, ['min', 'pm']],
    ]);
    expect(first[1]).toMatchObject({ name: 'Other Side', conflicts: ['0022600432'] });
    expect(disputeSummary(first)).toBe(
      'Minutes and plus-minus pending verification for 2 players: NBA.com’s own feeds disagree.',
    );
    // The other feed cannot be read on the next try: nothing unsettled is quietly restored.
    const blind = await judge(open, wide, async () => null, names, first);
    expect(blind.find((d) => d.playerId === 78)?.held).toEqual(['min', 'pm']);
    // Both box scores agree again: the opponent is clear at once.
    const agreed = async () =>
      new Map([
        [77, NEW],
        [78, mate],
        [79, calm],
      ]);
    expect((await judge(open, wide, agreed, names, first)).map((d) => d.held)).toEqual([
      [],
    ]);
  });

  it('keeps comparing a contested game after the usual week has passed', async () => {
    const later: ScopeGames = {
      ...games,
      games: [...games.games, ['0022600600', '2027-01-20', 1, 2, 9, 8, 0]],
    };
    const open = compareTotals(published(lagging), box).open;
    const feed = async () => new Map([[77, [39, ...NEW.slice(1)] as Line]]);
    const first = await judge(open, games, feed);
    const [still] = await judge(open, later, feed, new Map(), first);
    expect(still).toMatchObject({ held: ['min'], conflicts: ['0022600432'] });
  });

  it('treats many disputes as a broken feed', () => {
    expect(tooManyDisputes(4, 504)).toBe(false);
    expect(tooManyDisputes(11, 504)).toBe(true);
  });
});
