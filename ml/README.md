# Pregame win probabilities • Pass 5A

Open [the generated study](work/report.html) for measured results. [Protocol](protocol.md) · [JSON Schema](forecast.schema.json) · [manifest](work/manifest.json) · [field audit](work/audit.json). Everything runs offline after setup and optional report collection. No app build or serving dependency.

## PowerShell from the checkout root

```powershell
.\ml\run.ps1 build
.\ml\run.ps1 evaluate
.\ml\env\Scripts\python.exe ml/forecast.py forecast 0022600012 --player 1629029
.\ml\env\Scripts\python.exe ml/forecast.py replay 0022500001 --as-of 2025-10-21T04:00:00Z
.\ml\env\Scripts\python.exe ml/forecast.py replay 0022500479 --as-of 2026-01-02T15:00:00Z
```

For a fresh Windows checkout use native CPython 3.12, Node 22 with the existing workspace dependencies and compiled contracts, and the same accepted Pass 4.5 preview directory.

```powershell
py -3.12 -m venv ml/env
.\ml\env\Scripts\python.exe -m pip install --only-binary=:all: -r ml/requirements.txt
.\ml\reports.ps1  # optional network step, caches up to 12 NBA PDFs
.\ml\run.ps1 build
.\ml\env\Scripts\python.exe ml/models.py --dry
.\ml\run.ps1 evaluate
```

Run one job at a time. Running run.ps1 without arguments combines build and evaluate. The build reads only the accepted 2026–27 slot, checks the pointer and rechecks the journal file set and bytes. Retry a concurrent-change failure. CurrentStore and knownAt run against isolated copies. The source archive readers enforce digests, named fields and schemas. The latest season replaces the shipped overlap. Legacy and recorded views and event files are not extra training rows. Keep work/ private and ignored. It contains snapshot copies, the source PDFs and local model files. Only load trusted artifacts from this directory. SHA checks detect drift, not malicious replacement of the manifest.

Evaluation reuses per-season predictions keyed by source, code, dependency and protocol digests. A changed frozen test refuses reuse. Preserve the entire run if developing a different protocol. Use the unchanged local inputs for exact reproduction. An upstream revision can change a fresh build. Never treat a new evaluation on this test as fresh evidence.

## Information boundary

- Replay supports 2025–26 regular season, play-in and playoff games. Omit the cutoff to use Eastern midnight, a logical prior-date boundary. Archived corrections, date changes and unusually late finishes cannot be reconstructed exactly. Thirteen matched games also accept the exact 10 AM Eastern report time in work/study.json. This reconstruction uses the original PDF header and the importer’s Eastern time conversion. For example [January 2](https://ak-static.cms.nba.com/referee/injury/Injury-Report_2026-01-02_10_00AM.pdf) lists Dante out for ATL at NYK and [January 7](https://ak-static.cms.nba.com/referee/injury/Injury-Report_2026-01-07_10_00AM.pdf) lists Chicago at Detroit. Team, date, pairing and normalized names are checked against earlier appearances. Names are static labels from the season dictionary restricted to prior IDs. No imported derived IDs, target participation or final totals enter features.
- Forecast takes a scheduled 2026–27 ID, observes current journals locally and refuses a stale schedule check over two hours old, a changed archive slot entry, started or unsupported games. Rebuild and evaluate after accepted box changes. An explicit UTC Z --as-of must fall after the packaged state and before tip and is recorded as observed-replay. Without it, issuance is at capture. For long leads, rest and congestion assume no intervening results. Reissue closer to tip. No automatic refresh. Official statuses are separate from overrides. No team report means no rich calculation.
- Outputs are immutable by content under work/issued, work/observed-replay and work/held-out. Repeated identical replay returns the original record. An unsupported request exits nonzero, never substitute .5. Consumers should display unavailable on failure. Validate JSON and the complementary probabilities. Use homeWin and awayWin for 5B, preserve mode, model, dataVersion, provenance and limitations. Keep audit.outcomeAfterPrediction evaluation-only. Elo is available as a benchmark. Never blend experimentalHome or hypothetical scenarios into the default.

## Estimation details

- Matchup inputs are home minus away, except venue. The empirical home prior starts with five wins in ten pseudo-games and ignores neutral games. Elo uses a 400-point logistic scale, 65 points for home and K of 20. Start new IDs at 1500, regress continuous IDs 30% toward 1500 each season. Franchise moves with the same ID carry strength. Use archive venue flags plus [the 2020 Orlando restart](https://www.nba.com/news/nba-comeback-schedule-2019-20-seeding-games). Other unmarked neutral sites remain a risk. No ordering by game ID within a date.
- Season histories reset. Cap off days at five, add a consecutive-night indicator and count games over the preceding seven days. Shrink 10 and 40 game average margins with five zero-margin pseudo-games. Use 30-game averages of opponent pregame Elo and available rates. Both teams share approximate possessions equal to the mean of FGA + 0.44 × FTA − offensive rebounds + turnovers. Pace multiplies by 240 / team minutes to remove overtime. Attack and defense use points per 100 such possessions. eFG uses (FGM + 0.5 × 3PM) / FGA, turnovers divide by own possession estimate, offensive rebounds by own offensive plus opponent defensive rebounds, free throws attempted by FGA. Null inputs skip that rate block. Logistic training learns median substitutions, scaling and coefficients within each fold. Elo remains the long-run prior even in the decade candidate. Final scores include overtime.
- Fit ridge on two prior regular seasons of signed player minutes normalized to 240 per side, divided by 48. Outcome is home margin with an intercept. Skip disputed, incomplete or inconsistent minute totals. A coefficient is a shrunk association per 48 minutes from box exposure. Lineup confounding and garbage time remain. It cannot estimate a causal effect or stint-level adjusted plus-minus.
- Baseline is each team's actual last ten usable game minute distribution. For eligible roster members mix 70% observed minutes per team game and 30% last ten appearances. Carry role across a trade by player ID. Forced available uses appearance minutes. Remove outs and distribute proportionally with a 40-minute cap until 240. Fractional minutes represent expectations across possible rotations. Require eight candidates and eight prior usable games. Unrated players receive the ridge prior of zero. Only the change relative to baseline enters log odds, multiplied by 1.6 / training residual SD, a logistic approximation. No status frequencies were learned. Uncertain and unreported players are not confirmed healthy.
- Read work/pred2025.json for the immutable out-of-time comparison, work/lock.json for development scores and work/study.json for matched report evidence. The saved pipeline in work/2026.joblib is a separate annual refit. Run checks.py for boundary and reload invariants. There is no production scheduler, service or website integration.
