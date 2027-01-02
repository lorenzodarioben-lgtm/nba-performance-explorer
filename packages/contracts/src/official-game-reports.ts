import { LeagueGameDetailResponseSchema } from './league-games.js';

// A small, reviewed supplement to the team and player logs. Apply on both API
// and client reads so older edge snapshots benefit without replacing live data.
// https://www.nba.com/game/det-vs-den-0028300255
const denver = [34, 40, 39, 32, 14, 12, 13];
const detroit = [38, 36, 34, 37, 14, 12, 15];

// NBA official scorer's report, FINAL BOX, page 1, Sunday Dec 20 2026.
// https://statsdmz.nba.com/pdfs/20261220/20261220_WASBKN_book.pdf
const rotations = [
  {
    team: 'nba:1610612764',
    starters: [
      'Kyshawn George',
      'Anthony Davis',
      'Alex Sarr',
      'AJ Dybantsa',
      'Trae Young',
    ],
    absent: [
      ['1629028', 'Deandre Ayton'],
      ['1630264', 'Anthony Gill'],
    ],
  },
  {
    team: 'nba:1610612751',
    starters: [
      'Trey Murphy III',
      'Julius Randle',
      "Day'Ron Sharpe",
      'Danny Wolf',
      'Mikel Brown Jr.',
    ],
    absent: [
      ['1643548', 'Tyler Bilodeau'],
      ['1631169', 'Josh Minott'],
    ],
  },
] as const;

/** Parse first, then fill gaps only in the corresponding verified final. */
export function parseGameDetail(input: unknown) {
  const detail = LeagueGameDetailResponseSchema.parse(input);
  const { game, box, notes } = detail;
  if (game.status !== 'final') return detail;
  if (
    game.id === 'nba:0028300255' &&
    game.date === '1983-12-13' &&
    game.home.team.id === 'nba:1610612743' &&
    game.away.team.id === 'nba:1610612765' &&
    game.home.score === denver.reduce((a, b) => a + b) &&
    game.away.score === detroit.reduce((a, b) => a + b) &&
    game.overtimePeriods === 3 &&
    !detail.lineScore
  ) {
    detail.lineScore = {
      source: 'archive',
      periods: denver.map((home, i) => ({ period: i + 1, home, away: detroit[i]! })),
    };
    detail.notes = notes.filter(
      (n) => n !== 'No verified period scores could be loaded for this game.',
    );
  }
  if (
    game.id === 'nba:0022600400' &&
    game.date === '2026-12-20' &&
    game.home.team.id === rotations[1].team &&
    game.away.team.id === rotations[0].team &&
    game.home.score === 105 &&
    game.away.score === 102 &&
    box?.source === 'archive'
  ) {
    for (const { team, starters, absent } of rotations) {
      const side = box.teams.find((t) => t.team.id === team);
      if (!side || !side.addsUp) continue;
      const played = side.players.filter((p) => p.status === 'played');
      if (
        played.every((p) => p.starter === null) &&
        starters.every((name) => played.some((p) => p.name === name))
      ) {
        for (const p of played) p.starter = starters.some((name) => name === p.name);
      }
      for (const [playerId, name] of absent) {
        if (
          side.players.length >= 25 ||
          box.teams.some((t) =>
            t.players.some((p) => p.playerId === playerId || p.name === name),
          )
        )
          continue;
        side.players.push({
          playerId,
          name,
          starter: false,
          position: null,
          status: 'did-not-play',
          note: "DNP - Coach's Decision",
          minutes: null,
          stats: {},
        });
      }
    }
    if (
      box.teams.every(
        (t) =>
          t.players.filter((p) => p.starter).length === 5 &&
          t.players.some((p) => p.status === 'did-not-play'),
      )
    ) {
      detail.notes = notes.filter(
        (n) => !n.startsWith('NBA.com’s game box score could not be reached:'),
      );
      const source =
        'Starters and nonparticipants from the official NBA scorer’s report, 20 Dec 2026.';
      if (!detail.notes.includes(source) && detail.notes.length < 10)
        detail.notes.push(source);
    }
  }
  return detail;
}
