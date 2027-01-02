import { describe, it, expect } from 'vitest';
import {
  parseGameDetail,
  LeagueGameDetailResponseSchema,
} from '@nba-performance-explorer/contracts';
import { LeagueGames } from './league-games.js';
import { LeagueService } from './league-service.js';

const archive = new LeagueGames(new LeagueService(), undefined);
describe('official reports supplement archived finals', () => {
  it('retains all three overtime periods and refuses a mismatched final', async () => {
    const detail = await archive.detail('nba:0028300255');
    expect(detail.lineScore?.periods.map((p) => [p.home, p.away])).toEqual([
      [34, 38],
      [40, 36],
      [39, 34],
      [32, 37],
      [14, 14],
      [12, 12],
      [13, 15],
    ]);
    expect(LeagueGameDetailResponseSchema.parse(detail)).toEqual(detail);
    detail.lineScore = null;
    detail.game.home.score = 183;
    expect(parseGameDetail(detail).lineScore).toBeNull();
  });
  it('adds the two rotations once, without changing played totals or overriding published roles', async () => {
    const detail = await archive.detail('nba:0022600400');
    expect(parseGameDetail(detail)).toEqual(detail);
    expect(detail.box?.teams).toHaveLength(2);
    for (const team of detail.box!.teams) {
      expect(team.players.filter((p) => p.starter)).toHaveLength(5);
      expect(team.players.filter((p) => p.status === 'did-not-play')).toHaveLength(2);
      expect(team.addsUp).toBe(true);
    }
    const copy = structuredClone(detail);
    const player = copy.box!.teams[0]!.players.find((p) => p.starter)!;
    player.starter = false;
    expect(parseGameDetail(copy).box).toEqual(copy.box);
  });
});
