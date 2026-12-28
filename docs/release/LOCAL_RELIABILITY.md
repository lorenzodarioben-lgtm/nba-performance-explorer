# Local reliability checklist

Reviewed on 25 December 2026, on top of 952133d, with Node 22.19.0. All changes are local: no commit, deployment or hosted setting was touched.

## Who is playing, and what changed

Rosters, moves, injury reports, starting groups, schedule changes and portraits update by themselves while the server runs. No roster, photo or season year is edited by hand.

| What          | Source                                         | How often                                                                                              |
| ------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Injury report | The league's official report                   | About a minute after each quarter hour when a game is within a day and a half; otherwise every 3 hours |
| Starters      | NBA.com's daily starting groups                | Every 3 minutes from 90 minutes before tip-off, every 20 minutes earlier that day                      |
| Moves         | NBA.com transactions                           | Every 20 minutes by day, hourly overnight (Eastern time)                                               |
| Rosters       | NBA.com player list, plus each team's own page | Every 30 minutes by day; one team every 45 minutes as a cross-check                                    |
| Schedule      | NBA.com season schedule                        | Every 30 minutes, every 10 near a tip-off                                                              |
| Portraits     | NBA.com headshots                              | Next games' players first, 10 at a time; then every two weeks, daily after a move                      |

An open page asks every 25 seconds whether anything changed and reloads only what did.

### Settings

| Setting                     | Meaning                                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `NBA_CURRENT_DIR`           | Writable folder for this data. Defaults to `current` inside `NBA_REFRESH_DIR`; with neither set, the feature is off |
| `NBA_CURRENT_UPDATES=false` | Stop fetching; pages keep showing what is held, with its age                                                        |
| `NBA_DATA_PROVIDER`         | Must be `nba-stats`; the fixture provider never collects                                                            |

### Commands

- `npm run refresh:current -- --dir <folder>`: bring everything except portraits up to date once, with the same code and lock as the server. Add `--only injuries,lineups` for some steps. Safe while the server runs.
- `npm run known-at -- --game 0022600012 --at 2026-12-25T21:15:00Z --dir <folder>`: what this app held at that moment, as JSON. `--basis published` also admits reports published by then but fetched later, each marked `reconstructed`. Also served at `/api/current/games/<id>/known-at?at=<UTC time>`.
- `npm run import:reports -- --date 2026-12-23 --times 1:00PM,5:30PM --dir <new folder>`: read up to 12 past reports into a folder of their own. It refuses a folder that holds collected data.

Example: a player is listed questionable in the 6:00 report and out in the 6:45 report. Asked for 6:15, the answer is questionable, and it stays so whatever arrives later. A report published at 6:00 but fetched at 7:00 is not in the default answer for 6:30.

### After sleep, a restart or an outage

- Each source fails alone. A bad, partial or older answer is refused, the last verified data stays, and the next try waits longer each time, up to about an hour.
- On waking or restarting, whatever is overdue is fetched at once. The latest eight missed injury reports are read; starting groups go back five days. Both are marked as read later.
- Files are only added to, or replaced whole. A line cut short by a crash is ignored.

### Turning it on when hosted (not done here)

It needs `NBA_DATA_PROVIDER=nba-stats`, one instance, a writable folder and a server that does not sleep. On a plan without a persistent disk the history, including "known at" answers, starts again at each restart. On a plan that sleeps, nothing is collected while asleep. Access to NBA.com from a hosted address is unproven. Rights to show NBA.com portraits and injury reports publicly have not been checked.

### Limits

- Only the league decides when a team reports. Before that the page says the report is not in, and shows the last game's starters under that name.
- NBA.com keeps no public history of starting groups or of when a roster changed, so those can only be known from the moment this app first saw them.
- A trade can appear in the transactions log hours after the news. Rumours are not used.
- Verified figures go live at once; only the ones NBA.com's own feeds dispute are held back. See the next section.

## This season's data now

Accepted through games of **23 December 2026** (US date): 452 regular-season games. There were no games on 24 December.

Held back: **minutes and plus-minus for 17 players**, all from MIL–MIN on 23 December (0022600432). NBA.com's two box scores for that game agree on every other figure. For four of the 17 (AJ Green, Bones Hyland, Jericho Sims, Kel'el Ware) its season table is also behind its box scores.

- Those players are left out of minutes, per-36 and plus-minus rankings. Points, rebounds, shooting and the rest stand. Leaders, player, comparison and game pages say so, and `/explore/coverage#cov-status` lists every name.
- `/api/league/pending` gives the same list. It empties by itself when a later refresh finds the feeds agree.
- The copy shipped with the app still ends on 22 December (437 games). The first refresh brings it up to date.

## What must ship

Not in Git yet, and needed for the build to work:

- All of `backend/src/features/event-archive` (code, fixtures and 95 data files, 125 MB; the largest is 3.3 MB). `data/index.json` holds the checksum of the other 94, and the server refuses a file that does not match.
- Every other new source file under `backend/src`, `frontend/src`, `packages/contracts/src`, `scripts` and `e2e`, and the changed `backend/src/features/league/data` files.
- `.gitattributes`, which now marks the event files as binary. Without it Git could change their bytes.

`npm run build` copies the data into `backend/dist` and builds the research results there; nothing else is read at run time. Leave out `test-results`, `NBA_ASSETS`, `debug.log` (all ignored) and `docs/visual-polish` videos.

## Restarting the local preview

`npm run build`, then in PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File test-results\preview-pass4.ps1
```

It serves http://localhost:3003 with real data, fixtures off and refresh on, and keeps its history in `test-results/preview-current`. Stop the running server first: one server per history folder.

## Coverage, before and after

"Before" is commit 952133d. Counts come from the archive files themselves.

| Data                                               | Before             | After                                                                                       |
| -------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------- |
| Seasons and games                                  | 43 seasons, 52,492 | 44 seasons, 52,929 (2026–27: 437 games through 22 December)                                 |
| Player box lines                                   | 1,081,244          | 1,091,568                                                                                   |
| Box scores that do not add up                      | 752                | 1 (0028400274, CHI @ NJN: NBA.com and Basketball Reference disagree on field-goal attempts) |
| Standings race, team season, bracket and Film Room | 2023–24 only       | Every season since 1983–84                                                                  |
| Playoff seeds                                      | 2024 only          | All 43 completed postseasons                                                                |
| Playoff and play-in quarter scores                 | 82 games           | 3,412 of 3,412 games (3,375 playoff, 37 play-in), each adding up to its final               |
| Play-in games                                      | None               | All 37 since 2019–20, on the bracket and as game pages                                      |
| Quarter scores and attendance on older game pages  | From 2019–20       | Requested from NBA Stats for any season; shown only when the periods add up to the final    |

### Shots, plays and lineups since 1996–97

Before this work the archive held shots for 82 games (the 2018 playoffs, 13,816 attempts), no plays and one lineup study. "Matching" means the shots add up to every player's box-score line.

| Competition    | Games played | Shots held | Matching the box | Attempts  | Plays held | Plays reaching the final score | Lineups that pass every check |
| -------------- | ------------ | ---------- | ---------------- | --------- | ---------- | ------------------------------ | ----------------------------- |
| Regular season | 35,983       | 35,983     | 35,944           | 6,010,693 | 35,983     | 35,972                         | 35,964                        |
| Playoffs       | 2,440        | 2,440      | 2,439            | 394,429   | 2,440      | 2,438                          | 2,439                         |
| Play-in        | 37           | 37         | 37               | 6,555     | 37         | 37                             | 36                            |

- Of the attempts, 5,668,846 have a court position, 737,839 were recorded only as at the rim, and 4,992 have no usable position. They are counted and labelled, never drawn at a guessed spot.
- Shots were compared with plays by player, period and result in all 38,460 games. In 15 games of 1996–97 the plays gave Melvin Booker or Lionel Simmons a second, nameless ID; they are now credited as in the box score and shot chart. Eleven games still differ by one or a few attempts, two of them already flagged. They are left as published, because the time on the clock alone does not prove a match.
- The 40 games whose shots do not match stay in, flagged. The 21 games left out of lineups lower the "games counted" figure on each lineup page.
- Regular-season lineup ratings are NBA.com's own from 2007–08. Earlier seasons, playoffs and play-ins are rebuilt from plays and labelled "Rebuilt". Against NBA.com's figures, rebuilt minutes agree within 0.4, possessions differ by 2.5–8.5% and net rating by 0.7–2.0 points on average.

## Checklist

| Area                                        | State                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scoreboard, calendar and game detail        | Done. Observed on real games on 22 December (US date). Quarters still to come are left out rather than shown as 0–0. Old games no longer ask the CDN for files it never had, which used to mark a working source as down. Starters read "not published" when the source gives none.                     |
| Seeds                                       | Done. Each season's order follows its published records and the seeding rule of the time, and must agree with every first-round pairing, the second-round halves and Game 1 hosts. Where records leave several orders possible, the published playoff rank must name one; otherwise no seeds are shown. |
| Standings race                              | Done. A link that names only a West team opens the West. Cut lines follow table position, so ties no longer draw them twice or drop them.                                                                                                                                                               |
| Season refresh                              | Done. Validated data only: a snapshot is refused if it loses a game, reopens a settled box score, has too many open boxes, or disagrees with standings. A crashed worker's lock is taken over at once; a live worker's never is. Malformed interval settings fall back to defaults.                     |
| Phone layout and accessibility              | Done. The team-season table no longer widens the page and can be scrolled by keyboard. The smoke test compared against a width that grows with the overflow, so it could not see this; it now compares with the real screen width.                                                                      |
| Shot Studio, game shot maps, plays, lineups | Done for every season since 1996–97, from committed files, without a request to NBA.com. Two seasons can be compared side by side, each against its own league.                                                                                                                                         |
| Team hub summary                            | Done. The banner on a team page used to show 2023–24 figures under any season's label; it now follows the chosen season.                                                                                                                                                                                |
| Quick changes of filters                    | Done. Changing two filters before the page redrew could undo the first one. One shared address hook now keeps both, on all 51 places that read the address.                                                                                                                                             |
| Lost connection                             | Done. The app says it is offline, and the last choice loads by itself on reconnecting.                                                                                                                                                                                                                  |
| Closing search with Escape                  | Done. It worked only while the text field had focus, so it failed after a tap beside the field or in the instant the box opened.                                                                                                                                                                        |
| Narrow phones, 320 and 390 pixels           | Done. The menu button was pushed off the screen on every page. Long saved titles, export buttons and rigid grids widened the story editor, Shot Studio, the Workbench and the Comparison Lab. All 82 route examples now fit, with no label broken mid-word.                                             |
| Loading a refresh                           | Done. It ran in one block of up to 2.8 seconds, and in the playoffs would have reread all 44 seasons. It now runs in short steps (156 ms at most here) with identical results.                                                                                                                          |
| Records and honours after a refresh         | Done. All-time records and honours take in the refreshed season without a rebuild, with the same result as a full computation.                                                                                                                                                                          |
| Health checks under load                    | Done. Fifteen heavy requests arriving together held a health check back for 2.8 seconds. API requests now take turns, so the check gets through between them.                                                                                                                                           |
| Browser-test evidence                       | Done. Test screenshots go to the ignored `e2e/.artifacts` folder instead of overwriting `docs/visual-polish`.                                                                                                                                                                                           |

## Remaining limits

| Limit                                                        | Impact                                                                          | Evidence                                                                                                                                 | Next action                                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Box score 0028400274                                         | One 1984–85 game is flagged as not adding up                                    | The two sources give different NJN attempts                                                                                              | Correct it only with a third source, such as a newspaper box                        |
| Shots, plays and lineups before 1996–97                      | Those views say the data does not exist                                         | NBA.com returned none for samples of every season from 1983–84 to 1995–96; the same request for 1996–97 returned 459 plays and 172 shots | None available from the current sources                                             |
| 40 games whose shots differ from the box, 21 without lineups | Flagged where shown; left out of lineup totals                                  | NBA.com's own files disagree with each other                                                                                             | Check again only if NBA.com restates them                                           |
| Some old team marks                                          | The team's abbreviation stands in a plain badge (619 of 1,253 team seasons)     | No verified mark for that team and season                                                                                                | Add marks only once their season is verified                                        |
| Render Free (0.15 CPU, 512 MB)                               | Refresh speed and memory there are unproven                                     | Measured on this computer only                                                                                                           | After deploying with refresh on, watch memory and `/api/health` through one refresh |
| Refreshed data on Render Free                                | Lost at each restart, when the shipped archive is served until the next refresh | The free plan has no persistent disk                                                                                                     | Commit a newer archive from time to time                                            |

## Turning on automatic refresh (hosted, not done here)

1. Deploy a build that includes these changes and check `/api/health` and `/api/league/status`.
2. Set `NBA_REFRESH_DIR` to a writable folder, for example `/tmp/nba-refresh`, and `NBA_AUTO_REFRESH=true`. Optional: `NBA_REFRESH_INTERVAL_MS` (six hours by default, one minute at least) and `NBA_REFRESH_INITIAL_DELAY_MS` (one minute).
3. After the first run, `/api/league/status` should name a "runtime refresh" slot and the refresh worker should read "current". A failed run keeps the data already served and retries after 5 to 80 minutes.

To roll back, remove `NBA_AUTO_REFRESH` and `NBA_REFRESH_DIR` and restart: the shipped archive is served again. To drop one bad refresh only, delete `active.json` in the refresh folder and restart.

Run one instance only. Before a second season rollover, ship the completed season in the committed archive.

## Reproducing the data

- `node scripts/audit-league.mjs`: per-season counts, missing metrics, incomplete and quarantined games.
- `npx tsx backend/src/scripts/build-league-postseason.ts --cache <folder> --write`: play-in games and quarter scores. About 25 minutes without a cache.
- `node scripts/observe-live-game.mjs --mode=replay`: a simulated game from tip-off through overtime and a later correction.
- `node scripts/verify-refresh-and-resources.mjs --live-refresh`: a real refresh with memory, health and restart checks, beside a do-nothing control server that shows when the computer itself was busy.
- `npx tsx backend/src/scripts/build-event-archive.ts --seasons 2026-27 --write --sources <folder>`: shots, plays and lineups for one season; then `--seasons "" --index`.

The archive holds supplemental player lines from Basketball Reference; each season's summary keeps their URLs, dates and digests. Rebuilding those seasons from NBA Stats alone would drop them.

## Checks on the final build

| Check                                                | Result                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Formatting, lint, types, file-name case, images      | Pass. No errors; the lint warnings are about development hot reload                                                                                                                                                                                                                                                                                                                                                  |
| Unit tests                                           | 562 frontend and 625 backend, all pass                                                                                                                                                                                                                                                                                                                                                                               |
| Browser tests, desktop and phone (400)               | 395 pass, 5 skipped. The skips are mouse-only liquid effects, which phones replace with a still ball, and one check that sets its own four screen widths and so runs once. In the last complete run (398 tests) another program held the processor at 100%: 382 passed first time and 11 ran out of time, then passed when run again one at a time. The two extra tests come from splitting one long scan; see below |
| Seven numeric journeys on live data                  | All pass on desktop and phone, with 12 further checks for broken links, quick changes, lost connection, private notes, print and narrow screens                                                                                                                                                                                                                                                                      |
| Every route example at 320 and 390 pixels, live data | 82 pages at each width: nothing wider than the screen, no label broken mid-word                                                                                                                                                                                                                                                                                                                                      |
| Production smoke and NBA.com connection              | Pass; all four NBA.com endpoints answer. One smoke run on the overloaded computer stopped when Wikipedia's awards page timed out; the next passed all 119 requests                                                                                                                                                                                                                                                   |
| Real refresh under browsing load                     | Promoted without a restart and kept after one. Peak memory for server and worker together 465 MB of the 512 MB limit, sampled about once a second across every process (an earlier, coarser measurement read 424 MB). None of 163 health checks failed; the slowest took 0.83 s, against 73 ms on a do-nothing server beside it, while 15 uncached requests arrived at once                                          |
| Refresh compared with an independent build           | Identical: 437 games, 9,613 player lines, 76,456 attempts, with the new day's plays and lineups                                                                                                                                                                                                                                                                                                                      |
| Simulated live game                                  | Scheduled, live, overtime, final and a later one-point correction, all as expected                                                                                                                                                                                                                                                                                                                                   |
| First request for a player page (LeBron James)       | 481 ms, against 15,357 ms before this work                                                                                                                                                                                                                                                                                                                                                                           |
| Server memory after every page's requests            | 257 MB, against 316 MB before                                                                                                                                                                                                                                                                                                                                                                                        |

The three load-sensitive browser tests, and what was done:

- Liquid ball, layout and recovery (`liquid-physics.spec.ts`): the two-minute limit was reached after the animation had finished, while a full-screen video that nothing checks was being encoded. The recording is gone; the test takes 13 to 30 seconds.
- Liquid ball, real swipes (`liquid-archive.spec.ts`): four timed samples could miss a short-lived droplet. Every drawn frame is now checked, on a page clock that a busy computer cannot stretch. No assertion was dropped.
- Accessibility scan of `/lab/recorded`: scanning a 363-row table took up to 57 of the 60 seconds allowed even when run alone. Contrast and all other rules are now separate tests of about 25 seconds each; no rule was dropped and the limit is unchanged. The page itself loads in under two seconds.
