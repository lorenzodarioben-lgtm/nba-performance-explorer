// Puts each player's present team over the player directory and profiles, whose own answers may
// be a day old. Statistics are left alone: a season line or a box score keeps the team it was
// earned with.
import { omit } from './omit.js';
import type { PlayerProfile, PlayerSummary } from '@nba-performance-explorer/contracts';
import type { PlayerProvider } from '../players/player-provider.js';
import { searchDirectory } from '../players/nba-stats/nba-stats-search.js';
import type { CurrentStore, MemberLine } from './current-store.js';
import { currentTeamRef, teamProfile } from './team-names.js';

export function withCurrentRosters(
  base: PlayerProvider,
  store: CurrentStore,
): PlayerProvider {
  const present = (m: MemberLine | undefined, player: PlayerProfile): PlayerProfile => {
    if (!m) return player;
    const { team: _team, jerseyNumber, ...rest } = player;
    const samePlace =
      m.team !== null && _team?.abbreviation === currentTeamRef(m.team).abbreviation;
    const jersey = m.jersey ?? (samePlace ? jerseyNumber : undefined);
    return {
      ...rest,
      ...(rest.position || !m.pos ? {} : { position: m.pos }),
      ...(m.team === null ? {} : { team: teamProfile(m.team) }),
      ...(m.team !== null && jersey ? { jerseyNumber: jersey } : {}),
    };
  };
  /** A profile from the league's player list, for someone the profile source has yet to add. */
  const listed = (playerId: string): PlayerProfile | null => {
    const p = store.profiles.get(Number(playerId));
    if (!p) return null;
    const height = /^(\d)-(\d{1,2})$/.exec(p.height ?? '');
    const weight = Number(p.weight);
    return {
      id: playerId,
      fullName: p.name,
      ...(height ? { heightInches: Number(height[1]) * 12 + Number(height[2]) } : {}),
      ...(Number.isInteger(weight) && weight > 0 ? { weightPounds: weight } : {}),
      ...(p.country ? { country: p.country } : {}),
      ...(p.draft
        ? { draft: { year: p.draft[0], round: p.draft[1], pick: p.draft[2] } }
        : {}),
    };
  };

  return {
    async searchPlayers(term, limit) {
      store.sync();
      let found: PlayerSummary[] = [];
      let failure: unknown = null;
      try {
        found = await base.searchPlayers(term, limit);
      } catch (error) {
        failure = error;
      }
      // Newcomers the directory does not list yet, and everyone while it cannot be reached.
      const fresh = searchDirectory(
        [...store.profiles.values()].map((p) => ({
          personId: String(p.id),
          fullName: p.name,
          firstName: p.first,
          surname: p.last,
          isActive: true,
        })),
        term,
        limit,
      ).filter((p) => !found.some((f) => f.id === p.id));
      if (failure && !fresh.length) throw failure;
      const room = Math.max(limit - found.length, 0);
      // A full page of matches that leaves out a rostered player gives up its last place.
      const kept =
        found.length === limit && fresh.length ? found.slice(0, limit - 1) : found;
      return [
        ...kept,
        ...fresh.slice(0, Math.max(room, kept.length < found.length ? 1 : 0)),
      ].map((p) => {
        const m = store.members.get(Number(p.id));
        if (!m) return p;
        return {
          ...omit(p, 'team'),
          ...(m.team === null
            ? {}
            : { team: { abbreviation: currentTeamRef(m.team).abbreviation } }),
          ...(!p.position && m.pos ? { position: m.pos } : {}),
        };
      });
    },
    async getPlayerById(playerId) {
      store.sync();
      const m = store.members.get(Number(playerId));
      let player: PlayerProfile | null;
      try {
        player = await base.getPlayerById(playerId);
      } catch (error) {
        player = listed(playerId);
        if (!player) throw error;
      }
      player ??= listed(playerId);
      return player && present(m, player);
    },
    listPlayerSeasons: (id) => base.listPlayerSeasons(id),
    getPlayerSeasonStats: (id, season) => base.getPlayerSeasonStats(id, season),
    listPlayerSeasonStats: (id) => base.listPlayerSeasonStats(id),
    listPlayerGames: (id, season) => base.listPlayerGames(id, season),
  };
}
