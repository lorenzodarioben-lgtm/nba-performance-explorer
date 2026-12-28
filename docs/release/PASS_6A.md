# Pass 6A · portable production release

[Preview](http://127.0.0.1:5320/predictions) · [Readiness](http://127.0.0.1:5320/api/health/ready) · [Forecast status](http://127.0.0.1:5320/api/predictions/status) · [Last verified full season](http://127.0.0.1:5320/api/predictions/season?snapshot=1d0a3199cb6c1f5d7276)

## What to keep

The delivery directory is `$HOME/Documents/NBAAPP`. The approved checkout remains separate. Render and the older previews are unchanged. The local tree initially had 630 pending paths. Git alone cannot reconstruct this release.

| Item                      | Contents and handling                                                                                                                                                                                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| linux-6a                  | Clean build context, 1,359 files indexed by size and SHA-256 in source.json. Includes workspaces, lockfile, TS adapters, schemas, runtime Python, frontend public assets, notices and archive inputs. Transfer only this directory as the source release. |
| private-6a                | **Private trusted backup** with inventory.json, 733 files, 137,937,961 bytes before inventory. Keep encrypted separately. Never publish it or put it in the build context.                                                                                |
| release, runtime, data    | Native production build, isolated Windows Python environment and live writable copy. Do not use these as the Linux build context.                                                                                                                         |
| original                  | Pre-edit copies of touched application files. The original 5D stores, frozen trials and evaluation reports stay in the checkout.                                                                                                                          |
| Other local working files | Earlier backup without calibration, restore-check, probe, build intermediates, logs and patch scripts are local evidence only. Never import probe or use the earlier backup.                                                                              |

The event archive has zero tracked files in this checkout. Its data directory totals 130,359,178 bytes including the index. All 31 seasons of shots, plays, stints and the player index matched their individual lengths and hashes. Largest file 2025-26.plays is 3,304,137 bytes, well below 100 MiB. Precomputed league research, player range indexes, contracts, dist files and assets.json are regenerated during build. No training or historical rebuild at launch.

The data root contains pinned 5A model, manifest, state, rotation, opening state and score layer, 5D fit, prior and impact, and separate frozen calibration and performance evidence. See portable/pins.json. The seed issued records and **one** 5d/live history hold genuine issues, inputs, selected paths, grades and immutable bundles. 5d/source holds both accepted season slots, event updates, observations, current profiles, portraits and schedule journals. Replays, raw downloads, locks, temporary previews, virtual environments and secrets are excluded. Never accept untrusted joblib files. Checksums detect changes but do not authenticate a sender.

## Local operation

From PowerShell in the delivery directory, use one command at a time.

```powershell
.\preview.ps1 status
.\preview.ps1 restart
Get-Content server.log,server.err -Tail 15
.\preview.ps1 stop
.\preview.ps1 start
```

Only this native preview needs Windows running. Keep port 5319 and its stores independent. To regenerate the clean context from the approved checkout and export a stable copy, use new destinations. The second command takes the latest approved 5D state. For later backups choose the single authoritative volume instead. Never merge parallel preview histories.

```powershell
$out = "$HOME/Documents/NBAAPP"
.\ml\env\Scripts\python.exe -B portable/stage.py "$out/linux-next"
.\ml\env\Scripts\python.exe -B portable/bundle.py backup ml/work "$out/private-next"
.\ml\env\Scripts\python.exe -B portable/bundle.py restore "$out/private-next" "$out/check-next"
.\ml\env\Scripts\python.exe -B portable/bundle.py verify "$out/check-next"
```

The copier checks inventories before and after copying, verifies the destination and promotes only a complete sibling directory. If data moves during copying, retry to a new location in a quiet window. Prefer stopped writers for operational backups. Keep source.json and inventory.json with their directories. The supplied source manifest SHA-256 is E4A47F655AB723481F49927133AB44D43274EC36EF7D7AF6C0B5D90229587547. The private inventory SHA-256 is D75C40754E6955A32D7B1AD044CF6EB4EB6754D49636D4F92CB7E3E8AFB18F1F.

## Linux operation for 6B

Use native Linux Docker Engine with Compose v2 on ARM64 or AMD64. Use one host and one instance. From inside linux-6a with the trusted private-6a beside it, first check the two manifest digests against the values above. Use an empty dedicated /srv/nba directory on a persistent local filesystem with POSIX locks and atomic renames. Keep the environment file outside the context.

```sh
sha256sum source.json ../private-6a/inventory.json
sudo install -d -m 0700 -o 10001 -g 10001 /srv/nba
sudo cp -a ../private-6a /srv/nba/import
sudo chown -R 10001:10001 /srv/nba/import
cp portable/env.example ../nba.env
dc() { docker compose --env-file ../nba.env -f portable/compose.yaml "$@"; }
dc config --quiet
dc build app
dc run --rm --no-deps app node portable/assets.mjs verify
dc run --rm --no-deps app python portable/bundle.py restore /state/import /state/work
dc up -d --no-build
```

After import, launch with `docker compose --env-file ../nba.env -f portable/compose.yaml up -d --no-build`. Only NBA_STATE is required. It is the absolute parent of work. PORT defaults to 5320 and RELEASE_TAG to pass6a. NBA_PUBLIC_ORIGIN stays empty for local use. No server credentials are needed. Host networking is intentional on Linux. Express binds only 127.0.0.1. No worker port, mounted checkout or exposed Docker socket is needed.

```sh
dc ps
dc logs --tail 60 app
dc exec app python portable/run.py ready
curl -fsS http://127.0.0.1:5320/api/health
curl -fsS http://127.0.0.1:5320/api/health/ready
curl -fsS http://127.0.0.1:5320/api/predictions/status
curl -fsS http://127.0.0.1:5320/api/league/status
dc stop app
dc run --rm --no-deps app python portable/bundle.py backup /state/work /state/save-01
dc run --rm --no-deps app python portable/bundle.py restore /state/save-01 /state/recovery-01
dc run --rm --no-deps app python portable/bundle.py verify /state/recovery-01
dc up -d --no-build
```

Use a new backup name each time. Copy verified backups encrypted off the VM. Stop with `dc stop app` or remove just the container with `dc down`. For rollback keep the previous image tag, environment and matching pre-upgrade backup. Stop the app, create a separate owned state directory, set NBA_STATE to it and RELEASE_TAG to the retained tag, copy the compatible backup there as import, restore and start as above. Preserve the newer volume for reconciliation. Never overwrite newer issued forecasts or run both writers.

## Runtime policy

Node 22.19.0, Python 3.12.14, NumPy 2.2.6, SciPy 1.15.3 and scikit-learn 1.6.1. All Python pins are checked on launch. Docker builds contracts, Vite and Express with npm ci and copies native dependencies, including tsx for evidence and first-play checks. The production provider is nba-stats with fixture fallback disabled. UTC instants and Eastern game dates stay distinct.

One owner locks the volume, starts Express with the existing current scheduler and season worker, and polls the 5D publisher roughly every minute. Current checks include schedule, transactions, rosters, reports, lineups and photos. Scheduled schedule requests revalidate with the origin even when a page primed the cache. Season refresh starts after 20 minutes, then every three hours with backoff and post-final follow-up. A failed source cannot renew verification. Check provider publication, validation, last change, evidence cutoff and generation separately. Readiness requires the active slot, collectors and recent successful producer. Liveness alone says nothing about freshness.

5d-stack-v1-a6f0d1e3be46 remains promoted for regular games, 5A for postseason and experimental RAPM for rotations. Unchanged evidence reuses projections. The two-hour schedule limit and unresolved-game holds remain. Never force freshness or reinterpret a held slate as a new full season. A new annual model and accepted data are required for 2027–28.

The publisher and scenarios share a compute lock. One running scenario, no waiting queue, six new submissions per minute globally, 16 cached jobs for ten minutes, strict recipes, 2 KiB input and 60-second deadline. Linux adds lower priority, 1,280 MiB address space and a 55-second CPU ceiling per scenario. Compose caps the service at 1.8 CPUs, 3 GiB and bounded logs. Verify headroom before public use.

## Evidence and remaining checks

Native Windows x64 and Docker Desktop Linux AMD64 verified locally. Docker Hub listed both architectures for the base tags and PyPI listed compatible wheels for all pins. Native production build verified 1,402 runtime files, 43 champions and 72 research queries. No public tunnel or deployment.

- Game 0022600400 returned 160 shot attempts and 524 play events. Chromium populated the shooter selector. Unknown API returned JSON 404. PHI at LAL 0022600012 on b90c971f9478d4064256 matched the original 0.7228309933163065 exactly with the original hashed input and cutoff. Title Race retained 10,000 paths on 1d0a3199cb6c1f5d7276.
- An unattended rejected schedule check preserved the prior check. A subsequent real check validated at 17:31:55 UTC on Dec 25, 2026, provider publication 17:25:44. All 13 previous revision hashes survived. The publisher produced d1401732746095f8ad8d with zero new issues and held paths pending 0022600010. Restart retained that revision. A fresh empty restore verified successfully.
- Isolated historical clock at 16:42 UTC on Dec 25, real b90c971f9478d4064256 inputs, collectors and publisher off. Stale request returned 409. Returning to eligible time allowed a 512-path Denver to LA player move via What If. Completed and reset in Chromium, pointer unchanged. About 5.05 s to results, max 4.9 ms across 24 local health requests. About 195 MiB sampled combined Node and scenario Python working sets, excluding browser, supervisor, OS, other previews and container overhead. Sampling can miss peaks. Invalid, cross-origin and oversized requests returned 400, 403 and 413.
- A temporary browser exported one story on port 5321 and imported it on 5320. Before any hostname redirect keep the old origin available at /my-nba/stories. Export all stories JSON there, then import and keep existing stories on the new origin. Retain the export and old access until links and saved content are checked. Browser storage is origin-specific.

### Linux AMD64 follow-up · 25 December 2026 UTC

Ready for host verification. Built the staged Dockerfile locally, then reused the compiled layers for two Python fixes and resealed all 1,402 runtime assets. Both fixes are in linux-6a and the checkout. Tested local image nba-explorer:verified6a. The earlier verify6a and verify6a-fixed tags and the first test volume are diagnostic only. Never promote test volumes or merge their histories.

- Linux ran as UID 10001, read-only root, one named /state volume, 1.8 CPU and 3 GiB limits. The test override used isolated bridge networking without published ports and disabled automatic container restart. Probes used internal loopback. No checkout or Windows runtime was mounted. No joblib, live pointer or .env file was found in /app.
- The first publisher inherited the scenario address-space cap via a module import. The cap now applies only when the scenario script runs directly. Cross-platform probability differences near 1e-16 also caused two spurious reissues on the first test volume. The producer now requires the original digest to match after substituting only prior probabilities within 1e-12. Evidence, features, tip, teams and model must still match. No probabilities or historical records are rewritten.
- Fresh restore from private-6a verified 733 files. Without browser traffic, schedule validation reached 17:45:44 UTC with publication 17:41:11. Transaction, roster, lineup and photo checks advanced. Revision 8379700ac6cd17e38aa4 added zero duplicate issues. Forced container recreation preserved all 15 revision hashes, both pointers, accepted data and readiness. Historical PHI–LAL probability matched exactly, and the deep link, Title Race, calibration, player context, 160 shots and 524 events passed.
- The NBA scoreboard at 17:39:14 UTC showed SAS at NYK 0022600010 in Q2. Reconciliation excludes a started game until an accepted final exists. This leaves 1,229 counting games and correctly holds new scenario requests with HTTP 409. A fresh schedule alone cannot resolve it. Check season refresh after verified boxes arrive and all started games reconcile.
- A separate temporary historical clock at 16:42 UTC exercised the actual Linux HTTP scenario worker with collectors disabled only in that copy. One deduplicated 512-path move completed in 3.65 seconds. Health latency peaked at 7.35 ms in sampled requests. Whole-container memory peak through the exercise was 490,463,232 bytes, including the temporary listener and cache. This is not a full-season capacity benchmark.
- Stopped the isolated verification service. Keep the native preview as the sole Pass 6A preview. Linux ARM64, production host networking, a complete post-final refresh, automatic resumption and PC-off operation remain for 6B.

### 6B checklist

1. Confirm free Oracle A1 capacity, storage and limits or choose an equivalent Linux VPS. Test native build, final image contents, read-only startup, timezone data, ARM numerical parity, provider egress and real 10,000-path headroom. Test a complete season update and reboot with the PC off.
2. Verify durable ownership, backup recovery on a second empty volume, disk growth, resource use under contention and restart behaviour. Monitor readiness independently of source age and holds.
3. Only after choosing an HTTPS hostname, route a host-side named Cloudflare Tunnel to 127.0.0.1:5320. Preserve the public Host header, restrict ingress to that hostname and set NBA_PUBLIC_ORIGIN to its exact HTTPS origin without trailing slash. Never override Host to localhost. Keep the connector token outside the app. Reject unmatched hosts and apply per-client scenario rate limits at the edge. The app ignores forwarding headers.
4. Bypass shared cache for /api/\*, revalidate HTML and cache only fingerprinted static assets long term. Verify saved links, public origin restrictions, browser migration and feed rights before opening access.
