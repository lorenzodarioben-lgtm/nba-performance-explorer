# Local delivery · Pass 5D

[Predictions](http://127.0.0.1:5319/predictions) · [Status](http://127.0.0.1:5319/api/predictions/status) · [Scenario](http://127.0.0.1:5319/predictions/what-if?team=DEN&kind=move&player=203999&target=LAL&games=10) · [Evidence](PASS_5D_REPORT.md)

Run each operation from the checkout root in PowerShell. Start only when stopped. The local owner has been left running. The other previews on 3003, 5317 and 5318 use separate data or older code.

| Operation                                                         | Command                                                 |
| ----------------------------------------------------------------- | ------------------------------------------------------- |
| Start automatic collection and production                         | `& .\ml\d_preview.ps1 start`                            |
| Check                                                             | `& .\ml\d_preview.ps1 status`                           |
| Stop this owner and its children                                  | `& .\ml\d_preview.ps1 stop`                             |
| Roll back to 5A regular games, original box rotation and 5B paths | `& .\ml\d_preview.ps1 rollback`                         |
| Resume 5D after rollback                                          | `& .\ml\d_preview.ps1 stop; & .\ml\d_preview.ps1 start` |
| Start without collection or production, after stopping            | `& .\ml\d_preview.ps1 offline`                          |
| Full paired demo on a fresh eligible schedule                     | `& .\ml\d_demo.ps1 -Full`                               |

The stop command waits for an in-flight poll. A rollback keeps the history and changes the next publication policy. Verify the model field after the producer completes. No permanent service. The owner is Windows x64, Python 3.12 and Node 22 specific. Its process group ends on shutdown or logout. Sleep and network outages interrupt collection. It cannot reconstruct missed observations.

## Freshness and restart evidence

5C used a static site data copy, disabled both feed switches and ran a one-shot producer. Its status query already refetched each minute. The old schedule check was still valid at initial inspection but would age out. 5D serves a separate production build from ml/work/5d/web and backend/build-5d, with both app and producer pointed to the same isolated ml/work/5d/source. Two inherited 5B revisions and the issued directory remain intact. Source backups and original hashes are under work/5d/original.

The supported start owns a Windows byte lock and a loopback-only port. CurrentSync and league refresh each use their respective store locks. A separate compute lock serializes Python scenarios and production. Nested Windows jobs clean up process trees on exit. Healthy polls run roughly every minute, with a 150-second producer deadline, a 45-second capture adapter and 60-second HTTP scenario deadline. The owner recycles a stalled listener after six failed probes, backs off on failed launches and exits after three consecutive failed starts. Only one auto-refresh owner should run. Avoid launching standalone writers against its private copy.

Schedule checks normally run every 10–60 minutes, with bounded retry backoff. Freshness lasts two hours. The prediction status shows the latest completed attempt, source publication, validation and last material change separately from the published check, results through date, evidence cutoff and model generation. A failed or cached response cannot advance validation. The schedule guard requires recent provider metadata, the expected season, stable team coverage and complete regular IDs. Repeated successful unchanged checks renew only the verified pointer when source evidence is unchanged. The app follows newer complete revisions unless a link requests a pinned snapshot. Scenario runs require the current coherent revision.

Accepted season refresh starts after 20 minutes and runs every three hours, with the existing post-final follow-up. A started game holds unsafe season paths until verified boxes arrive. Last coherent paths remain readable. A separate, verified later fixture on the same date can still issue if the only missing games have started and the full accounting reconciles. No season rollover model is fitted automatically. New playoff publication requires verified play-in results. A new annual model, supported schedule and accepted archive are required for 2027–28.

On December 25 UTC the validated check at 04:40:30 expired by 06:40:30.194 in the [isolated test](work/5d/recovery.json). Game reads returned 200, a scenario returned 409, and the 09:54:17 validation cleared the warning. Empty, malformed, wrong-season, old and incomplete candidates failed. Restarting after a duplicate owner was refused preserved all five then-existing revision hashes. A real check at 10:09:29 advanced the pointer without reissuing. Later, two producer timeouts preceded an unresponsive listener and a stop at 10:31 UTC. The underlying host stall is unexplained. Collection was interrupted for about six hours. The revised supervisor isolates and recycles stalled groups. Automatic recovery under another sustained host stall remains unproven.

A new official schedule check at 16:37:51 confirmed zero changes, publication 16:34:13, last schedule change Dec 24 17:06:05. Revision b90c971f9478d4064256 captured evidence at 16:38:36 and was generated at 16:38:41. It consumed the accepted season-X5mHJV slot, 452 finals through December 23, 778 upcoming, 1,230 counting games, one excluded Cup final. The new data produced one genuine updated issue, 0022600010, and reused 10,000 paths. Eight reports and ten lineup changes were collected after restart. The 512-path scenario worked. Later checks may move the pointer.

For [PHI at LAL](http://127.0.0.1:5319/api/predictions/games/0022600012?snapshot=b90c971f9478d4064256), the [NBA schedule](https://cdn.nba.com/static/json/staticData/scheduleLeagueV2.json) lists game 0022600012, December 25 at 22:00 UTC. The accepted journal dates the pairing to Dec 24 at 17:06:05.434 UTC. The game uses prior boxes plus 94.1 Elo difference, 9.6 recent margin difference and equal rest. The frozen refit reproduced .698907325929019. The 5D blend gave .7228309933163065, shown as 72.3% in Games. Its distinct experimental probability was 69.97%. The first genuine 5D issue remained dated 10:04:11 UTC. No page visit runs a season simulation.

## Ledger and hosting boundary

The pointer work/5d/live/latest.json exposes complete hashed directories. Each contains input, bundle, issues, grades, paired grades for 5D, path and hashes. An unchanged version cannot append a second issue. Each paired entry carries 5D, 5A, richer team, box and stint probabilities with a match flag, publication/receipt times and evidence retained in the revision. Results are joined only after accepted finals. Per game and model, use the last matching tip and pairing at least 15 minutes before tip or earlier observed play. Morning grades additionally cap at 11 am Eastern. A later correction produces another immutable revision. Counterfactuals and historical replays have no writer. The ledger is empty of graded results at delivery. First-play detection between polls or during outages is imperfect.

The API, labels, version checks and durable-bundle pattern can transfer to a later hosting pass. Hosting still needs a persistent single writer, protected storage, resource measurements, service supervision, and external scenario controls. Keep private data and trusted joblib files local. No deployment, account changes, paid APIs or hosted workload were used.

## Reproduction

Keep the current checkout, local dependencies, ml/work including prior artifacts, dated source, original PDFs, moves.raw and all 5D live history. Current API reads can use any saved revision without training. The files under work are intentionally ignored. Re-run the statistical scripts in a separate copy of this checkout with the owner stopped to avoid replacing derived results. Use the same code, dependency versions, archive hashes, protocol and seed 52627. The frozen source hashes and Python versions are in [the results](PASS_5D_RESULTS.json). Do not regenerate the original 5A archive in place.

```powershell
$py = '.\ml\env\Scripts\python.exe'
& $py ml/d_models.py
& $py ml/d_title.py
& $py ml/d_title.py scores
node ml/d_extract.mjs
node ml/d_extract.mjs stints
& $py ml/d_impact.py
& $py ml/d_availability.py
& $py ml/d_trace.py
& $py ml/d_verify.py
node ml/d_recovery.mjs
& $py ml/d_summary.py
```

The origin cache stores only previous-season state. Stints, title checkpoints and traces resume from their named files. To recompute those, use a separate evaluation copy omitting derived _.stints.gz, title-_.json and trace.json. Preserve live and historical inputs. The title script pins current comparison bcfeaad654d3612d7213. The trace pins 61da39c5fbb973edf163. The verification and summary scripts intentionally reference dated local evidence, including the integrated 10,000-path run on a809ee40bfea6512c5f3. A new issue cannot replace those records. To collect the same bounded source set if missing, use `& .\ml\d_collect.ps1`, inspect headers, then `& .\ml\d_collect.ps1 -Expand`. The public NBA movement file was cached once at ml/work/5d/moves.raw. Later source revisions can differ.

Production artifacts already exist. If needed, `node ml/d_compile.mjs` uses the existing 5C backend build as its base. The frontend build command was `npm.cmd run build -w frontend -- --outDir ../ml/work/5d/web`. Run only if changing that build. No broad test suite or archive rebuild is required.
