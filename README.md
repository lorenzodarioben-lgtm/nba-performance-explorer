<a href="https://nba-explorer.lorenzodarioben.workers.dev/lab/shots?players=201939&amp;season=2015-16&amp;scope=regular-season">
  <img src="docs/media/curry.png" width="100%" alt="NBA Performance Explorer. Read the game. Stephen Curry’s 2015–16 three-point shot chart, cropped to the frontcourt. Orange marks show makes, hollow marks show misses. Season totals include long heaves.">
</a>

<h1 align="center">NBA Performance Explorer</h1>

<p align="center">
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/"><img src="docs/media/open.png" width="32%" alt="Open the site"></a>
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/explorer-film.mp4"><img src="docs/media/film.png" width="32%" alt="Play the 44-second film"></a>
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/lab/shots?players=201939&amp;season=2015-16&amp;scope=regular-season"><img src="docs/media/shots.png" width="32%" alt="Explore Curry’s shots"></a>
</p>

<p align="center">A basketball research desk for tracing a season down to a single shot.<br>
<a href="https://nba-explorer.lorenzodarioben.workers.dev/explorer-film.mp4">Watch the tour</a> &nbsp; / &nbsp; 44 seconds &nbsp; / &nbsp; silent with captions &nbsp; / &nbsp; 3.5 MB</p>

## One fewer make. Four hundred more points.

In 2015–16, Stephen Curry made **403 twos** and **402 threes**. Cover the arc on the chart and you lose almost exactly half his baskets. You also lose three fifths of his points from the field.

<a href="https://nba-explorer.lorenzodarioben.workers.dev/lab/shots?players=201939&amp;season=2015-16&amp;scope=regular-season&amp;view=zones"><img src="docs/media/split.png" width="100%" alt="Curry made 403 of 712 twos for 806 points and 402 of 886 threes for 1,206 points. That is 1.13 versus 1.36 points per attempt, excluding free throws."></a>

**Where did the gap come from?** [Switch to zones](https://nba-explorer.lorenzodarioben.workers.dev/lab/shots?players=201939&season=2015-16&scope=regular-season&view=zones). His two corners combined for 57 makes. Above the break he hit **342**, exactly six times as many. Two backcourt makes finish the count.

The corners were more accurate. Volume tells the other half of the story. [Open his season](https://nba-explorer.lorenzodarioben.workers.dev/players/201939?season=2015-16) to put those 1,598 attempts back into individual games.

## Four stops in the archive

| Start here                                                                                                                        | What to look for                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| [**1998** · Chicago’s last run](https://nba-explorer.lorenzodarioben.workers.dev/games/bracket?season=1997-98)                    | Trace the Bulls back from the title. Which series took them all the way to Game 7?                                                    |
| [**2006** · Toronto at Los Angeles](https://nba-explorer.lorenzodarioben.workers.dev/games/nba:0020500591)                        | Bryant scored 81. Check the quarter scores to see how far the Lakers trailed at halftime, then find his free throws in the box score. |
| [**Two MVPs** · Jokić and Antetokounmpo](https://nba-explorer.lorenzodarioben.workers.dev/compare/recorded?players=203999,203507) | Start with the widest gap on the comparison chart. Read the underlying values before deciding what separates them.                    |
| [**Pick a year** · Season navigator](https://nba-explorer.lorenzodarioben.workers.dev/history)                                    | Choose a decade and follow a season into the archive. Check the source index before comparing eras.                                   |

## Can a forecast improve without picking another winner?

**Yes.** Over five regular seasons, two models picked the same number of winners. On the 222 games where they disagreed, each won 111.

<a href="https://nba-explorer.lorenzodarioben.workers.dev/predictions/record"><img src="docs/media/record.png" width="100%" alt="2021–22 through 2025–26. In 6,150 retrospective games both models picked 66.20% correctly. The blend reduced log loss from 0.61743 to 0.61571."></a>

A 51% call and a 95% call earn the same credit when the favorite wins. **Log loss** charges much more for the second call when the favorite loses. The blend improved that score in all five seasons. It slipped behind on the next 452 games, a partial season reported separately in the [evaluation](ml/PASS_5D_REPORT.md).

[Open the season outlook](https://nba-explorer.lorenzodarioben.workers.dev/predictions/season) to see 10,000 simulated finishes. Check the snapshot date, then [open the track record](https://nba-explorer.lorenzodarioben.workers.dev/predictions/record). Historical tests use earlier dates to predict later games. The separate pre-tip ledger records forecasts issued before games began.

<details>
<summary><strong>Read the annual results</strong> · lower log loss is better</summary>

| Season  | Previous model |   Blend | Change in correct picks |
| ------- | -------------: | ------: | ----------------------: |
| 2021–22 |        0.63479 | 0.63152 |                     +13 |
| 2022–23 |        0.64329 | 0.64317 |                      −6 |
| 2023–24 |        0.60835 | 0.60691 |                      −3 |
| 2024–25 |        0.60290 | 0.60067 |                      +4 |
| 2025–26 |        0.59783 | 0.59625 |                      −8 |

[Study design](ml/PASS_5D_PROTOCOL.md) · [Full results](ml/PASS_5D_RESULTS.json) · [Model code](ml/d_models.py)

</details>

## From a box score to your screen

| Layer         | Where to read the code                                                                                                                                                                                             |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Records**   | The [league archive](backend/src/features/league) holds seasons and games. The [event archive](backend/src/features/event-archive) adds shots, plays and lineup stints where available. Coverage varies by season. |
| **Research**  | [TypeScript builders](scripts/build-edge-data.mjs) prepare common queries ahead of time. [Python models](ml) produce dated forecasts and evaluation records.                                                       |
| **Delivery**  | The [Cloudflare Worker](scorefast/preview.mjs) serves prebuilt data and published snapshots. If updates stop, a saved forecast can still load. Its cutoff tells you which games it includes.                       |
| **Interface** | The [React app](frontend/src) and [Express API](backend/src) share [TypeScript contracts](packages/contracts). The links above preserve the player, season and view in the URL.                                    |

## Run it locally

Use Node.js 22.12 or newer within the 22.x series and npm.

```sh
git clone https://github.com/lorenzodarioben-lgtm/nba-performance-explorer.git
cd nba-performance-explorer
npm ci
npm run dev
```

Open [localhost:5173](http://localhost:5173). Vite forwards API calls to port 3001. Development uses player fixtures by default. See the [provider settings](backend/.env.example) for other sources. The public deployment also has forecast snapshots and private runtime state that a fresh clone lacks.

Run `npm run validate` for formatting, lint, module casing, asset checks, types, tests and the production build.

---

Independent, non-commercial portfolio project. NBA, team and player imagery and marks belong to their respective owners. [Sources and usage limits](docs/release/RIGHTS_REVIEW_3.3.md) · [Back to the court](https://nba-explorer.lorenzodarioben.workers.dev/)
