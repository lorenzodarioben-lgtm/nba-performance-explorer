/**
 * Repeatable live-game observation and deterministic replay harness.
 *
 * Usage:
 *   node scripts/observe-live-game.mjs --mode=replay
 *   node scripts/observe-live-game.mjs --mode=live --base=http://localhost:3002 [--duration-sec=120]
 *
 * - In `replay` mode: drives the real Express league router + NbaLiveClient against a
 *   deterministic mock NBA CDN feed stepping one game through:
 *     scheduled -> live (Q3) -> live (OT) -> final -> post-final 1-pt stat correction
 *   and asserts every HTTP response, status label, score, line score, and cache TTL behavior.
 * - In `live` mode: polls a running server's `/api/league/games` and `/api/league/standings/current`
 *   to observe real scheduled -> live -> final transitions when an NBA game is in progress.
 */
import assert from 'node:assert/strict';
import express from 'express';
import { createLeagueRouter } from '../backend/dist/features/league/league-router.js';
import { LeagueService } from '../backend/dist/features/league/league-service.js';
import { NbaLiveClient } from '../backend/dist/features/league/league-live.js';

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? 'true'];
  }),
);
const mode = args.get('mode') ?? 'replay';

function buildFeedState(stage) {
  const gameId = '0022600999';
  const date = '2026-12-22';
  const home = {
    teamId: 1610612738,
    teamTricode: 'BOS',
    teamName: 'Celtics',
    teamCity: 'Boston',
    wins: 20,
    losses: 8,
  };
  const away = {
    teamId: 1610612752,
    teamTricode: 'NYK',
    teamName: 'Knicks',
    teamCity: 'New York',
    wins: 18,
    losses: 10,
  };

  const stages = {
    scheduled: {
      gameStatus: 1,
      gameStatusText: '7:00 pm ET',
      period: 0,
      clock: '',
      hScore: 0,
      aScore: 0,
      hPeriods: [],
      aPeriods: [],
      starPts: 0,
    },
    live_q3: {
      gameStatus: 2,
      gameStatusText: 'Q3 04:15',
      period: 3,
      clock: 'PT04M15.00S',
      hScore: 76,
      aScore: 73,
      hPeriods: [26, 28, 22],
      aPeriods: [24, 29, 20],
      starPts: 24,
    },
    live_ot: {
      gameStatus: 2,
      gameStatusText: 'OT 01:08',
      period: 5,
      clock: 'PT01M08.00S',
      hScore: 112,
      aScore: 110,
      hPeriods: [26, 28, 24, 26, 8],
      aPeriods: [24, 29, 25, 26, 6],
      starPts: 36,
    },
    final: {
      gameStatus: 3,
      gameStatusText: 'Final/OT',
      period: 5,
      clock: '',
      hScore: 116,
      aScore: 113,
      hPeriods: [26, 28, 24, 26, 12],
      aPeriods: [24, 29, 25, 26, 9],
      starPts: 38,
    },
    final_corrected: {
      gameStatus: 3,
      gameStatusText: 'Final/OT',
      period: 5,
      clock: '',
      hScore: 117,
      aScore: 113,
      hPeriods: [26, 28, 24, 26, 13],
      aPeriods: [24, 29, 25, 26, 9],
      starPts: 39,
    },
  };
  const s = stages[stage];
  const makePlayers = (pts, isHome) =>
    s.gameStatus === 1
      ? []
      : [
          {
            personId: isHome ? 1628369 : 1628973,
            name: isHome ? 'Jayson Tatum' : 'Jalen Brunson',
            status: 'ACTIVE',
            starter: '1',
            position: isHome ? 'F' : 'G',
            played: '1',
            statistics: {
              minutesCalculated: 'PT40M',
              points: isHome ? s.starPts : 30,
              fieldGoalsMade: isHome ? 13 : 11,
              fieldGoalsAttempted: 24,
              threePointersMade: 4,
              threePointersAttempted: 10,
              freeThrowsMade: isHome ? s.starPts - 30 : 4,
              freeThrowsAttempted: isHome ? s.starPts - 28 : 5,
              reboundsOffensive: 2,
              reboundsDefensive: 6,
              reboundsTotal: 8,
              assists: 6,
              steals: 1,
              blocks: 1,
              turnovers: 2,
              foulsPersonal: 3,
              plusMinusPoints: isHome ? 4 : -4,
            },
          },
          {
            personId: isHome ? 1627759 : 1626157,
            name: isHome ? 'Jaylen Brown' : 'Karl-Anthony Towns',
            status: 'ACTIVE',
            starter: '1',
            position: isHome ? 'G' : 'C',
            played: '1',
            statistics: {
              minutesCalculated: 'PT38M',
              points: pts - (isHome ? s.starPts : 30),
              fieldGoalsMade: Math.floor((pts - (isHome ? s.starPts : 30)) / 2),
              fieldGoalsAttempted: 45,
              threePointersMade: 0,
              threePointersAttempted: 4,
              freeThrowsMade: (pts - (isHome ? s.starPts : 30)) % 2,
              freeThrowsAttempted: 4,
              reboundsOffensive: 5,
              reboundsDefensive: 15,
              reboundsTotal: 20,
              assists: 12,
              steals: 3,
              blocks: 2,
              turnovers: 5,
              foulsPersonal: 8,
              plusMinusPoints: isHome ? 3 : -3,
            },
          },
        ];

  return {
    schedule: {
      leagueSchedule: {
        seasonYear: '2026-27',
        gameDates: [
          {
            gameDate: '12/22/2026 00:00:00',
            games: [
              {
                gameId,
                gameDateEst: `${date}T00:00:00Z`,
                gameDateTimeUTC: '2026-12-23T00:00:00Z',
                gameStatus: s.gameStatus,
                gameStatusText: s.gameStatusText,
                gameLabel: '',
                gameSubLabel: '',
                isNeutral: false,
                arenaName: 'TD Garden',
                arenaCity: 'Boston',
                homeTeam: {
                  ...home,
                  score: s.hScore,
                  wins: home.wins + (s.gameStatus === 3 ? 1 : 0),
                },
                awayTeam: {
                  ...away,
                  score: s.aScore,
                  losses: away.losses + (s.gameStatus === 3 ? 1 : 0),
                },
              },
            ],
          },
        ],
      },
    },
    scoreboard: {
      scoreboard: {
        gameDate: date,
        games: [
          {
            gameId,
            gameTimeUTC: '2026-12-23T00:00:00Z',
            gameStatus: s.gameStatus,
            gameStatusText: s.gameStatusText,
            period: s.period,
            gameClock: s.clock,
            homeTeam: {
              ...home,
              score: s.hScore,
              wins: home.wins + (s.gameStatus === 3 ? 1 : 0),
            },
            awayTeam: {
              ...away,
              score: s.aScore,
              losses: away.losses + (s.gameStatus === 3 ? 1 : 0),
            },
          },
        ],
      },
    },
    boxscore: {
      game: {
        gameId,
        gameTimeUTC: '2026-12-23T00:00:00Z',
        gameStatus: s.gameStatus,
        gameStatusText: s.gameStatusText,
        period: s.period,
        gameClock: s.clock,
        arena: { arenaName: 'TD Garden', arenaCity: 'Boston' },
        attendance: 19156,
        officials: [{ name: 'Scott Foster' }],
        homeTeam: {
          ...home,
          score: s.hScore,
          periods: s.hPeriods.map((score, i) => ({ period: i + 1, score })),
          players: makePlayers(s.hScore, true),
          statistics: { points: s.hScore },
        },
        awayTeam: {
          ...away,
          score: s.aScore,
          periods: s.aPeriods.map((score, i) => ({ period: i + 1, score })),
          players: makePlayers(s.aScore, false),
          statistics: { points: s.aScore },
        },
      },
    },
  };
}

async function runReplay() {
  let stage = 'scheduled';
  let nowMs = Date.parse('2026-12-22T23:55:00Z');
  const fetcher = async (url) => {
    const u = String(url);
    const data = buildFeedState(stage);
    const body = u.includes('scheduleLeagueV2')
      ? data.schedule
      : u.includes('todaysScoreboard')
        ? data.scoreboard
        : u.includes('boxscore_')
          ? data.boxscore
          : null;
    if (!body) return new Response('Not found', { status: 404 });
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'last-modified': new Date(nowMs).toUTCString(),
      },
    });
  };

  const live = new NbaLiveClient({
    fetchImpl: fetcher,
    now: () => nowMs,
    timeoutMs: 3000,
  });
  const app = express();
  app.use('/api/league', createLeagueRouter(new LeagueService(), live));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const get = async (path) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`);
    assert.equal(r.status, 200, `Expected 200 for ${path}, got ${r.status}`);
    return r.json();
  };

  const transitions = [];
  try {
    // 1. Scheduled
    const g1 = await get('/api/league/games?date=2026-12-22');
    const game1 = g1.games.find((g) => g.id === 'nba:0022600999');
    assert.equal(game1.status, 'scheduled');
    assert.equal(game1.home.score, null);
    transitions.push({ stage, status: game1.status, score: null });

    // 2. Live Q3 (advance clock beyond 20s cache TTL)
    stage = 'live_q3';
    nowMs += 65_000;
    const g2 = await get('/api/league/games?date=2026-12-22');
    const game2 = g2.games.find((g) => g.id === 'nba:0022600999');
    assert.equal(game2.status, 'live');
    assert.equal(game2.period, 3);
    assert.equal(game2.home.score, 76);
    const d2 = await get('/api/league/games/nba:0022600999');
    assert.equal(d2.lineScore.periods.length, 3);
    transitions.push({
      stage,
      status: game2.status,
      period: game2.period,
      score: `${game2.away.score}-${game2.home.score}`,
    });

    // 3. Live OT
    stage = 'live_ot';
    nowMs += 65_000;
    const g3 = await get('/api/league/games?date=2026-12-22');
    const game3 = g3.games.find((g) => g.id === 'nba:0022600999');
    assert.equal(game3.status, 'live');
    assert.equal(game3.period, 5);
    assert.equal(game3.home.score, 112);
    const d3 = await get('/api/league/games/nba:0022600999');
    assert.equal(d3.lineScore.periods.length, 5);
    transitions.push({
      stage,
      status: game3.status,
      period: game3.period,
      score: `${game3.away.score}-${game3.home.score}`,
    });

    // 4. Final (OT)
    stage = 'final';
    nowMs += 65_000;
    const g4 = await get('/api/league/games?date=2026-12-22');
    const game4 = g4.games.find((g) => g.id === 'nba:0022600999');
    assert.equal(game4.status, 'final');
    assert.equal(game4.home.score, 116);
    assert.equal(game4.away.score, 113);
    const d4 = await get('/api/league/games/nba:0022600999');
    assert.equal(d4.game.home.score, 116);
    assert.equal(d4.box.teams.find((t) => t.home).addsUp, true);
    transitions.push({
      stage,
      status: game4.status,
      score: `${game4.away.score}-${game4.home.score}`,
      addsUp: true,
    });

    // 5. Post-final 1-point stat correction (advance clock past 300s final cache TTL)
    stage = 'final_corrected';
    nowMs += 310_000;
    const d5 = await get('/api/league/games/nba:0022600999');
    assert.equal(d5.game.home.score, 117);
    assert.equal(d5.box.teams.find((t) => t.home).players[0].stats.pts, 39);
    assert.equal(d5.box.teams.find((t) => t.home).addsUp, true);
    transitions.push({
      stage,
      status: d5.game.status,
      score: `${d5.game.away.score}-${d5.game.home.score}`,
      starPts: 39,
    });

    console.log(JSON.stringify({ mode: 'replay', ok: true, transitions }, null, 2));
  } finally {
    server.close();
  }
}

async function runLive() {
  const base = (args.get('base') ?? 'http://localhost:3002').replace(/\/$/, '');
  const durationSec = Number(args.get('duration-sec') ?? 60);
  const pollSec = Number(args.get('poll-sec') ?? 20);
  const end = Date.now() + durationSec * 1000;
  const seen = [];

  while (Date.now() <= end) {
    const r = await fetch(`${base}/api/league/games`);
    assert.equal(r.status, 200, `Live scoreboard returned HTTP ${r.status}`);
    const body = await r.json();
    const liveGames = body.games.filter((g) => g.status === 'live');
    const summary = {
      at: new Date().toISOString(),
      date: body.date,
      total: body.games.length,
      live: liveGames.map(
        (g) =>
          `${g.away.team.abbreviation} ${g.away.score} @ ${g.home.team.abbreviation} ${g.home.score} (P${g.period} ${g.clock})`,
      ),
      finals: body.games.filter((g) => g.status === 'final').length,
      scheduled: body.games.filter((g) => g.status === 'scheduled').length,
    };
    seen.push(summary);
    console.log(JSON.stringify(summary));
    if (liveGames.length === 0) {
      console.log(
        'No live game currently in progress; run during game hours (e.g. 7:00 pm ET) to observe real transitions.',
      );
      break;
    }
    if (Date.now() + pollSec * 1000 > end) break;
    await new Promise((res) => setTimeout(res, pollSec * 1000));
  }
  console.log(JSON.stringify({ mode: 'live', observations: seen.length }));
}

if (mode === 'replay') await runReplay();
else if (mode === 'live') await runLive();
else throw new Error(`Unknown mode: ${mode}`);
