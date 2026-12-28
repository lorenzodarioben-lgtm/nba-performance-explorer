import { NbaLiveClient } from '../backend/src/features/league/league-live';
import { z } from 'zod';

const game = z.object({
  gameId: z.string().regex(/^\d{10}$/),
  gameStatus: z.number().int().min(1).max(3),
});
const board = z.object({ scoreboard: z.object({ games: z.array(game) }) });
async function observe() {
  const live = new NbaLiveClient({ timeoutMs: 4000 });
  const response = await live.scoreboard();
  console.log(JSON.stringify(board.parse(response.value).scoreboard.games));
}
observe().catch(() => {
  process.exitCode = 1;
});
