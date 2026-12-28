"""Fixed-strength path simulator. Team indices are division-major, East first."""

from collections import defaultdict
from fractions import Fraction
from itertools import groupby
from math import sqrt

from b_data import B, Counter, load, opening_at, require
from b_score import forecast, np, outcomes
from core import REG, generate, hashlib, read

TEAMS = "BOS BKN NYK PHI TOR CHI CLE DET IND MIL ATL CHA MIA ORL WAS DEN MIN OKC POR UTA GSW LAC LAL PHX SAC DAL HOU MEM NOP SAS".split()
DIV = [list(range(i, i + 5)) for i in range(0, 30, 5)]
CONF = [list(range(i, i + 15)) for i in (0, 15)]
ROUNDS = ["playoffs", "semis", "confFinals", "finals", "title"]
RULES = dict(
    version="NBA-2026-27-L2",
    sources=[
        "https://www.nba.com/standings",
        "https://www.nba.com/news/faq",
        "https://www.nba.com/news/nba-play-in-tournament",
        "https://pr.nba.com/nba-playoff-seeding-changes",
        "https://pr.nba.com/nba-finals-format-change-2014/",
        "https://www.nba.com/news/pelicans-spurs-paris-manchester",
    ],
)
SEED = 52627


class Table:
    def __init__(self, h2h, diff, lot):
        self.h = h2h
        self.w = list(map(sum, h2h))
        self.diff = diff
        self.lot = lot
        self.eligible = []
        for c in CONF:
            threshold = sorted(self.w[i] for i in c)[-10]
            self.eligible.append([i for i in c if self.w[i] >= threshold])
        self.champs = set()
        for d in DIV:
            best = max(self.w[i] for i in d)
            self.champs.add(self.tie([i for i in d if self.w[i] == best])[0])

    def rate(self, i, group):
        w = sum(self.h[i][j] for j in group)
        return Fraction(w, w + sum(self.h[j][i] for j in group) or 1)

    def tie(self, ids):
        if len(ids) < 2:
            return ids
        head = lambda i: self.rate(i, ids)
        champ = self.champs.__contains__
        criteria = [head, champ] if len(ids) == 2 else [champ, head]
        if len({i // 5 for i in ids}) == 1:
            criteria.append(lambda i: self.rate(i, DIV[i // 5]))
        criteria.extend(
            [
                lambda i: self.rate(i, CONF[i // 15]),
                lambda i: self.rate(i, self.eligible[i // 15]),
            ]
        )
        if len(ids) == 2:
            criteria.append(lambda i: self.rate(i, self.eligible[1 - i // 15]))
        criteria.extend([self.diff.__getitem__, self.lot.__getitem__])
        for fn in criteria:
            groups = defaultdict(list)
            for i in ids:
                groups[fn(i)].append(i)
            if len(groups) > 1:
                return [
                    i for k in sorted(groups, reverse=True) for i in self.tie(groups[k])
                ]
        raise ValueError("unresolved draw")

    def order(self, group):
        wins = self.w.__getitem__
        return [
            i
            for _, tied in groupby(sorted(group, key=wins, reverse=True), wins)
            for i in self.tie(list(tied))
        ]


def stream(seed, slot, n):
    tag = int.from_bytes(hashlib.sha256(slot.encode()).digest()[:8], "little")
    return np.random.default_rng([seed, tag]).random(n)


def sample(g, pool, p, u, v):
    away, d, l, r = outcomes(g["mu"], pool)
    ix = np.where(u < p, r + (len(d) - r) * v, l * v).astype(int)
    return away[ix] + d[ix], away[ix]


def postseason(table, probs, draw, locks, path, counts):
    bracket = []
    reached = [[], [], [], [], []]
    regular = []
    used = 0
    seeds = {}

    def series(a, b, slot, round_, single=False):
        nonlocal used
        if round_ == 3:
            a, b = table.order([a, b])
        elif not single and seeds[b] < seeds[a]:
            a, b = b, a
        scores = {a: 0, b: 0}
        games = []
        target = 1 if single else 4
        locked = locks.get((single, min(a, b), max(a, b)), [])
        for k, home in enumerate((True, True, False, False, True, False, True)):
            h, v = (a, b) if home else (b, a)
            if k < len(locked):
                lh, lv, w = locked[k]
                require(
                    (h, v) == (lh, lv),
                    "locked venue mismatch " + str((slot, h, v, lh, lv)),
                )
                used += 1
            else:
                w = h if draw[slot * 7 + k] < probs[h][v] else v
            games.append([TEAMS[h], TEAMS[w]])
            scores[w] += 1
            if scores[w] == target:
                break
        label = "playIn" if single else ROUNDS[round_]
        bracket.append(
            dict(
                round=label,
                host=TEAMS[a],
                visitor=TEAMS[b],
                winner=TEAMS[w],
                games=games,
            )
        )
        if not single:
            reached[round_ + 1].append(w)
            if counts is not None:
                counts[round_, min(a, b), max(a, b)][w, len(games)] += 1
        return w

    for side, c in enumerate(CONF):
        order = table.order(c)
        regular.extend(order)
        a, b, x, y = order[6:10]
        seven = series(a, b, side * 3, -1, True)
        survivor = series(x, y, side * 3 + 1, -1, True)
        eight = series(b if a == seven else a, survivor, side * 3 + 2, -1, True)
        field = order[:6] + [seven, eight]
        seeds.update({t: i + 1 for i, t in enumerate(field)})
        reached[0].extend(field)
        level = [field[i] for i in (0, 7, 3, 4, 1, 6, 2, 5)]
        slot = 6 + side * 7
        for rnd in range(3):
            level = [
                series(h, v, slot + i, rnd)
                for i, (h, v) in enumerate(zip(level[::2], level[1::2]))
            ]
            slot += len(level)
    winner = series(*reached[3], 20, 3)
    require(used == sum(map(len, locks.values())), "unconsumed postseason final")
    return (
        regular,
        seeds,
        reached,
        dict(path=path, champion=TEAMS[winner], series=bracket),
    )


def simulate(s, prepared, n=10000, seed=SEED, overrides=None, detail=True, selected=0, shocks=None):
    require(s["season"] in ("2021-22", "2022-23", "2023-24", "2024-25", "2025-26", "2026-27"), "unsupported format")
    require(2 <= n <= 10000 and 0 <= selected < n, "invalid run size")
    require(not s["reconciliation"]["issues"], "incomplete schedule")
    rows, post, pool = prepared
    idx = {int(t): TEAMS.index(name) for t, name in s["teams"].items()}
    probs = [[None] * 30 for _ in TEAMS]
    for (h, a), p in post.items():
        probs[idx[h]][idx[a]] = p
    if shocks is not None:
        from scipy.special import expit, logit
        logits = logit(np.array([[v if v is not None else .5 for v in row] for row in probs]))
        require(shocks.shape == (n,30), "bad path shocks")
    # Separate draw coordinates ensure branches never shift downstream randomness.
    pair = np.zeros((n, 30, 30), dtype=np.int8)
    differential = np.zeros((n, 30), dtype=np.int32)
    games = np.zeros(30, int)
    locks = defaultdict(list)
    impact = defaultdict(list)
    trace = []
    for g in sorted(s["games"], key=lambda r: r["date"]) + rows:
        h, a = idx[g["h"]], idx[g["a"]]
        if g["competition"] != REG:
            if "hp" in g:
                locks[g["competition"] == "play-in", min(h, a), max(h, a)].append(
                    (h, a, h if g["hp"] > g["ap"] else a)
                )
            continue
        games[[h, a]] += 1
        if "hp" in g:
            diff = g["hp"] - g["ap"]
            pair[:, h if diff > 0 else a, a if diff > 0 else h] += 1
        else:
            i = g["id"]
            p = (overrides or {}).get(i, g["decade"])
            if shocks is not None:
                p = expit(logit(p) + shocks[:,h] - shocks[:,a])
            hp, ap = sample(
                g, pool, p, stream(seed, i, n), stream(seed, i + "score", n)
            )
            diff = hp - ap
            win = diff > 0
            pair[:, h, a] += win
            pair[:, a, h] += ~win
            if detail:
                trace.append([i, int(hp[selected]), int(ap[selected])])
                for t, v in [(h, win), (a, ~win)]:
                    if len(impact[t]) < 10:
                        impact[t].append((i, v))
        # Reconstruct point differential in the same loop as the score draw.
        differential[:, h] += diff
        differential[:, a] -= diff
    require(
        np.all(games == 82) and np.all(pair.sum((1, 2)) == 1230), "record conservation"
    )
    wins = pair.sum(2)
    ranks = np.zeros((n, 30), np.int8)
    seeds = np.zeros_like(ranks)
    stages = np.zeros((n, 30, 5), bool)
    counts = defaultdict(Counter) if detail else None
    routes = {}
    draws = np.stack([stream(seed, "slot" + str(i), n) for i in range(147)], axis=1)
    lots = np.stack([stream(seed, "lot" + t, n) for t in TEAMS], axis=1)
    for path in range(n):
        table = Table(pair[path].tolist(), differential[path].tolist(), lots[path])
        path_probs = probs if shocks is None else expit(logits + shocks[path,:,None] - shocks[path,None,:])
        order, field, rounds, bracket = postseason(
            table, path_probs, draws[path], locks, path, counts
        )
        if path == selected:
            example = bracket
        routes.setdefault(bracket["champion"], bracket)
        ranks[path, order] = list(range(1, 16)) * 2
        for i, k in field.items():
            seeds[path, i] = k
        for j, teams in enumerate(rounds):
            stages[path, teams, j] = True
    require(
        np.all(stages.sum(1) == [16, 8, 4, 2, 1])
        and np.all(stages[:, :, 1:] <= stages[:, :, :-1]),
        "stage totals",
    )
    require(np.all((ranks > 0) & ((seeds > 0) == stages[:, :, 0])), "invalid bracket")
    if not detail:
        return np.stack([wins, stages[:, :, 0], stages[:, :, 4]], axis=2).astype(float)
    series = []
    opponents = defaultdict(Counter)
    for (rnd, i, j), hist in sorted(counts.items()):
        total = sum(hist.values())
        series.append(
            dict(
                round=ROUNDS[rnd],
                teams=[TEAMS[i], TEAMS[j]],
                paths=total,
                probability=total / n,
                results=[
                    dict(winner=TEAMS[t], games=k, count=c, givenMatch=c / total)
                    for (t, k), c in sorted(hist.items())
                ],
            )
        )
        if rnd == 0:
            opponents[i][TEAMS[j]] = total
            opponents[j][TEAMS[i]] = total
    teams = {}
    for i, t in enumerate(TEAMS):
        odds = stages[:, i].mean(0)
        swings = []
        for gid, won in impact[i]:
            nw = int(won.sum())
            if min(nw, n - nw) < 250:
                continue
            pw, pl = [float(stages[mask, i, 0].mean()) for mask in (won, ~won)]
            se = sqrt(pw * (1 - pw) / nw + pl * (1 - pl) / (n - nw))
            if pw - pl > 3 * se:
                swings.append(
                    dict(
                        game=gid,
                        winN=nw,
                        lossN=n - nw,
                        ifWin=pw,
                        ifLoss=pl,
                        deltaPP=100 * (pw - pl),
                        sePP=100 * se,
                    )
                )
        rank = ranks[:, i]
        teams[t] = dict(
            wins=wins[:, i].mean(),
            losses=82 - wins[:, i].mean(),
            p10_50_90=np.quantile(
                wins[:, i], [0.1, 0.5, 0.9], method="inverted_cdf"
            ).tolist(),
            ranks=(np.bincount(rank, minlength=16)[1:] / n).tolist(),
            seeds=(np.bincount(seeds[:, i], minlength=9)[1:] / n).tolist(),
            direct=(rank <= 6).mean(),
            playIn=((rank >= 7) & (rank <= 10)).mean(),
            topTen=(rank <= 10).mean(),
            **dict(zip(ROUNDS, odds)),
            opponents=[
                dict(team=o, paths=c, givenPlayoffs=c / int(stages[:, i, 0].sum()))
                for o, c in opponents[i].most_common()
            ],
            swing=max(swings, key=lambda v: v["deltaPP"], default=None),
            route=routes.get(t),
        )
    return dict(
        paths=n,
        seed=seed,
        worstSEpp=50 / sqrt(n),
        teams=teams,
        series=series,
        bracket=example,
        rules=RULES,
        selectedGames=trace,
    )


def historical(day):
    data = read("2025-26")
    past = [g for g in data["games"] if g["date"] < day]
    future = [
        {k: g[k] for k in ("id", "h", "a", "date", "neutral", "competition")}
        for g in data["games"]
        if g["date"] >= day and g["competition"] == REG
    ]
    future.sort(key=lambda g: (g["date"], g["id"]))
    state = opening_at(2025)
    generate(state, dict(games=past, teams=data["teams"]), 2025)
    return dict(
        season="2025-26",
        games=past,
        future=future,
        teams=data["teams"],
        state=state,
        reconciliation={"issues": []},
        cutoff=day,
    )


if __name__ == "__main__":
    s = historical("2026-07-01")
    print(simulate(s, forecast(s), 2)["bracket"]["champion"])
    s = load(B / "input.json")
    print(simulate(s, forecast(s), 100)["bracket"]["champion"])
