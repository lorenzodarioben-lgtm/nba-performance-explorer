# Pass 5C handoff

[Measured report](PASS_5B_REPORT.md) · [Status](http://127.0.0.1:5317/api/predictions/status) · [Cleveland](http://127.0.0.1:5317/api/predictions/teams/CLE) · [Lakers game](http://127.0.0.1:5317/api/predictions/games/0022600012)

## Run locally

PowerShell from the checkout root. The isolated preview already listens on 127.0.0.1 port 5317. It runs the Express application with no live writer. The existing preview and frontend are independent. Only the one-shot producer ran. Dates and examples below refer to revision `bb428c639370e9914631` on December 25, 2026 UTC. Review it with the snapshot query after a refresh.

```powershell
$py = '.\ml\env\Scripts\python.exe'
$api = 'http://127.0.0.1:5317/api/predictions'
Invoke-RestMethod "$api/status"
Invoke-RestMethod "$api/games/0022600012?snapshot=bb428c639370e9914631"
Invoke-RestMethod "$api/teams/CLE"
Invoke-RestMethod "$api/postseason?team=CLE"
& $py ml/path.py --snapshot bb428c639370e9914631 --path 1537
& $py ml/path.py --match LAL BOS 2027-01-12 --neutral
.\ml\demo.ps1 out
.\ml\demo.ps1 available
.\ml\demo.ps1 move
.\ml\demo.ps1 swap
.\ml\demo.ps1 streak
.\ml\demo.ps1 force
.\ml\demo.ps1 out -Full
```

A fresh one-shot captures the accepted slot, runs 10,000 paths on changed simulation inputs and atomically publishes. The optional watcher polls once per minute. Stop it with Ctrl+C in its own terminal. Use one mode at a time. Review the API process ID before stopping a disposable listener.

```powershell
& $py ml/b_publish.py
# Alternatively run the same one-shot with Python peak memory measurement
.\ml\measure.ps1
# Optional foreground polling
& $py ml/b_publish.py --watch
# Stop just this preview
$previewId = [int](Get-Content ml/work/5b/live/server.pid)
Get-CimInstance Win32_Process -Filter "ProcessId=$previewId" |
  Where-Object { $_.CommandLine -match 'ml[\\/]preview\.ts' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId }
# Start after stopping
.\ml\preview.ps1
```

## Consumer contract

The base path is `/api/predictions`. See [Zod contracts](../packages/contracts/src/predictions.ts), [bundle](bundle.schema.json), [request](request.schema.json) and [result](result.schema.json). Zod is the schema source. Rebuild contracts and run `node ml/schema.mjs` after a schema change. The Python producer validates staged JSON before publication. Express verifies the bundle digest and schema on load. The original 5A v1 schema remains separate and unchanged.

| GET                    | Use                                                                                                                                                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| /status                | Check available first. Inspect stale, warnings, scheduleChecked, generated, cutoff, through, model, snapshot, coherent and reconciliation. Times are UTC. Dates are NBA dates.                                         |
| /snapshots             | Published IDs in order. Pin every related read with ?snapshot=ID. A held season has paths 0. Read the last coherent ID with its original timestamp.                                                                    |
| /slate?date=2026-12-25 | All forecasts on that NBA date. Default is the next represented future date. Empty games is a valid result.                                                                                                            |
| /games/0022600012      | Preserve leading zeros. game.homeWin, awayWin, elo, scores, drivers, history, issued, experimentalHome. Only future fixtures at the selected cutoff are in this bundle. Use a prior revision for older games.          |
| /season                | teams keyed by three-letter abbreviation. ranks[0] means first, seeds[0] means seed one. Seed mass sums to playoffs. p10_50_90 gives win percentiles.                                                                  |
| /teams/CLE             | Full team, conditional first-round opponents, swing, and route with a zero-based path ID. A null route or swing means insufficient samples.                                                                            |
| /postseason?team=CLE   | Optional team filter for series. bracket is one intact path. Each game lists host and winner. Match probability divides by all paths. Each result divides by that pairing's paths. round finals gives Finals pairings. |
| /performance           | Frozen 5A, rolling and retrospective scores, reconstructed injury comparison, historical snapshots and prospective live metrics. An empty graded set returns n 0 and null metrics.                                     |

Probabilities are fractions. Multiply by 100 once. Deltas and pairedSE are already percentage points except wins. Confidence from path sampling is separate from model uncertainty. For a conditional proportion use its own denominator and SE √(p(1−p)/n). Never display a simulated zero or one as elimination or a clinch. A null neutral flag means designated home assumed. Never present stale pregame data as live odds. Show missing values as unavailable. Read API errors as JSON and handle disabled scenarios (403), unknown revisions (404), stale bases (409), busy workers (429), and held data (503).

## Paired scenarios

```powershell
$s = Invoke-RestMethod "$api/status"
$q = @{snapshot=$s.snapshot;effective=$s.cutoff;kind='out';player='203999';games=10} | ConvertTo-Json -Compress
$job = Invoke-RestMethod "$api/scenarios" -Method Post -ContentType 'application/json' -Body $q
do {
  Start-Sleep -Milliseconds 500
  $job = Invoke-RestMethod "$api/scenarios/$($job.id)"
} while ($job.status -eq 'running')
$job.result.results.DEN
# Offline from the same revision, no HTTP worker required
$q | & $py ml/b_scenario.py --full
```

A 202 returns id, status and expires. Read result when complete or error on rejection. Only loopback with explicit enablement runs the fixed Python command. Jobs use 512 paired paths, a 60-second timeout, one active child, a 512 KiB output cap and 16 cached results for up to ten minutes. Restart clears jobs. The offline command supports 10,000 paired paths. Both require a matching base. Use string player IDs and team abbreviations. The server validates request shape before spawning. Eligibility and roster failures can arrive as a rejected job.

- out or available requires player and games (1–82 within the remaining regular schedule) or until (inclusive UTC instant within the schedule). effective starts the window at or after the evidence cutoff. An explicit available override uses prior appearance minutes.
- move adds a destination team. swap adds other, a second player ID. Both clubs change together through the destination's Nth game, then revert. Incoming players are assumed available. This is a basketball hypothetical with no salary or transaction analysis.
- streak takes team and games. force takes team and game. Only one instruction per request. Forcing fixes the winner and draws a compatible score. No prior result changes.
- Official team odds ignore reports. Roster scenarios compare two experimental rotations in the affected window. Both use observed outs and otherwise usual roles, including unknown future statuses. Unusable minutes are skipped. Require a unique current roster, prior role, eight usable team games and eight replacements or participants. The 5A allocator conserves 240 minutes, caps at 40 and uses zero prior impact for unrated players. Changes use the difference from recent minutes. After the window the team model resumes. Common random numbers are indexed by seed, fixture or bracket slot, draw type and path position. Paired SE uses the sample SD of path differences divided by √n.

## Methods and integrity

- The [NBA schedule](https://www.nba.com/news/2026-27-nba-regular-season-schedule) is reconciled against accepted boxes and standings, including later Cup assignments. IDs beginning 006 are excluded. The [Paris and Manchester games](https://www.nba.com/news/pelicans-spurs-paris-manchester) use neutral venue. Other unflagged sites may bias designated hosts. The local schedule journal does not contain every venue or a verified play clock.
- [NBA standings L.2](https://www.nba.com/standings) governs division-first, two-team and multi-team ties. Equal tenth-place records count for eligibility. The simulator restarts after partial splits and uses exact fractions. [Play-in](https://www.nba.com/news/nba-play-in-tournament), [bracket and series](https://www.nba.com/news/faq), [home court](https://pr.nba.com/nba-playoff-seeding-changes) and [Finals schedule](https://pr.nba.com/nba-finals-format-change-2014/) are fixed. Finals use record then the published two-team procedure across conferences. The simulator accepts modern 2024–25 through 2026–27 inputs. Only 2025–26 and 2026–27 have packaged forecast models. The completed season check consumed every actual winner and venue. Current slots must supply verified play-in results for playoff resumption. Missing results hold publication of new season odds.
- Elo, margin10/40, opponent strength, pace, offense, defense, eFG, turnover, offensive rebounding and free-throw rates stay at the cutoff. Only rest, consecutive nights, prior seven-day load and venue advance. No fictional boxes. Future postseason slots assume equal rest. A 64-path paired equal-rest sensitivity moved mean wins by 0.18 in absolute terms across teams.
- Rolling ridge predicts total and margin using era, recent pace and efficiencies and 5A inputs. Each annual fit uses previous seasons only. Residual pairs come from out-of-season 2022–24 predictions available before each origin. Shift each pair by predicted means, round margin and away points, exclude ties, then weight winning and losing subsets by the 5A probability. Published expectations and marginal central intervals use the entire weighted support. The league comparator uses the prior 400-game scoring average and a 2.5-point margin with the same winner conditioning. Simulated win frequencies at 20,000 draws were 19.835%, 49.725% and 80.12% against 20.044%, 49.907% and 80.022%.
- The 5A study excluded 96 unresolved absences and 23 missing submissions or matchups. Six additional dated NBA PDFs and a prior-ID-checked Yang Hansen name-order repair yielded 14 matches across nine dates. The expanded exclusions were 122 and 38. A common 10 AM Eastern publication time is a reconstruction, with varying time to tip. No target-game participation was used. Observed reports have distinct publication and receipt times. Keep the player adjustment experimental.
- The worker reads the accepted slot and copies journals before calling knownAt. It verifies source markers before publication. An OS lock releases on process exit. A complete directory precedes atomic latest.json replacement. Only revisions in its history are visible. Never delete historical issues or rewrite them to reflect corrections. Each revision stores immutable issues, grading, input, selected path and hashes. Grading picks the last genuine issue for the matching scheduled tip at least 15 minutes before tip or earlier observed play. Near tip the worker checks the NBA scoreboard through the existing adapter. Missing early-play observations remain possible between polls or while asleep. Started unresolved games hold the season. No score-aware live forecast. Prior results remain readable on failure.
- The isolated replay switched between two real accepted summary revisions with identical game boxes. HTTP changed revisions without restart. Duplicate work was skipped. A missing slot kept the prior revision through restart with a stale warning. No prospective result has been graded yet.

## Restore and operate

Use Node 22 and native Python 3.12 with [the 5A environment](README.md). Restore trusted private backups of ml/work including the original manifest, annual models, predictions, states, frozen ledger and the 5b directory. Preserve test-results/preview-current separately for future refreshes. Never deserialize untrusted joblib files. The existing published API needs only latest.json, failure.json and revision bundle.json files. Keep private inputs and model files on a separate producer with durable storage. Copy immutable bundles before switching the pointer. Poll on a minute cadence while active and coalesce input changes. The API can start without Python or artifacts.

Measured peak working sets were 166.4 MiB for the local Express preview, 186.0 MiB for a 64-path producer replay and 192.3 MiB for the full paired Python worker. Summing the separately measured API and paired peaks gives 358.7 MiB before adapter processes, production archives or other work. The first full baseline timing measured the venv launcher for memory, so its Python peak is unknown. No 512 MB hosting claim. Keep generation separate and scenarios disabled outside local review.

For recovery without the derived 5B score layers, preserve the original December input fixture and run the following in order. The evidence checks and report refer to the saved December example. No command here refits 5A. A fresh capture cannot recreate a past issue.

```powershell
npm.cmd run build -w @nba-performance-explorer/contracts
node ml/schema.mjs
.\ml\expand.ps1
node node_modules/tsx/dist/cli.mjs ml/evidence.ts pdf > ml/work/5b/extra.json
& $py ml/b_score.py
& $py ml/b_checks.py
& $py ml/b_boundary_test.py
npm.cmd run typecheck -w backend
node ml/api-check.mjs
& $py ml/b_report.py
```

No frontend work, deployment or scheduled service was added. The next pass can consume the pinned endpoints and preserve the version, evidence cutoff, scenario precision and stale states.
