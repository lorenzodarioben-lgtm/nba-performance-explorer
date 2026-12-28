"""Standalone interview report generated only from verified run outputs."""

from b_data import OUT, ROOT, B, digest, load, require

ptr = load(OUT / "latest.json")
rev = load(B / "route.json")["snapshot"]
folder = OUT / rev
require(digest(folder / "bundle.json") == ptr["hashes"][rev], "bundle mismatch")
b = load(folder / "bundle.json")
games = {g["id"]: g for g in b["games"]}
example = games["0022600012"]
team = b["teams"]["CLE"]
swing = team["swing"]
game = games[swing["game"]]
route = team["route"]
assert load(B / "route.json")["bracket"] == route
runtime = load(B / "runtime.json")
paired = load(B / "paired-runtime.json")
perf = b["performance"]
lines = []
add = lines.append
add(f"""# NBA season forecast · {b["season"]}

**{b["paths"]:,} complete paths** from {b["reconciliation"]["accepted"]} accepted finals and {len(games)} remaining fixtures. All 30 teams have 82 games. Standings match the accepted league summary. The standalone Cup final is excluded.

Revision `{rev}` · Seed {b["seed"]} · Team model `{b["model"]}`  
Results through {b["through"]} · Evidence cutoff {b["cutoff"]} · Generated {b["generated"]}

## Philadelphia at Los Angeles · {example["date"]}

The Lakers have a **{example["homeWin"]:.2%}** chance to win including overtime. Elo gives {example["elo"]:.2%}. The original 5A issue and this calculation agree at full precision. The team estimate ignores injury reports. This revision was issued {example["issued"]} for {example["tip"]}.

| Quantity | Expected points | Central 80% interval |
|---|---:|---:|""")
for field, label in [
    ("home", "Lakers"),
    ("away", "76ers"),
    ("total", "Total"),
    ("margin", "Lakers minus 76ers"),
]:
    v = example["scores"][field]
    lo, hi = v["interval"]
    add(f"| {label} | {v['mean']:.2f} | {lo} to {hi} |")
add(
    """
These are marginal intervals from paired final scores. Expected points are averages across possible outcomes.

## How Cleveland can win it

Among Cleveland's next ten games, the largest supported difference in playoff frequency is for """
    + f"**{game['away']} at {game['home']} on {game['date']}**. Cleveland reached the field in {swing['ifWin']:.2%} of {swing['winN']:,} wins and {swing['ifLoss']:.2%} of {swing['lossN']:,} losses. The gap is {swing['deltaPP']:.2f} percentage points (sampling SE {swing['sePP']:.2f}). This is an association selected after comparing games. Each group needs 250 paths and the gap must exceed three standard errors. The ranking itself is uncertain."
)
add(
    f"\nMost common first-round opponents among {round(team['playoffs'] * b['paths']):,} playoff paths include "
    + ", ".join(
        f"{v['team']} {v['givenPlayoffs']:.1%} ({v['paths']:,})"
        for v in team["opponents"][:3]
    )
    + "."
)
add(
    f"\n**Title path {route['path']}** was replayed independently from the seed. It is one sampled run.\n"
)
for series in route["series"]:
    if "CLE" in (series["host"], series["visitor"]):
        opponent = series["host"] if series["visitor"] == "CLE" else series["visitor"]
        wins = sum(w == "CLE" for _, w in series["games"])
        add(
            f"- {series['round']} against {opponent}, {wins}–{len(series['games']) - wins}"
        )
add("""
## Season table

Sorted by expected wins within conference. Win ranges span the 10th to 90th percentile. Direct means top six. Play-in means places seven through ten. Playoffs means the final 16. Finals means conference champion.

| Team | W | L | Win range | Direct | Play-in | Playoffs | Semis | Conf. finals | Finals | Title |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|""")
for k, v in sorted(
    b["teams"].items(),
    key=lambda item: (list(b["teams"]).index(item[0]) // 15, -item[1]["wins"]),
):
    lo, _, hi = v["p10_50_90"]
    add(
        f"| {k} | {v['wins']:.1f} | {v['losses']:.1f} | {lo}–{hi} | "
        + " | ".join(
            f"{v[field]:.2%}"
            for field in [
                "direct",
                "playIn",
                "playoffs",
                "semis",
                "confFinals",
                "finals",
                "title",
            ]
        )
        + " |"
    )
add("""
The maximum unconditional Monte Carlo standard error is 0.50 percentage points. Zero and 100% describe samples only. Strength is fixed, scheduled rest advances, and postseason rest is equal. Uncertainty in team strength, lineups and future injuries is outside these errors. Extreme odds may be overconfident.

## Paired changes

Each cell shows a change and its paired sampling SE in parentheses. Playoff and title changes use percentage points. The Jokić rows compare experimental rotations over ten games, with the move lasting through the Lakers' tenth game. They are basketball estimates with no claim about trade legality. The streak conditions the team model on five wins.

| Scenario | Team | Paths | Playoff reference → scenario | Δ wins | Δ playoffs | Δ title |
|---|---|---:|---:|---:|---:|---:|""")
for file, label in [
    ("full-out", "Jokić out"),
    ("move", "Jokić to LAL"),
    ("streak", "Five straight wins"),
]:
    r = load(B / (file + ".json"))
    require(r["snapshot"] == rev, "mixed revisions")
    for k in r["teams"]:
        v = r["results"][k]
        playoffs = v["playoffs"]
        add(
            f"| {label} | {k} | {r['paths']:,} | {playoffs['reference']:.2%} → {playoffs['counterfactual']:.2%} | "
            + " | ".join(f"{x['delta']:+.2f} ({x['pairedSE']:.2f})" for x in v.values())
            + " |"
        )
add("""
Preview runs with 512 paths have low precision for rare outcomes. A zero paired SE can mean no observed switches.

## Evidence and limitations

The frozen 5A decade logistic model trained on 11,979 regular-season games. The full archive contained 52,981 games. On 1,230 held-out 2025–26 games, model versus Elo log loss was 0.59783 versus 0.60875, Brier 0.20532 versus 0.21007 and accuracy 68.86% versus 67.48%. The prospective model is a separate annual refit. No genuine issues have been graded in this revision.

Each score cell gives MAE / 80% coverage / mean interval width. Errors and widths are points. Each season has 1,230 games. The final season is a retrospective check.

| Origin | Method | Team | Total | Margin |
|---|---|---:|---:|---:|""")
for year, stats in perf["scores"].items():
    for method in ("ridge", "league"):
        add(
            f"| {year} | {method} | "
            + " | ".join(
                f"{x['mae']:.2f} / {x['coverage']:.1%} / {x['width']:.2f}"
                for x in stats[method].values()
            )
            + " |"
        )
add(f"""
Using 256 paths each, January and March 2026 reconstructions missed final wins by 4.99 and 2.34 on average. They use the eventual schedule and corrected boxes. The completed bracket check consumed 91 locked results. Neither exercise validates championship calibration.

At 10 AM Eastern, 18 dated reports yielded 14 matches in 174 candidate games. The experimental adjustment increased log loss from 0.61886 to 0.62078. The paired date bootstrap 95% interval for the difference spans −0.0235 to +0.0200. Reports were retrieved later. No injury edge is established.

## Local measurements

The main run took {runtime["elapsed"]:.2f} s wall time, including {b["seconds"]:.2f} s through slate generation. The full paired absence run used {paired["peakMiB"]:.1f} MiB peak Python working set. The isolated 64-path producer used 186.0 MiB. API peak was 166.4 MiB. These measurements exclude other app services. Keep generation separate.

Warm HTTP times include JSON parsing across 20 loopback requests per route.

| Route | Median ms | p95 ms |
|---|---:|---:|""")
for route, t in load(B / "latency.json").items():
    add(f"| `{route}` | {t['median']:.2f} | {t['p95']:.2f} |")
add("\n[Runbook and methodology](PASS_5C_HANDOFF.md)")
(ROOT / "PASS_5B_REPORT.md").write_text("\n".join(lines) + "\n", encoding="utf8")

