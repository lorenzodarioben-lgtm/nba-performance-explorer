"""Small reproducibility checks, paired evidence and historical reconstruction."""

from b_data import B, Counter, load, record, write
from b_scenario import prepare
from b_score import forecast, np
from b_sim import Table, historical, sample, simulate, sqrt
from core import NAMES, REG, W, batches, fmean, read
from rotation import historical as assess_old


def metric(rows, k):
    if not rows:
        return None
    p = np.array([r[k] for r in rows])
    y = np.array([r["y"] for r in rows])
    return dict(
        n=len(y),
        logLoss=-np.log(np.where(y, p, 1 - p)).mean(),
        brier=np.mean((y - p) ** 2),
        accuracy=np.mean(y == (p >= 0.5)),
    )


def injuries():
    reports = read("snapshot")["reports"] + read("5b/extra")
    data = read("2025-26")
    pred = {g["id"]: g for g in read("pred2025")["rows"]}
    state = dict(
        impact=read("rotation2025")["impact"], membership={}, recent={}, roles={}
    )
    rows = []
    counts = Counter()
    corrections = 0
    for day, batch in batches(data["games"]):
        for pdf in reports:
            if pdf["publishedAt"][:10] != day:
                continue
            for t in pdf["teams"]:
                for r in t["rows"]:
                    if (
                        r["name"] == "Yang, Hansen"
                        and state["membership"].get("1642905") == str(t["teamId"])
                        and data["names"]["1642905"] == "Yang Hansen"
                    ):
                        r["name"] = "Yang Hansen"
                        corrections += 1
            for game in batch:
                g = pred[game["id"]]
                try:
                    p, outs, _ = assess_old(g, pdf, state, data["names"])
                except ValueError as e:
                    counts[str(e)] += 1
                    continue
                counts["matched"] += 1
                rows.append(
                    dict(
                        id=g["id"],
                        date=day,
                        decade=g["decade"],
                        player=p,
                        y=g["y"],
                        outs=outs,
                        published=pdf["publishedAt"],
                        observed=pdf["retrieved"],
                        source=pdf["sha256"],
                    )
                )
        for game in batch:
            record(state, game)
    write(B / "matched.json", rows)
    dates = sorted({r["date"] for r in rows})
    pairs = [[r for r in rows if r["date"] == d] for d in dates]
    rng = np.random.default_rng(51)
    changes = []
    for indices in rng.integers(len(dates), size=(1000, len(dates))):
        sample_rows = [r for j in indices for r in pairs[j]]
        changes.append(
            metric(sample_rows, "player")["logLoss"]
            - metric(sample_rows, "decade")["logLoss"]
        )
    return dict(
        original=read("study")["counts"],
        reports=len(reports),
        counts=counts,
        aliasRows=corrections,
        dates=len(dates),
        team=metric(rows, "decade"),
        experimental=metric(rows, "player"),
        pairedDate95=np.quantile(changes, [0.025, 0.975]).tolist(),
        basis="10 AM Eastern reconstructed",
    )


def rules():
    h = [[1 if i != j else 0 for i in range(30)] for j in range(30)]
    table = Table(h, [0] * 30, list(range(30)))
    assert len(table.eligible[0]) == 15 and table.champs == set(range(4, 30, 5))
    h[0][4] = 2
    assert table.tie([0, 4]) == [0, 4] and table.tie([0, 1, 4]) == [4, 0, 1]
    table.w[15] = 80
    assert table.order([0, 15]) == [15, 0]
    for day in ["2026-04-23", "2026-07-01"]:
        s = historical(day)
        res = simulate(s, forecast(s), 3)
        for side in (0, 3):
            games = res["bracket"]["series"]
            plays = [g for g in games if g["round"] == "playIn"][side : side + 3]
            assert (
                plays[1]["winner"] == plays[2]["visitor"]
                and plays[0]["winner"] != plays[2]["host"]
            )
        if day.endswith("07-01"):
            assert res["teams"]["NYK"]["title"] == 1
    return res


def checks():
    actual = rules()
    s = load(B / "input.json")
    prepared = forecast(s)
    rows, _, pool = prepared
    old = load(next((W / "issued").glob("0022600012*")))
    current = next(g for g in rows if g["id"] == "0022600012")
    assert (
        old["homeWin"] == current["decade"]
        and old["elo"] == current["elo"]
        and old["audit"]["features"] == dict(zip(NAMES, current["x"]))
    )
    rng = np.random.default_rng(526)
    samples = []
    for target in [0.2, 0.5, 0.8]:
        g = min(rows, key=lambda g: abs(g["decade"] - target))
        p = g["decade"]
        h, a = sample(g, pool, p, rng.random(20000), rng.random(20000))
        assert (
            min(h.min(), a.min()) >= 0
            and np.all(h != a)
            and abs((h > a).mean() - p) < 5 * sqrt(p * (1 - p) / len(h))
        )
        samples.append([g["id"], p, (h > a).mean()])
    base = simulate(s, prepared, 64, detail=False)
    assert np.array_equal(base, simulate(s, prepared, 64, detail=False))
    for r in [
        dict(kind="out", player="1629029", games=1),
        dict(kind="swap", player="203999", other="1629029", games=10),
        dict(kind="streak", team="LAL", games=5),
        dict(kind="available", player="1629029", games=1),
    ]:
        ref, alt, d = prepare(
            s, rows, dict(snapshot="test", effective=s["cutoff"], **r)
        )
        if r["kind"] == "out":
            assert ref == alt and np.array_equal(
                simulate(s, prepared, 32, overrides=ref, detail=False),
                simulate(s, prepared, 32, overrides=alt, detail=False),
            )
        elif r["kind"] == "swap":
            assert set(d["teams"]) == {"LAL", "DEN"} and len(alt) > 10
        elif r["kind"] == "streak":
            assert len(alt) == 5 and all(p in (0, 1) for p in alt.values())
        else:
            assert ref != alt
    retrospective = {}
    for day in ("2026-01-01", "2026-03-01"):
        snap = historical(day)
        pre = forecast(snap)
        first = pre[0][0]
        frozen = next(g for g in read("pred2025")["rows"] if g["id"] == first["id"])
        assert (
            first["x"] == frozen["x"]
            and abs(first["decade"] - frozen["decade"]) < 1e-12
        )
        result = simulate(snap, pre, 256)
        write(B / (day + ".json"), result)
        retrospective[day] = dict(
            paths=256,
            winsMAE=fmean(
                abs(t["wins"] - actual["teams"][k]["wins"])
                for k, t in result["teams"].items()
            ),
            playoffBrier=fmean(
                (t["playoffs"] - actual["teams"][k]["playoffs"]) ** 2
                for k, t in result["teams"].items()
            ),
        )
    equal = simulate(s, forecast(s, True), 64, detail=False)
    frozen = [g for g in read("pred2025")["rows"] if g["competition"] == REG]
    report = dict(
        frozen={k: metric(frozen, k) for k in ["decade", "elo"]},
        scores=load(B / "evaluation.json"),
        injuries=injuries(),
        reconstruction=retrospective,
        winChecks20000=samples,
        equalRestMeanAbsWins=np.mean(abs((base - equal)[:, :, 0].mean(0))),
        restPaths=64,
        completed="2025-26 NYK, 91 locked games",
        preserved=old["homeWin"],
    )
    write(B / "checks.json", report)
    print({k: v for k, v in report.items() if k != "scores"})


if __name__ == "__main__":
    checks()
