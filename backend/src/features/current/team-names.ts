import type { LeagueTeamRef } from '@nba-performance-explorer/contracts';

/** Current franchises, with the names the league's own files use for them. */
const TEAMS: readonly (readonly [number, string, string])[] = [
  [1610612737, 'ATL', 'Atlanta Hawks'],
  [1610612738, 'BOS', 'Boston Celtics'],
  [1610612739, 'CLE', 'Cleveland Cavaliers'],
  [1610612740, 'NOP', 'New Orleans Pelicans'],
  [1610612741, 'CHI', 'Chicago Bulls'],
  [1610612742, 'DAL', 'Dallas Mavericks'],
  [1610612743, 'DEN', 'Denver Nuggets'],
  [1610612744, 'GSW', 'Golden State Warriors'],
  [1610612745, 'HOU', 'Houston Rockets'],
  [1610612746, 'LAC', 'LA Clippers'],
  [1610612747, 'LAL', 'Los Angeles Lakers'],
  [1610612748, 'MIA', 'Miami Heat'],
  [1610612749, 'MIL', 'Milwaukee Bucks'],
  [1610612750, 'MIN', 'Minnesota Timberwolves'],
  [1610612751, 'BKN', 'Brooklyn Nets'],
  [1610612752, 'NYK', 'New York Knicks'],
  [1610612753, 'ORL', 'Orlando Magic'],
  [1610612754, 'IND', 'Indiana Pacers'],
  [1610612755, 'PHI', 'Philadelphia 76ers'],
  [1610612756, 'PHX', 'Phoenix Suns'],
  [1610612757, 'POR', 'Portland Trail Blazers'],
  [1610612758, 'SAC', 'Sacramento Kings'],
  [1610612759, 'SAS', 'San Antonio Spurs'],
  [1610612760, 'OKC', 'Oklahoma City Thunder'],
  [1610612761, 'TOR', 'Toronto Raptors'],
  [1610612762, 'UTA', 'Utah Jazz'],
  [1610612763, 'MEM', 'Memphis Grizzlies'],
  [1610612764, 'WAS', 'Washington Wizards'],
  [1610612765, 'DET', 'Detroit Pistons'],
  [1610612766, 'CHA', 'Charlotte Hornets'],
];
const BY_ID = new Map(TEAMS.map((t) => [t[0], t]));
const BY_NAME = new Map<string, number>([
  ...TEAMS.map((t) => [t[2].toLowerCase(), t[0]] as const),
  ['los angeles clippers', 1610612746],
]);
const BY_CODE = new Map(TEAMS.map((t) => [t[1], t[0]]));

export const TEAM_COUNT = TEAMS.length;
export const isTeam = (id: number) => BY_ID.has(id);
export const teamIdByName = (name: string) => BY_NAME.get(name.trim().toLowerCase());
export const teamIdByCode = (code: string) => BY_CODE.get(code);
export const teamCode = (id: number) => BY_ID.get(id)?.[1] ?? 'UNK';
export const currentTeamRef = (id: number): LeagueTeamRef => ({
  id: `nba:${id}`,
  abbreviation: teamCode(id),
  name: BY_ID.get(id)?.[2] ?? `Team ${id}`,
});

const NICKNAMES = /(Trail Blazers|\S+)$/;
export const teamProfile = (teamId: number) => {
  const { abbreviation, name } = currentTeamRef(teamId);
  const nickname = NICKNAMES.exec(name)![1]!;
  return { abbreviation, name: nickname, city: name.slice(0, -nickname.length).trim() };
};
