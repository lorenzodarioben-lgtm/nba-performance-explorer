// Shots for a game the archive does not hold yet: tonight's games, and last night's until the
// next refresh. They come from the same NBA.com play-by-play the game page shows.
import type { EventArchive } from '../event-archive/event-archive.js';
import type { PlayRow } from '../event-archive/play-file.js';
import { freeThrowsFromPlays, shotsFromPlays } from '../event-archive/play-shots.js';
import { placeShot, type RawShot } from '../event-archive/shot-reconcile.js';
import { encodeShots, POSITION, ShotTable } from '../event-archive/shot-table.js';
import type { NbaLiveClient } from '../league/league-live.js';
import { readCdnActions, readV3Actions } from '../league/league-pbp.js';
import type { LiveShots } from './shot-provider.js';

type Action = Record<string, unknown>;
interface LiveGame {
  gameStatus?: number;
  gameEt?: string;
  homeTeam?: { teamId?: number };
  awayTeam?: { teamId?: number };
}

/** The zone, area and range NBA.com gives each spot, learned from the season so far. */
function placesBySpot(table: ShotTable | null) {
  const spots = new Map<string, number>();
  if (table)
    for (let i = 0; i < table.count; i++)
      if (table.position(i) === POSITION.located)
        spots.set(
          `${table.x[i]}:${table.y[i]}:${table.flags[i]! & 2 ? 1 : 0}`,
          table.place[i]!,
        );
  return (shot: RawShot) => {
    const at = spots.get(`${shot.x}:${shot.y}:${shot.three ? 1 : 0}`);
    return at === undefined ? null : table!.header.places[at]!;
  };
}
const learned = new WeakMap<ShotTable, ReturnType<typeof placesBySpot>>();

export function createLiveShots(live: NbaLiveClient, events: EventArchive) {
  const built = new Map<string, LiveShots>();
  return async (
    gameId: string,
    archived: ShotTable | null,
  ): Promise<LiveShots | null> => {
    let game: LiveGame | undefined,
      actions: Action[],
      retrievedAt: string,
      rows: PlayRow[];
    try {
      const [box, plays] = await Promise.all([
        live.boxscore(gameId),
        live.playByPlay(gameId),
      ]);
      game = (box.value as { game?: LiveGame }).game;
      actions = (plays.value as { game?: { actions?: Action[] } }).game?.actions ?? [];
      retrievedAt = plays.retrievedAt;
      rows = readCdnActions(actions, Number(game?.homeTeam?.teamId));
    } catch {
      try {
        const [summary, plays] = await Promise.all([
          live.boxscoreSummaryV3(gameId),
          live.playByPlayV3(gameId),
        ]);
        game = (summary.value as { boxScoreSummary?: LiveGame }).boxScoreSummary;
        actions =
          (plays.value as { game?: { actions?: Action[] } }).game?.actions ?? [];
        retrievedAt = plays.retrievedAt;
        rows = readV3Actions(actions);
      } catch {
        return null;
      }
    }
    const homeId = game?.homeTeam?.teamId,
      awayId = game?.awayTeam?.teamId,
      date = game?.gameEt?.slice(0, 10);
    const raw = shotsFromPlays(gameId, actions);
    if (!homeId || !awayId || !date || !raw.length) return null;
    const key = `${gameId}|${retrievedAt}`;
    const hit = built.get(key);
    if (hit) return hit;
    if (archived && !learned.has(archived))
      learned.set(archived, placesBySpot(archived));
    const placeOf = archived ? learned.get(archived)! : placesBySpot(null);
    const season = events.seasonOfGame(gameId);
    const convention = new Set(season ? events.entry(season)!.rimConvention : []);
    const names = new Map<number, string>();
    for (const a of actions)
      if (Number(a.personId) > 0 && a.playerNameI)
        names.set(Number(a.personId), String(a.playerNameI));
    archived?.header.players.forEach(([id, name]) => {
      if (names.has(id)) names.set(id, name);
    });
    const shots = raw
      .filter((s) => s.teamId === homeId || s.teamId === awayId)
      .map((s) => {
        const place = placeOf(s);
        return placeShot(
          {
            ...s,
            zone: place?.[0] ?? null,
            area: place?.[1] ?? null,
            range: place?.[2] ?? null,
          },
          s.teamId === homeId,
          convention,
          false,
          s.distance,
        );
      });
    const result: LiveShots = {
      table: new ShotTable(
        encodeShots(season ?? '', [{ id: gameId, date, homeId, awayId }], names, shots),
      ),
      retrievedAt,
      inProgress: game?.gameStatus !== 3,
      freeThrows: freeThrowsFromPlays(rows),
    };
    built.set(key, result);
    while (built.size > 12) built.delete(built.keys().next().value!);
    return result;
  };
}
