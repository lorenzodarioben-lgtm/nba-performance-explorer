"""Chronological scoring layer. Reweight complete paired residuals by winner."""

from collections import deque

import core  # noqa: F401 - set numerical thread limits before importing numpy
import joblib
import numpy as np
from b_data import META, B, load, require, write
from core import (
    NAMES,
    REG,
    W,
    batches,
    digest,
    fmean,
    matchup,
    opening,
    ordinal,
    profile,
    read,
    season,
    update,
)
from models import score
from sklearn.linear_model import Ridge


def feature(s, g, league):
    left, right = [profile(s, t, ordinal(g["date"])) for t in (g["h"], g["a"])]
    # Team tempo and efficiencies in levels complement home-away differences.
    levels = [
        (left[i] or d) + (right[i] or d) - 2 * d
        for i, d in [(7, 100), (8, 112), (9, 112)]
    ]
    return [league - 224, *levels, *[v or 0 for v in g["x"]]]


def model(y):
    p = W / f"{y}.joblib"
    require(
        digest(p) == META["models"][str(y)]["sha"] and META["featureOrder"] == NAMES,
        "model mismatch",
    )
    return joblib.load(p)["decade"]


def fit(x, y):
    x = np.array(x)
    mean = x.mean(0)
    sd = x.std(0).clip(0.001)
    m = Ridge(alpha=250).fit((x - mean) / sd, y)
    return dict(
        mean=mean.tolist(),
        sd=sd.tolist(),
        coef=m.coef_.tolist(),
        bias=m.intercept_.tolist(),
    )


def predict(m, x):
    return ((np.array(x) - m["mean"]) / m["sd"]) @ np.array(m["coef"]).T + m["bias"]


def outcomes(mu, errors):
    # Sorted signed residuals. Half-up rounding of away and margin, discard tied finals.
    total, margin = (mu + errors).T
    diff = np.floor(margin + 0.5).astype(int)
    away = np.maximum(
        np.floor((total - diff) / 2 + 0.5).astype(int), np.maximum(-diff, 0)
    )
    left, right = diff.searchsorted([0, 1])
    require(0 < left <= right < len(diff), "insufficient winner support")
    return away, diff, int(left), int(right)


def distribution(mu, errors, p):
    away, diff, l, r = outcomes(mu, errors)
    weights = np.zeros(len(diff))
    weights[:l] = (1 - p) / l
    weights[r:] = p / (len(diff) - r)
    home = away + diff
    result = {"level": 0.8}
    for k, v in zip(
        ("home", "away", "total", "margin"), (home, away, home + away, diff)
    ):
        mass = np.bincount(v - v.min(), weights=weights)
        lo, hi = mass.cumsum().searchsorted([0.1, 0.9]) + v.min()
        result[k] = dict(mean=float(v @ weights), interval=[int(lo), int(hi)])
    return result


def metrics(pred, actual):
    report = {}
    for k, idx in [
        ("team", ["home", "away"]),
        ("total", ["total"]),
        ("margin", ["margin"]),
    ]:
        pairs = [(r[name], a[name]) for r, a in zip(pred, actual) for name in idx]
        report[k] = dict(
            mae=fmean(abs(v["mean"] - a) for v, a in pairs),
            coverage=fmean(v["interval"][0] <= a <= v["interval"][1] for v, a in pairs),
            width=fmean(v["interval"][1] - v["interval"][0] for v, a in pairs),
        )
    return report


def ordered(err):
    e = np.array(err)
    return e[e[:, 1].argsort(kind="stable")]


def evaluate():
    X, Y, errors, naive = [], [], [], []
    stats = {}
    prior = []
    league = deque(maxlen=400)
    for year in range(2021, 2026):
        s = opening()
        x, y, ps = [], [], []
        pred = {g["id"]: g for g in read(f"pred{year}")["rows"]}
        for day, batch in batches(read(season(year))["games"]):
            for game in batch:
                if game["competition"] != REG:
                    continue
                g = pred[game["id"]]
                x.append(feature(s, g, fmean(league) if league else 224))
                y.append([g["hp"] + g["ap"], g["hp"] - g["ap"]])
                ps.append(g["decade"])
            for game in batch:
                if game["competition"] == REG:
                    league.append(game["hp"] + game["ap"])
                    update(s, game, pred[game["id"]])
        if X:
            m = fit(X, Y)
            mu = predict(m, x)
            base = np.array([[v[0] + 224, 2.5] for v in x])
            if errors:
                actual = [
                    dict(home=(t + d) / 2, away=(t - d) / 2, total=t, margin=d)
                    for t, d in y
                ]
                stats[year] = dict(games=len(y), residualN=len(errors))
                for name, means, err in [
                    ("ridge", mu, errors),
                    ("league", base, naive),
                ]:
                    pool = ordered(err)
                    stats[year][name] = metrics(
                        [distribution(u, pool, p) for u, p in zip(means, ps)], actual
                    )
                write(
                    B / f"score-{year}.json",
                    dict(model=m, errors=ordered(errors).tolist(), league=prior),
                )
            if year < 2025:
                errors.extend(y - mu)
                naive.extend(y - base)
        prior = list(league)
        X.extend(x)
        Y.extend(y)
    write(
        B / "score-2026.json",
        dict(model=fit(X, Y), errors=ordered(errors).tolist(), league=prior),
    )
    write(B / "evaluation.json", stats)
    print(stats)


def forecast(s, equal=False, *, layer=None, estimator=None, transform=None, intervals=True):
    if 'policy' in s and transform is None:
        from d_runtime import transform as build_policy
        transform = build_policy(s)
    year = int(s["season"][:4])
    layer = layer or load(B / f"score-{year}.json")
    pool = np.array(layer["errors"])
    state = s["state"]
    league = deque(layer["league"], maxlen=400)
    dates = {}
    for g in sorted(s["games"], key=lambda r: r["date"]):
        if g["competition"] == REG:
            league.append(g["hp"] + g["ap"])
        for t in (g["h"], g["a"]):
            dates.setdefault(t, []).append(ordinal(g["date"]))
    avg = fmean(league)

    def one(f, even):
        h, a, d = f["h"], f["a"], ordinal(f["date"])
        g = dict(f, **matchup(state, h, a, f["date"], f["neutral"]))

        def rest(t):
            days = dates.get(t, [])
            r = min(5, d - days[-1] - 1) if days else 5
            return [r, int(r == 0), sum(d - u <= 7 for u in days)]

        g["x"][1:4] = [0] * 3 if even else [u - v for u, v in zip(rest(h), rest(a))]
        g["label"] = s["teams"][str(a)] + "@" + s["teams"][str(h)]
        return g

    rows = []
    for f in s["future"]:
        rows.append(one(f, equal))
        for t in (f["h"], f["a"]):
            dates.setdefault(t, []).append(ordinal(f["date"]))
    post = [
        one(dict(h=int(h), a=int(a), date=f"{year + 1}-06-30", neutral=False), True)
        for h in s["teams"]
        for a in s["teams"]
        if a != h
    ]
    allrows = rows + post
    score(allrows, {"decade": estimator if estimator is not None else model(year)})
    if transform is not None:
        transform(allrows)
    mus = predict(layer["model"], [feature(state, g, avg) for g in allrows])
    for g, u in zip(allrows, mus):
        g["mu"] = u.tolist()
        if "id" in g and intervals:
            g["scores"] = distribution(u, pool, g["decade"])
    return rows, {(g["h"], g["a"]): g["decade"] for g in post}, pool


if __name__ == "__main__":
    evaluate()
    rows, _, _ = forecast(load(B / "input.json"))
    r = next(g for g in rows if g["id"] == "0022600012")
    print(r)
    assert r["decade"] == load(next((W / "issued").glob("0022600012*")))["homeWin"]
