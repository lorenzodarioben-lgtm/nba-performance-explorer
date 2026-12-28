<p align="center"><a href="https://nba-explorer.lorenzodarioben.workers.dev/" title="Open NBA Performance Explorer">
<picture>
  <source media="(prefers-color-scheme: light) and (prefers-reduced-motion: reduce)" srcset="docs/media/banner-day-still.webp">
  <source media="(prefers-color-scheme: light)" type="image/avif" srcset="docs/media/banner-day.avif">
  <source media="(prefers-color-scheme: light)" srcset="docs/media/banner-day-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/banner-night-still.webp">
  <source type="image/avif" srcset="docs/media/banner-night.avif">
  <img src="docs/media/banner-night-still.webp" width="100%" alt="Read the game. A ball bounces four times on the rim and drops through the net. 6,411,677 shots. One of them is about to drop.">
</picture></a></p>

<p align="center"><sub>Four bounces, as on 12 May 2019. GitHub’s dark theme has the arena. The light theme has the driveway where everybody practiced it.</sub></p>

<p align="center">
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/"><img src="docs/media/go-site.svg" width="32.5%" alt="Open the site"></a>
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/explorer-film.mp4"><img src="docs/media/go-film.svg" width="32.5%" alt="Watch the film, 44 silent seconds with captions"></a>
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/lab/shots?players=201939&season=2015-16&scope=regular-season"><img src="docs/media/go-shots.svg" width="32.5%" alt="Find a shot, starting with Curry’s 402 threes"></a>
</p>

<p align="center">
  <a href="https://github.com/lorenzodarioben-lgtm/nba-performance-explorer/actions/workflows/ci.yml"><img src="https://github.com/lorenzodarioben-lgtm/nba-performance-explorer/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <img src="https://img.shields.io/badge/TypeScript-strict-b91c1c?labelColor=17171c" alt="TypeScript, strict">
  <img src="https://img.shields.io/badge/React-Vite-b91c1c?labelColor=17171c" alt="React and Vite">
  <img src="https://img.shields.io/badge/Python-3.12-b91c1c?labelColor=17171c" alt="Python 3.12">
  <img src="https://img.shields.io/badge/served_from-Cloudflare_Workers-b91c1c?labelColor=17171c" alt="Served from Cloudflare Workers">
</p>

<h1 align="center">Thirty-one seasons of basketball, one shot at a time</h1>

Pick a night you remember. This site has the box score back to 1983 and, from 1996 on, the spot on the floor where every shot left somebody’s hands. You can replay a season’s standings, open a playoff series game by game, put two players on the same scale, or ask how often your team wins the title when the rest of this season is played ten thousand times.

| In the archive |                                                                               |
| -------------: | :---------------------------------------------------------------------------- |
|  **6,411,677** | shots with a shooter, a clock and a result, 1996–97 to December 2026          |
| **18,528,244** | play-by-play events, whose final scores match in 38,447 of 38,460 games       |
|  **1,148,432** | stretches of play with the ten players who were on the floor                  |
|     **52,492** | regular-season and playoff games in the box-score archive, 1983–84 to 2025–26 |
|  **5.2 bytes** | the average space one of those shots takes up                                 |

<p align="center"><a href="https://nba-explorer.lorenzodarioben.workers.dev/explorer-film.mp4" title="Play the 44-second film">
<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/film-still.webp">
  <source type="image/avif" srcset="docs/media/film.avif">
  <img src="docs/media/film-still.webp" width="100%" alt="A quick look through seven rooms of the site: shot studio, playoff bracket, standings race, film room, comparison, record book and season outlook.">
</picture></a></p>

<p align="center"><sub>Seven rooms in fifteen seconds. <a href="https://nba-explorer.lorenzodarioben.workers.dev/explorer-film.mp4"><b>The full film</b></a> runs 44 seconds, silent, with captions and a scrub bar.</sub></p>

**About the strips of floor.** Between the sections of this page the ball keeps moving. Together the eight strips are one real game, six minutes at a time: Raptors at Lakers, 22 January 2006. A mark goes up for every basket and free throw. Gold is Kobe Bryant, purple is every other Laker, red is Toronto. Keep an eye on the number at the right.

<img src="docs/media/q1.svg" width="100%" alt="First quarter, 12:00 to 6:00. Lakers 11, Raptors 19. Bryant has 4.">

## The last shot

Game 7, tied at 90, 4.2 seconds left. Kawhi Leonard has already taken 38 shots and missed 23 of them. Do you give him the ball?

<p align="center"><a href="https://nba-explorer.lorenzodarioben.workers.dev/games/nba:0041800217" title="Open the box score of Game 7">
<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/game-still.webp">
  <source type="image/avif" srcset="docs/media/game.avif">
  <img src="docs/media/game-still.webp" width="100%" alt="Leonard’s 39 attempts drawn as arcs over the court in the order he took them, 16 made and 23 missed. The last one, in gold, drops at the buzzer: Toronto 92, Philadelphia 90.">
</picture></a></p>

Every arc starts where the archive says the shot was taken, and they appear in the order he took them. Red went in, gray did not. The gold one is a fadeaway from 15 feet on the right side, over a seven-footer, with 0:00 on the clock.

<details>
<summary><b>Guess first:</b> how had he shot in the fourth quarter before that one?</summary>

<br>

**Five for eight.** The 23 misses make him sound cold, but most of them came earlier.

| Quarter | Shots | Made |
| :------ | ----: | ---: |
| First   |     9 |    3 |
| Second  |     7 |    3 |
| Third   |    14 |    4 |
| Fourth  |     9 |    6 |

He finished 16 for 39 with 41 points, and Toronto went on to win the title. The height of each arc in the picture is drawn for looks, because nobody records it. The starting points, order, makes and misses are data.

</details>

[Open the box score](https://nba-explorer.lorenzodarioben.workers.dev/games/nba:0041800217) · [Walk through the whole series](https://nba-explorer.lorenzodarioben.workers.dev/games/series/2018-19-r2-PHI-TOR?game=7) · [Map his entire playoff run](https://nba-explorer.lorenzodarioben.workers.dev/lab/shots?players=202695&season=2018-19&scope=playoffs)

<img src="docs/media/q2.svg" width="100%" alt="First quarter, 6:00 to 0:00. Lakers 29, Raptors 36. Bryant has 14.">

## The shot that disappeared

Here are thirty years of regular-season shots, one season after another. A taller column means more of that season’s shots came from that spot. Black columns are twos, red columns are threes. Watch the middle of the floor sink.

<p align="center"><a href="https://nba-explorer.lorenzodarioben.workers.dev/history/eras" title="Compare the eras on the site">
<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/seasons-still.webp">
  <source type="image/avif" srcset="docs/media/seasons.avif">
  <img src="docs/media/seasons-still.webp" width="100%" alt="A court covered in columns, one season at a time from 1996-97 to 2025-26. The black mid-range columns sink while red columns rise along the three-point line and tallest in the corners. Mid-range falls from 29.8 to 10.0 percent of shots, threes rise from 21.2 to 41.5 percent.">
</picture></a></p>

In 1999–2000, 38% of all shots were mid-range jumpers. Last season it was 10%. Threes went the other way, and the two lines crossed in 2014–15, the year Golden State won its first title with Stephen Curry.

<details>
<summary><b>Guess first:</b> when did a three start being worth more than a long two?</summary>

<br>

**It always was.** In 1997–98 an average three brought in 1.04 points and an average mid-range shot 0.78. Last season it was 1.08 against 0.83. Players did not suddenly get better at threes. The arithmetic had been sitting in the box scores the whole time, and the two lines still took until 2014–15 to cross.

| Season  | Mid-range share | Points per try | Three-point share | Points per try |
| :------ | --------------: | -------------: | ----------------: | -------------: |
| 1997–98 |           36.7% |           0.78 |             16.0% |           1.04 |
| 2003–04 |           35.6% |           0.76 |             18.7% |           1.04 |
| 2009–10 |           31.4% |           0.80 |             22.2% |           1.06 |
| 2014–15 |           26.2% |           0.79 |             26.8% |           1.05 |
| 2019–20 |           13.3% |           0.81 |             38.4% |           1.07 |
| 2025–26 |           10.0% |           0.83 |             41.5% |           1.08 |

The film starts a year earlier than this table. In 1996–97 the league was playing its third and last season with a shorter three-point line, which is why the first frame shows more threes than the second.

Shots from within four feet are left out of the columns, though not out of the percentages. They would tower over everything else, and older seasons log many of them at exactly the same point under the rim.

</details>

[Compare eras](https://nba-explorer.lorenzodarioben.workers.dev/history/eras) · [Load any season into the shot studio](https://nba-explorer.lorenzodarioben.workers.dev/lab/shots)

<img src="docs/media/q3.svg" width="100%" alt="Second quarter, 12:00 to 6:00. Lakers 32, Raptors 44. Bryant still has 14.">

## Fifty-five to forty-one

The game on the strips is going badly for the Lakers. They trail by 14 at the half, and 2:05 into the third quarter it is 18. Then one player outscores the other team by himself.

<a href="https://nba-explorer.lorenzodarioben.workers.dev/games/nba:0020500591"><img src="docs/media/race.svg" width="100%" alt="Second-half points, 22 January 2006. Kobe Bryant climbs to 55 while the whole Toronto team reaches 41. The Lakers were down 18 early in the third quarter and level at 85 before it ended."></a>

Bryant scored 55 after halftime. Toronto scored 41. The Lakers were level late in the third quarter and won 122–104.

<details>
<summary><b>Guess first:</b> 81 stood as the highest game in this archive for twenty years. Who passed it?</summary>

<br>

**Bam Adebayo**, with 83 for Miami against Washington on 10 March 2026. The [record book](https://nba-explorer.lorenzodarioben.workers.dev/history/record-book) keeps the whole chain of marks for games since 1983, so you can see who held each one and for how long. Wilt Chamberlain’s 100 is from 1962, long before the first box score here, so the page calls its list an archive record and not an all-time one.

</details>

If you remember one of these nights, it is one click away:

| The night                                                                                | What happened                                     |
| :--------------------------------------------------------------------------------------- | :------------------------------------------------ |
| [10 March 2026](https://nba-explorer.lorenzodarioben.workers.dev/games/nba:0022500938)   | Bam Adebayo scores 83 against Washington          |
| [26 January 2024](https://nba-explorer.lorenzodarioben.workers.dev/games/nba:0022300634) | Luka Dončić scores 73 in Atlanta                  |
| [12 May 2019](https://nba-explorer.lorenzodarioben.workers.dev/games/nba:0041800217)     | Leonard’s ball bounces four times                 |
| [24 March 2017](https://nba-explorer.lorenzodarioben.workers.dev/games/nba:0021601076)   | Devin Booker scores 70 in Boston, and loses       |
| [22 January 2006](https://nba-explorer.lorenzodarioben.workers.dev/games/nba:0020500591) | Bryant’s 81                                       |
| [24 April 1994](https://nba-explorer.lorenzodarioben.workers.dev/games/nba:0029301097)   | David Robinson scores 71 on the season’s last day |
| [28 March 1990](https://nba-explorer.lorenzodarioben.workers.dev/games/nba:0028900931)   | Michael Jordan scores 69 in Cleveland             |

<img src="docs/media/q4.svg" width="100%" alt="Second quarter, 6:00 to 0:00. Lakers 49, Raptors 63. Bryant has 26.">

## Nine rooms

Each card opens a page of the site that already has something in it. Change the player, team or season from there. The address bar keeps up with every choice, so whatever you find can be sent to somebody as a link.

<p align="center">
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/lab/shots?players=201939&season=2015-16&scope=regular-season"><img src="docs/media/door-shots.svg" width="32.5%" alt="Shot studio: Curry’s 2015-16, all 1,598 attempts"></a>
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/games/series/2018-19-r2-PHI-TOR?game=7"><img src="docs/media/door-series.svg" width="32.5%" alt="Film room: Philadelphia and Toronto, game by game"></a>
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/games/bracket?season=1997-98"><img src="docs/media/door-bracket.svg" width="32.5%" alt="Playoff bracket: Chicago’s sixth title, spring 1998"></a>
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/standings/race?season=2015-16"><img src="docs/media/door-race.svg" width="32.5%" alt="Standings race: a whole season, a line for each team"></a>
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/history/record-book"><img src="docs/media/door-record.svg" width="32.5%" alt="Record book: who held the mark, and who took it"></a>
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/compare/recorded?players=203999,203507"><img src="docs/media/door-compare.svg" width="32.5%" alt="Comparison: two MVPs measured on one ruler"></a>
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/history/eras"><img src="docs/media/door-eras.svg" width="32.5%" alt="Eras: how the league has scored since 1983"></a>
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/predictions/season"><img src="docs/media/door-outlook.svg" width="32.5%" alt="Season outlook: ten thousand finishes for your team"></a>
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/predictions/record"><img src="docs/media/door-track.svg" width="32.5%" alt="Track record: what the forecast got right and wrong"></a>
</p>

<details>
<summary><b>Something to look for in each room</b></summary>

<br>

1. **Shot studio.** Curry made 402 threes in 2015–16. Switch to zones and see how few came from the corners. (57.)
2. **Film room.** Philadelphia won its three games by a total of 37 points. Which one was the blowout?
3. **Playoff bracket.** Chicago’s last title nearly ended a round early. Find the team that took the Bulls to seven games. (Indiana. Chicago won Game 7 by five.)
4. **Standings race.** Press play and watch Cleveland, the eventual champion, come out of the East pack.
5. **Record book.** Change the category from points to assists or blocks and see how old the marks are.
6. **Comparison.** Jokić and Antetokounmpo, both MVPs. Find the category where they are nearly the same.
7. **Eras.** Scoring sank through the 1990s and came all the way back. Find the lowest season.
8. **Season outlook.** Choose your team. Compare its chance of making the playoffs with its chance of winning the title.
9. **Track record.** Look at the games issued before tipoff, which are the ones that count.

</details>

There is more behind the menus: [lineups](https://nba-explorer.lorenzodarioben.workers.dev/lab/lineups/nba), [league leaders](https://nba-explorer.lorenzodarioben.workers.dev/leaders), a [research workbench](https://nba-explorer.lorenzodarioben.workers.dev/lab/workbench), a [game calendar](https://nba-explorer.lorenzodarioben.workers.dev/history/calendar), and [My NBA](https://nba-explorer.lorenzodarioben.workers.dev/my-nba) for keeping favorites. Nothing asks you to register. Favorites stay in your browser, and you can export them to a file.

### Forty-three banners

One for each champion since 1984. Fifteen franchises have at least one, and the Lakers have nine.

<a href="https://nba-explorer.lorenzodarioben.workers.dev/history/champions"><img src="docs/media/rafters.svg" width="100%" alt="Forty-three championship banners swaying under the roof, from Boston in 1984 to New York in 2026."></a>

The list is worked out from the archived Finals games, then compared with the league’s franchise records and with Wikipedia. All 43 agree.

<img src="docs/media/q5.svg" width="100%" alt="Third quarter, 12:00 to 6:00. Lakers 65, Raptors 77. Bryant has 41.">

## Ten thousand seasons

The season is not over, so the site finishes it, ten thousand times. Each run plays out the remaining schedule with the forecast’s win probabilities, settles the play-in and the bracket, and crowns somebody. This arena has one seat for each run.

<a href="https://nba-explorer.lorenzodarioben.workers.dev/predictions/season"><img src="docs/media/crowd.svg" width="100%" alt="An arena with ten thousand seats colored by simulated champion, using results through 27 December 2026. Boston 3,869, San Antonio 3,627, Houston 884, Lakers 327, Detroit 304, Oklahoma City 205, Denver 184 and twelve teams with fewer."></a>

Boston is the favorite with 3,869 seats, and still loses in 61 runs out of 100. Eleven teams have no seat at all. This picture is a snapshot from 27 December 2026. The [season outlook](https://nba-explorer.lorenzodarioben.workers.dev/predictions/season) has the current one and says when it was made.

### Does 70% mean 70%?

A forecast that says 70% should be right about seven times in ten. If it is right nine times in ten it was too shy, and that is a fault too. So the test is to collect all the games that got a similar number and count.

<a href="https://nba-explorer.lorenzodarioben.workers.dev/predictions/record"><img src="docs/media/calibration.svg" width="100%" alt="Left: ten groups of games as basketballs lying close to a diagonal line that marks a perfect forecast. Right: 222 games where the simpler model and the newer blend disagreed, split 111 to 111."></a>

This covers 6,150 regular-season games across five seasons. Each was forecast using only games from earlier dates.

<details>
<summary><b>Guess first:</b> how much better did the newer, more complicated model do at picking winners?</summary>

<br>

**It did not.** Both picked 66.20% of winners. They disagreed about 222 games and each was right in 111 of them.

What the blend did improve, slightly, is the size of its mistakes. Log loss punishes a forecast for being sure and wrong, and lower is better. The blend scores 0.61571 against 0.61743, with a 95% interval for the change of −0.00289 to −0.00054.

| Regular season           | Simpler model | Newer blend | Extra winners picked |
| :----------------------- | ------------: | ----------: | -------------------: |
| 2021–22                  |       0.63479 |     0.63152 |                  +13 |
| 2022–23                  |       0.64329 |     0.64317 |                   −6 |
| 2023–24                  |       0.60835 |     0.60691 |                   −3 |
| 2024–25                  |       0.60290 |     0.60067 |                   +4 |
| 2025–26                  |       0.59783 |     0.59625 |                   −8 |
| **Five seasons**         |   **0.61743** | **0.61571** |                **0** |
| 2026–27, first 452 games |       0.63527 |     0.64001 |                    0 |

In the first 452 games of this season the advantage turned around.

</details>

### Where it was wrong

Before each of the last five postseasons, what chance did the model give the team that won?

| Champion             | Its chance | Its rank |
| :------------------- | ---------: | -------: |
| 2022 · Golden State  |       1.4% |      9th |
| 2023 · Denver        |       5.0% |      6th |
| 2024 · Boston        |      60.9% |      1st |
| 2025 · Oklahoma City |      56.1% |      1st |
| 2026 · New York      |       3.6% |      5th |

Two of five. Golden State in 2022 is a fair example of what a model built on past games can miss. Klay Thompson had been out until January, and Stephen Curry had missed the last month of the season. By June both were back. These numbers were rebuilt afterward from the games available at the time. The site keeps a separate count of forecasts that were issued before tipoff, and that one is still short.

[Study design](ml/PASS_5D_PROTOCOL.md) · [Full evaluation](ml/PASS_5D_REPORT.md) · [Raw results](ml/PASS_5D_RESULTS.json)

<img src="docs/media/q6.svg" width="100%" alt="Third quarter, 6:00 to 0:00. Lakers 91, Raptors 85. Bryant has 53.">

## Five bytes a shot

This is the archive’s record of Leonard’s last shot. Written out as text it takes 271 bytes. Six million of those would be about 1.8 GB, far too much to keep in a repository. The shots here take up 33 MB.

<img src="docs/media/bytes.svg" width="100%" alt="The full text record of one shot, 271 bytes long, squeezing down to five red blocks.">

There is no database behind them. Each season is a single file, and most of the saving comes from never writing down something that can be worked out:

- **Columns, not rows.** All the clocks sit together, then all the players, then all the x positions. Similar values next to each other compress well.
- **Differences, not values.** A shot’s time is stored as seconds since the previous one. A small number fits in one byte.
- **Short codes for repeated words.** “Fadeaway Jump Shot” is written once per season, and after that it is a single byte.
- **No distance at all.** It follows from x and y. The packer recomputes it for every shot, and refuses to build the file if the answer disagrees with the league’s.

Then Brotli squeezes what is left. A SHA-256 fingerprint for every file sits in the [manifest](backend/src/features/event-archive), and a file that does not match is never read. The format is in [`shot-table.ts`](backend/src/features/event-archive/shot-table.ts), and a whole season of about 220,000 shots opens into 4 MB of memory.

### Checked against the box score

The league publishes shot charts and box scores separately, and they do not always agree. So for each game the archive adds up every player’s makes, attempts and threes from the shots, and compares.

| What happened                                                             |  Games |
| :------------------------------------------------------------------------ | -----: |
| Shots and box score agree                                                 | 38,013 |
| They disagreed, and the play-by-play settled it                           |    407 |
| Nothing settled it, so the shots stay as published and the game is marked |     40 |

A shot is never invented to make a total come out right. All but one of the 40 marked games are from before 2007–08. In all, 600 shots missing from the charts were recovered from the play-by-play, and each one carries a flag saying so.

<img src="docs/media/q7.svg" width="100%" alt="Fourth quarter, 12:00 to 6:00. Lakers 105, Raptors 94. Bryant has 64.">

## The playbook

Nearly all the work happens before you arrive. History is checked and packed once. The models are trained offline and only their results are published. When you click something, a server looks it up or filters what is already prepared.

<img src="docs/media/playbook.svg" width="100%" alt="A chalkboard play. NBA.com records go to reconcile, then pack and pin, and also to offline training and ten thousand simulated finishes. Both lead to the server, which answers your browser.">

<details>
<summary><b>The same play in text</b></summary>

```mermaid
flowchart LR
  N[NBA.com records] --> R[Reconcile<br/>shots against box scores]
  R --> P[Pack and pin<br/>columns, Brotli, SHA-256]
  R --> T[Train offline<br/>Python, earlier dates only]
  T --> S[Play it out<br/>10,000 finishes, dated]
  P --> W[Serve<br/>Cloudflare Worker or Express]
  S --> W
  B[Your browser<br/>React] -. asks .-> W
  W -. answers .-> B
  C[Shared contracts<br/>Zod] --- W
  C --- B
```

| Part                                       | What it does                                                                           |
| :----------------------------------------- | :------------------------------------------------------------------------------------- |
| [`packages/contracts`](packages/contracts) | The shape of every reply, written once in Zod. The server and the browser both use it. |
| [`backend`](backend/src)                   | Express API, the archives, and the scripts that build and reconcile them.              |
| [`frontend`](frontend/src)                 | React, TypeScript, Vite, TanStack Query, Tailwind and Recharts.                        |
| [`scorefast`](scorefast)                   | The Cloudflare Worker that serves the public site.                                     |
| [`ml`](ml)                                 | Python: features, models, the season simulation, and the studies that grade them.      |
| [`portable`](portable)                     | A Docker setup for running the whole thing on one machine.                             |

</details>

### Calls that could have gone the other way

| The call                                       | Why                                                                                      | What it costs                                                                                  |
| :--------------------------------------------- | :--------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------- |
| **Files, not a database, for history**         | The past does not change. Files can be fingerprinted, reviewed and cloned with the code. | A home-made format needs its own reader and tests, and a correction means rebuilding a season. |
| **Mark a bad game and leave it alone**         | A shot invented to balance a total would look exactly like a real one.                   | 40 games have shot charts that do not add up, and the site has to say so.                      |
| **Train offline and publish the results**      | The public site needs no Python, and a forecast cannot change while you are reading it.  | It gets old. Every forecast page has to show the date of its last known game.                  |
| **Keep the blend that picks no extra winners** | Its probabilities are a little better, and it passed a test that was fixed in advance.   | A lot more machinery for 0.0017 of log loss.                                                   |
| **A Worker in public, Express at home**        | The Worker runs close to the reader, and Express is easier to develop against.           | Some calculations exist twice and have to be kept in step.                                     |
| **Put every choice in the address**            | Any view can be bookmarked, shared or opened from this page.                             | Old links have to keep working, so parameter names are hard to change.                         |
| **No accounts**                                | Nothing to sign up for and nothing personal to look after.                               | Your favorites do not follow you to another device unless you export them.                     |

The longer reasoning, including the choices that were later reversed, is in the [decision records](docs/DECISIONS.md).

## Run it yourself

You need Node.js 22.12 or later in the 22 line, and npm.

```sh
git clone https://github.com/lorenzodarioben-lgtm/nba-performance-explorer.git
cd nba-performance-explorer
npm ci
npm run dev
```

Then open [localhost:5173](http://localhost:5173). The archives are in the clone, so history, shots, brackets and the record book work offline. Player pages start on sample data. [`backend/.env.example`](backend/.env.example) explains how to use a live source. The current season forecast is not in the clone, because it is published separately.

| Command            | What it does                                                                                      |
| :----------------- | :------------------------------------------------------------------------------------------------ |
| `npm run dev`      | Starts the site on 5173 and the API on 3001                                                       |
| `npm run validate` | Formatting, lint, file names, images, types, tests and a production build. CI runs the same line. |
| `npm run e2e`      | Drives the site in a real browser, including accessibility checks                                 |

At the time of writing `validate` runs 1,222 unit and component tests: 575 for the interface, 647 for the server and the archives. They cover the refusals as well as the results. The archive will not read a file whose fingerprint is wrong, and it will not accept an update that would lose a game.

<details>
<summary><b>Find your way around the code</b></summary>

<br>

| If you want to see                        | Open                                                                                      |
| :---------------------------------------- | :---------------------------------------------------------------------------------------- |
| How a shot is packed into five bytes      | [`event-archive/shot-table.ts`](backend/src/features/event-archive/shot-table.ts)         |
| How shots are checked against a box score | [`event-archive/shot-reconcile.ts`](backend/src/features/event-archive/shot-reconcile.ts) |
| What the API promises                     | [`packages/contracts/src`](packages/contracts/src)                                        |
| The shot studio’s screens                 | [`features/shot-archive`](frontend/src/features/shot-archive)                             |
| The forecast pages                        | [`features/predictions`](frontend/src/features/predictions)                               |
| The models and their blend                | [`ml/d_models.py`](ml/d_models.py)                                                        |
| The ten thousand seasons                  | [`ml/b_sim.py`](ml/b_sim.py)                                                              |
| What the edge does with a request         | [`scorefast/preview.mjs`](scorefast/preview.mjs)                                          |
| Where every dataset came from             | [Data integration report](docs/expansion5/DATA_INTEGRATION_REPORT.md)                     |
| How the pictures on this page were made   | [`scripts/readme`](scripts/readme)                                                        |

</details>

<img src="docs/media/q8.svg" width="100%" alt="Fourth quarter, 6:00 to 0:00. Lakers 122, Raptors 104. Bryant has 81.">

## Final score

Lakers 122, Raptors 104, and 81 next to one name. If you skipped the strips on the way down, scroll back up. The whole game is there, every basket at the minute it was scored.

**What this site does not do.** It is worth knowing before you lean on a number:

- Shot locations start in 1996–97. Before that there are only box scores, and for eleven of the earliest seasons too many player lines are incomplete, so those seasons show team results only.
- A missing number stays missing. Most games of 1983–85 have no steals, blocks or turnovers on record. The site leaves a gap there and does not count zero.
- The main forecast does not know who is injured. There is an experiment with injury reports, and it is labeled as one.
- Forecasts are for reading about basketball. They are not betting advice.
- Results for the current season can lag behind the real ones. The page says how old its copy is.

**Rights.** This is an independent, non-commercial project with no connection to the NBA. Team names, logos and player photographs belong to their owners, and appearing here does not license them to anyone else. The statistics come from NBA.com, Wikipedia (CC BY-SA 4.0) and the other sources listed in the [rights review](docs/release/RIGHTS_REVIEW_3.3.md). The fonts are Saira Condensed, Barlow and JetBrains Mono, all under the SIL Open Font License.

<p align="center">
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/"><b>Open the site</b></a> &nbsp;·&nbsp;
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/lab/shots"><b>Find a shot</b></a> &nbsp;·&nbsp;
  <a href="https://nba-explorer.lorenzodarioben.workers.dev/predictions/season"><b>See your team’s chances</b></a>
</p>

<p align="center"><sub>Designed and built by <b>Lorenzo Dario Ben</b></sub></p>
