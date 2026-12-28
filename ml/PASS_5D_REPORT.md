# Pass 5D · forecasting review

25 December 2026 UTC · [Preview](http://127.0.0.1:5319/predictions) · [Game](http://127.0.0.1:5319/predictions/games?game=0022600012) · [Track record](http://127.0.0.1:5319/predictions/record) · [Protocol](PASS_5D_PROTOCOL.md) · [Results](PASS_5D_RESULTS.json) · [Runbook](PASS_5D_RUNBOOK.md)

**Use the 5D blend for regular games and their simulated paths. Keep 5A for playoff and play-in probabilities, 5B bracket mechanics and team-only official odds.** Show experimental player effects using possession-weighted lineup ratings. All results below are retrospective. The prospective ledger has zero graded games at delivery.

## Winner and probability evidence

All 6,150 regular games, five annual refits, one prediction per game using earlier dates only. The 52,981-game archive includes a partial current season. Annual training uses the previous decade of regular seasons. Date-batched ratings evolve through completed postseason games. The 5A refits reproduced the saved probabilities exactly. The original 2025–26 test remains 68.86%, 0.59783 log loss and 0.20532 Brier against 67.48%, 0.60875 and 0.21007 for Elo. The two annual model and frozen report hashes remain intact.

| Regular season                      | 5A → 5D log loss    | Accuracy           | Extra winners |
| ----------------------------------- | ------------------- | ------------------ | ------------: |
| 2021–22                             | .63479 → .63152     | 64.72 → 65.77%     |           +13 |
| 2022–23                             | .64329 → .64317     | 63.50 → 63.01%     |            −6 |
| 2023–24                             | .60835 → .60691     | 66.10 → 65.85%     |            −3 |
| 2024–25                             | .60290 → .60067     | 67.80 → 68.13%     |            +4 |
| 2025–26                             | .59783 → .59625     | 68.86 → 68.21%     |            −8 |
| **Pooled**                          | **.61743 → .61571** | **66.20 → 66.20%** |         **0** |
| Partial 2026–27, separate 452 games | .63527 → .64001     | 64.38 → 64.38%     |             0 |

The blend won 111 of 222 disagreements. Paired whole-date bootstrap 95% intervals were −.00289 to −.00054 for log-loss change and −0.49 to +0.50 percentage points for accuracy. Brier fell from .21435 to .21362 and weighted absolute decile error from 1.63 to 1.20 points. The 70–80% band averaged 74.69% against 74.97% observed in 935 games. Only 83 games exceeded the 90% threshold. Team score MAE went from 9.327 to 9.322 points, with 80.85% → 80.80% coverage for nominal 80% intervals. The current partial-season deterioration merits monitoring.

**Why this selection.** Two-speed opponent-adjusted scoring and defence use clipped residuals per 100 possessions, offseason shrinkage, league scoring and venue. The richer model adds shooting, turnover and rebounding interactions with rest and load. Estimated paths or time-zone changes lacked reliable itinerary data. The primary convex blend learned weights on earlier rolling predictions. The current weights are 11.12% incumbent, 38.15% dynamic, 50.73% richer model and effectively zero trees. Pooled losses were .62559 Elo, .61599 dynamic, .61560 richer model, .61862 boost and .61620 recalibrated blend. The richer model alone gained 11 winners, with a paired accuracy interval of −0.42 to +0.75 points. It stays in shadow. The primary blend passed all declared gates. Season comparisons share data and model selection history. Date resampling does not capture every dependency, model search or future shifts.

[Rolling-origin evaluation](https://otexts.com/fpp3/toolbox.html) and [independent calibration predictions](https://scikit-learn.org/stable/modules/calibration.html) guided the design. No random validation or target participation entered model fitting. Historical boxes can include later corrections. Prior-date reconstruction assumes earlier games were settled. [All comparisons, bands and disagreements](work/5d/comparison.json) · [folds](work/5d/folds.json) · [score checks](work/5d/scorecheck.json).

## Who was missing

The old 18 documents contain 569 team entries including next-day listings, 294 submissions and 1,571 player rows. The 174 candidates are **games**. The old home-first routine stopped at 122 unresolved absences and 38 missing submissions or pairings, leaving 14 matches. Nine of the 122 also had a pending submission.

Earlier transactions and appearances recovered 107 of those 122. Thirteen of the old matches survived. Chicago’s Trentyn Flowers on January 7 lacked a verified current team match. With submissions checked first, **120 strict**, 46 pending, one missing team, four unresolved non-fringe outs and three unresolved G League cases account for all 174. For example, [January 2, OKC at Golden State](https://ak-static.cms.nba.com/referee/injury/Injury-Report_2026-01-02_10_00AM.pdf) failed the prior-minutes rule. Thomas Sorber’s July 3 signing 1135450 established ID 1642850 before tip. The forecast used no invented rookie minutes. Golden State had 29.07% officially in the replay and 27.45% experimentally.

The 12-document pilot passed. The expanded set has 125 usable original NBA documents, 3,788 team entries, 1,896 submissions, 10,382 rows and 833 unique same-day games. One cached PDF listed no games. The [bulk dictionary](https://github.com/llimllib/nba_data/blob/main/docs/DATA_DICTIONARY.md) describes eventual-box ID resolution and omitted players. We used [original reports](https://www.nba.com/players/injury-report) and the [dated NBA movement file](https://stats.nba.com/js/data/playermovement/NBA_Player_Movement.json) instead. Header times are Eastern with DST, including older half-hour slots. Match date, pairing, team and one earlier ID after accent, punctuation and suffix normalization. Explicit prior-ID name-order repair only. Team continuations carry across pages. Unlisted, unknown and pending do not assert health. Original reasons and failed matches remain in the row ledger. Revised transactions and historical publication times cannot prove contemporaneous receipt.

| Report window        | Strict / eligible | Team loss | Box ridge | Stint ridge | Stint extra picks | Team → stint with fallback |
| -------------------- | ----------------: | --------: | --------: | ----------: | ----------------: | -------------------------: |
| Original morning     |         120 / 174 |    .57455 |    .57390 |      .57578 |                −1 |            .57523 → .57608 |
| All mornings         |         536 / 832 |    .59857 |    .59704 |      .59539 |                −1 |            .60496 → .60292 |
| 6:30 pm ET           |         146 / 151 |    .63333 |    .63102 |      .62113 |                +3 |            .62925 → .61746 |
| 15–60 min before tip |           62 / 62 |    .58839 |    .58519 |      .57087 |                +2 |            .58839 → .57087 |

One morning pairing lacked a verified time and 12 evening games were already inside the cutoff. The last row overlaps evening games. Morning paired loss change spans −.00950 to +.00275, evening −.02540 to −.00168 and near-tip −.03559 to +.00035. Only three seasons and 21 evening dates were sampled. Morning calibration worsened by 1.05 points. Keep the adjustment experimental. A descriptive subset with a reported out who logged 20+ minutes in the previous game gained one morning pick in 88 and two evening picks in 59.

Unrated players consumed 49.7 of 480 expected minutes per matched morning game. A separate sensitivity allowed at most two unresolved G League outs without assigning IDs. Six additional mornings qualified, with 0–8 minutes per unresolved player at ±5 points per 48 relative to replacement giving a mean 4.03-point probability span. Those assumptions are stress tests. Other unresolved outs fall back to team odds. Questionable players appeared in 52.6% of 1,372 observations over four hours out and 57.6% of 172 at 61–240 minutes. Probable and doubtful were 89.8% of 402 and 4.2% of 284 over four hours out. Uncertain players retained usual roles. Participation uses later player-line presence. Rotation minute MAE was 5.02 morning and 4.38 evening over the union of projected, matched listed and actual participants, normalized to 240 per side including overtime.

[Coverage and status splits](work/5d/availability.json) · [row provenance](work/5d/availability-rows.json) · [boundary checks](work/5d/verification.json).

## Jokić and replacement minutes

The box ridge estimates +3.141 per 48. The new sparse regression adjusts for teammates and opponents, centring on the earlier two-season box prior. It estimates +7.971 per 100 possessions. The translation assumes 100 team possessions per regulation game. The approach draws on [penalised NBA player models](https://arxiv.org/abs/1301.3523) and [informed lineup priors](https://arxiv.org/abs/2601.15000). These are associations. Substitutions and role changes remain confounded.

Across 6,150 games, the verified archive supplied 183,228 usable stints. Game IDs, sides, ten distinct players, continuous clock, overtime, points and possession bounds were checked. All five regular-season archives passed game-level checks. Multi-player changes use the supplied simultaneous boundaries. Zero-duration or zero-possession stints are omitted, retaining counts of dropped points. The current fit used 75,112 stints and dropped 232 such points. Late fourth-quarter possessions with a 20+ point lead after six minutes receive quarter weight. Earlier season weight .7, ridge penalty 3,500. [Fit and audit](work/5d/impact2026.json).

At snapshot 61da39c5fbb973edf163, Philadelphia at the Lakers was 69.89% team only. The experimental reference was 68.97%. Jokić took 31.54 minutes, displacing Reaves 5.11, Kessler 4.54, Grimes 4.15 and others. His 3.141 × 31.54 / 48 contributed 2.064 margin points. Displaced production cost about .565, leaving +1.499. Adding 1.499 × .121616 to reference log odds yielded 72.73%. Denver lost 37.37 minutes against Golden State, mostly redistributed to Murray, Braun and Johnson, for −1.541 margin points. Each player changes sides once, 240 minutes per rotation, cap 40. Baseline subtraction cancels between paired rotations. No extra minutes division or forced player value. Redistribution is proportional and position agnostic.

| Move to Lakers, 10,000 paired paths                | LAL direct / simulated | DEN direct / simulated |
| -------------------------------------------------- | ---------------------: | ---------------------: |
| Original box, ten games each                       |          +.334 / +.330 |          −.418 / −.409 |
| Original box through season end, 52 LAL and 54 DEN |        +1.791 / +1.805 |        −2.165 / −2.187 |
| Same ten, only stint coefficients changed          |          +.959 / +.941 |        −1.278 / −1.296 |

The original +.3303 had .0056 wins paired SE. The first ten games ended January 12 UTC. The effect then expired. Expected regular wins are additive, so the difference from simulation reflects sampling. Playoff paths also change seeding and opponents. The 512-path absence check gave −.406 for Jokić and +.008 for Derrick Jones Jr. No-op paths matched exactly. The **integrated 5D** ten-game run gave +.9599 (SE .0093) and −1.2967 (.0106). The hypothetical assumes incoming players are available and ignores trade legality. [Detailed trace](work/5d/trace.json) · [integrated run](work/5d/integrated-full-a809ee40bfea6512c5f3.json).

## The title question

Five champions, three checkpoints each. All clubs enter the regular season with the same historical format. The February 1 and March 15 remaining regular fixtures use later records and are approximate. Pre-play-in forecasts use completed standings and no future opponents, seeds or bracket outcomes. Replaying the completed seasons separately consumed every locked playoff game and host. The same [play-in](https://www.nba.com/news/nba-play-in-tournament), [standings](https://www.nba.com/standings) and bracket engine ran across models. Qualification uses binary scoring for 30 clubs per year, with half-count smoothing for sampled uncertain outcomes. Title Brier sums squared errors over all teams without smoothing. No title log loss. No eliminated team receives title mass.

| Champion         | 5B probability (rank) |    Elo | All-blend | Shared-strength variation | 5B favourite |
| ---------------- | --------------------: | -----: | --------: | ------------------------: | ------------ |
| 2022 GSW         |             1.38% (9) |  1.66% |     1.79% |                     2.18% | BOS          |
| 2023 DEN         |             4.96% (6) |  6.68% |     3.99% |                     4.95% | BOS          |
| 2024 BOS         |            60.92% (1) | 52.22% |    60.06% |                    50.85% | BOS          |
| 2025 OKC         |            56.06% (1) | 57.01% |    54.83% |                    48.91% | OKC          |
| 2026 NYK         |             3.58% (5) |  2.70% |     4.38% |                     4.33% | OKC          |
| Mean title Brier |             **.7673** |  .7844 |     .7715 |                     .7738 | 2/5          |

The installed hybrid equals 5B at this cutoff. Dynamic alone scored .7910. Across 75 series at their starts, exact best-of-seven recursion gave 5B .5870 loss, .2013 Brier, 68% accuracy versus .5945, .2043 and 69.33% for all-blend. Persistent team shocks (SD .25 log odds) lowered series loss to .5849 but worsened mean pre-play-in title Brier. Across 422 individual playoff games the blend picked 15 more winners but loss rose .64600 → .64682. Across 30 play-ins it picked the same number and loss rose .65110 → .65804. No postseason switch.

| Approximate checkpoint, 150 teams each | Wins MAE | Rank MAE | 80% cover | Qualification loss / Brier / accuracy | Title Brier |
| -------------------------------------- | -------: | -------: | --------: | ------------------------------------- | ----------: |
| February 5B                            |    3.215 |    1.180 |       66% | .2850 / .0914 / 86.7%                 |       .7663 |
| February installed hybrid              |    3.221 |    1.195 |       66% | .2948 / .0958 / 86.0%                 |       .7658 |
| March 5B                               |    1.577 |     .680 |       84% | .1961 / .0645 / 90%                   |       .7782 |
| March installed hybrid                 |    1.543 |     .683 |       84% | .2010 / .0664 / 90%                   |       .7720 |

All-blend March title Brier improved to .7290, but qualification loss worsened. The persistent-shock variant increased February coverage to 76%. Early projections remain too narrow. The current 10,000-path hybrid gives Boston 34.80%, San Antonio 28.93%, Houston 15.88% and the Lakers 5.77%. Baseline Boston was 34.50%. Monte Carlo SE is at most .5 percentage points at 10,000 paths and 2.21 points at 512. These quantify simulation noise only. [Current comparison](work/5d/title-current.json) · [series](work/5d/series.json) · [all checkpoint summaries](PASS_5D_RESULTS.json).

**Résumé bullet** · Built and evaluated an NBA forecasting pipeline across 6,150 games, reducing mean log loss from 0.61743 to 0.61571 and raising verified injury coverage from 14 to 120 of 174 matchups.
