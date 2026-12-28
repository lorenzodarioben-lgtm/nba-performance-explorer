<a href="https://nba-explorer.lorenzodarioben.workers.dev/" title="Open NBA Performance Explorer"><img src="docs/media/tipoff.webp" width="100%" alt="NBA Performance Explorer"></a>

<p align="center">
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/" title="Search players, teams and seasons"><img src="docs/media/launch.png" width="32%" alt="Open the app"></a>
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/explorer-film.mp4" title="Play the 44-second tour with video controls"><img src="docs/media/watch.png" width="32%" alt="Play the film"></a>
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/predictions/season" title="See how often your team wins in 10,000 simulated seasons"><img src="docs/media/model.png" width="32%" alt="Explore season predictions"></a>
</p>

<h1 align="center">Would you give Kawhi the last shot?</h1>

<p align="center"><strong>Philadelphia 90 &nbsp; · &nbsp; Toronto 90 &nbsp; · &nbsp; Game 7</strong><br>
Kawhi Leonard has missed 23 times. Toronto needs one basket.</p>

<a href="https://nba-explorer.lorenzodarioben.workers.dev/games/nba:0041800217" title="Open Philadelphia at Toronto, May 12, 2019"><img src="docs/media/game-seven.webp" width="100%" alt="All 39 Leonard attempts in order. He makes his 16th field goal on a fadeaway from the right side at the buzzer."></a>

<p align="center"><strong>● Make &nbsp; × Miss &nbsp; ◎ Latest shot</strong> &nbsp; · &nbsp; <a href="https://github.com/lorenzodarioben-lgtm/nba-performance-explorer/raw/refs/heads/main/docs/media/game-seven.mp4">Download replay</a> &nbsp; · &nbsp; <a href="https://nba-explorer.lorenzodarioben.workers.dev/games/nba:0041800217">Open the box score ↗</a></p>

<details>
<summary><strong>What does the box score miss?</strong> &nbsp; Open the last play</summary>

Leonard finished **16 for 39**. The [shot archive](backend/src/features/event-archive) puts attempt 39 on the right side, a two-point fadeaway with 0:00 left. The ball bounced four times on the rim before it fell. Toronto won **92–90**.

The replay plots the recorded coordinates in event order. Shots near the rim overlap. The clock shows game time, and the gaps between attempts are compressed.

[Explore Leonard’s entire playoff run](https://nba-explorer.lorenzodarioben.workers.dev/lab/shots?players=202695&season=2018-19&scope=playoffs) · [Follow Toronto through the bracket](https://nba-explorer.lorenzodarioben.workers.dev/games/bracket?season=2018-19)

</details>

## The film room

NBA Performance Explorer connects player game logs, shot locations and playoff brackets with machine learning forecasts. Start with a game you remember, then check the model’s outlook for the season ahead.

<a href="https://nba-explorer.lorenzodarioben.workers.dev/explorer-film.mp4" title="Play from the beginning with pause, seek and fullscreen controls"><img src="docs/media/tour.webp" width="100%" alt="Silent tour of the app, from Curry’s shot chart through player comparisons and the historical archive to simulated standings and forecast evaluation."></a>

<p align="center"><a href="https://nba-explorer.lorenzodarioben.workers.dev/explorer-film.mp4"><strong>▶ Play from the start</strong></a> &nbsp; · &nbsp; 44 seconds &nbsp; · &nbsp; Silent with captions</p>

Choose a timestamp to watch the scene. Hover over an app link for a clue or open it to investigate.

| Jump to a scene                                                                               | Try it in the app                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [00:08 · Shot Studio](https://nba-explorer.lorenzodarioben.workers.dev/explorer-film.mp4#t=8) | [Map Curry’s 2015–16 season](https://nba-explorer.lorenzodarioben.workers.dev/lab/shots?players=201939&season=2015-16&scope=regular-season&view=zones 'Above the break. Curry made 342 there and 57 from the corners.'). Which part of the arc supplied six times as many makes as both corners combined? |
| [00:18 · Comparison](https://nba-explorer.lorenzodarioben.workers.dev/explorer-film.mp4#t=18) | [Put Jokić beside Antetokounmpo](https://nba-explorer.lorenzodarioben.workers.dev/compare/recorded?players=203999,203507 'Compare the underlying numbers'). Find the widest gap, then check the units.                                                                                                    |
| [00:26 · Playoffs](https://nba-explorer.lorenzodarioben.workers.dev/explorer-film.mp4#t=26)   | [Rewind to Chicago in 1998](https://nba-explorer.lorenzodarioben.workers.dev/games/bracket?season=1997-98 'Indiana. Chicago took Game 7 by five points, 88–83.'). Who pushed the Bulls to seven games?                                                                                                    |
| [00:30 · Box score](https://nba-explorer.lorenzodarioben.workers.dev/explorer-film.mp4#t=30)  | [Open Kobe Bryant’s 81-point game](https://nba-explorer.lorenzodarioben.workers.dev/games/nba:0020500591 '18 points. Bryant made 18 of 20 free throws.'). How many of his points came at the line?                                                                                                        |

<details>
<summary><strong>Show the answers</strong></summary>

Curry hit **342** threes above the break and **57** from the corners. Chicago beat **Indiana** 88–83 in Game 7. Bryant scored **18** of his 81 points at the line, missing twice in 20 attempts.

</details>

## How much would you trust a 75% favorite?

Pick 100 games where a model gives the favorite roughly a three-in-four chance. How many wins would convince you that its probabilities are accurate?

<details>
<summary><strong>Reveal the result from 935 games</strong></summary>

About **75 wins per 100**. In the 70–80% band, the model predicted **74.69%** on average. The favorites won **74.97%** of those games. A model that regularly wins 90 out of 100 in this band would be underselling its favorites.

</details>

### Two models picked different winners 222 times

<a href="https://nba-explorer.lorenzodarioben.workers.dev/predictions/record" title="Inspect the forecast track record"><img src="docs/media/scoreboard.png" width="100%" alt="Out of 6,150 games the two models disagreed 222 times. Each was right 111 times."></a>

Both picked **66.20%** of winners correctly. The newer blend did a little better at assigning probabilities. When an underdog wins, a model that gave it a 40% chance takes a smaller penalty than one that gave it 5%. That penalty is called **log loss**.

<details>
<summary><strong>Compare all five seasons and the next 452 games</strong></summary>

Each annual test uses earlier dates to predict later games. Lower log loss is better.

| Regular season           |    Original |       Blend | Extra correct picks |
| ------------------------ | ----------: | ----------: | ------------------: |
| 2021–22                  |     0.63479 |     0.63152 |                 +13 |
| 2022–23                  |     0.64329 |     0.64317 |                  −6 |
| 2023–24                  |     0.60835 |     0.60691 |                  −3 |
| 2024–25                  |     0.60290 |     0.60067 |                  +4 |
| 2025–26                  |     0.59783 |     0.59625 |                  −8 |
| **Five seasons**         | **0.61743** | **0.61571** |               **0** |
| 2026–27, first 452 games |     0.63527 |     0.64001 |                   0 |

The advantage reversed in the partial season. These are retrospective tests. The app keeps a separate ledger for predictions published before tipoff.

[Study design](ml/PASS_5D_PROTOCOL.md) · [Evaluation](ml/PASS_5D_REPORT.md) · [Raw results](ml/PASS_5D_RESULTS.json)

</details>

[**Explore 10,000 simulated finishes →**](https://nba-explorer.lorenzodarioben.workers.dev/predictions/season 'Open the season outlook') Pick a team and compare its playoff chances with its title chances. Check the snapshot date to see which results the model knew.

## Inside the project

- **Find a shot.** The [event archive](backend/src/features/event-archive) stores shots, plays and lineup stints by season. The [shot table](backend/src/features/event-archive/shot-table.ts) lets the app filter a season before it builds individual shot records. Coverage varies by year.
- **Forecast a game.** The [Python models](ml/d_models.py) account for opponent strength, scoring, rest and recent workload. The [simulation](ml/b_sim.py) carries game probabilities through the remaining schedule.
- **Serve the result.** A [Cloudflare Worker](scorefast/preview.mjs) serves precomputed data and dated snapshots. The [React interface](frontend/src) and [Express API](backend/src) share [TypeScript contracts](packages/contracts).

### Run locally

Use Node.js 22.12 or later in the 22.x series and npm.

```sh
git clone https://github.com/lorenzodarioben-lgtm/nba-performance-explorer.git
cd nba-performance-explorer
npm ci
npm run dev
```

Open [localhost:5173](http://localhost:5173). Vite proxies API requests to port 3001. Development starts with player fixtures. See [provider settings](backend/.env.example) for other sources. A fresh clone omits private runtime state and deployed forecast snapshots.

Run `npm run validate` for formatting, lint, module casing, visual assets, type checks, tests and the production build.

---

[**Open NBA Performance Explorer**](https://nba-explorer.lorenzodarioben.workers.dev/) · [Season archive](https://nba-explorer.lorenzodarioben.workers.dev/history) · [Forecast record](https://nba-explorer.lorenzodarioben.workers.dev/predictions/record) · [CI](https://github.com/lorenzodarioben-lgtm/nba-performance-explorer/actions/workflows/ci.yml)

Independent, non-commercial portfolio project. NBA, team and player marks and imagery belong to their respective owners. [Sources and usage limits](docs/release/RIGHTS_REVIEW_3.3.md)
