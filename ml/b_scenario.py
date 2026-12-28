"""Bounded, paired counterfactuals. No writes or mutations of the base revision."""

import sys
if __name__ == "__main__" and sys.platform == "linux":
    import resource
    import os
    os.nice(8)
    resource.setrlimit(resource.RLIMIT_AS, (1280 << 20, 1280 << 20))
    resource.setrlimit(resource.RLIMIT_CPU, (52, 55))
from typing import Literal

import jsonschema
from b_data import OUT, TypedDict, load, require
from b_score import forecast
from b_sim import SEED, TEAMS, simulate, sqrt
from core import REG, ROOT, datetime, digest, json, now
from rotation import adjusted, rotation


class Request(TypedDict, total=False):
    snapshot: str
    effective: str
    kind: Literal["out", "available", "move", "swap", "force", "streak"]
    player: str
    other: str
    team: str
    game: str
    games: int
    until: str


def prepare(s, rows, r: Request):
    kind = r["kind"]
    effective = r["effective"]
    require(
        effective.endswith("Z")
        and datetime.fromisoformat(effective) >= datetime.fromisoformat(s["cutoff"]),
        "invalid effective date",
    )
    candidates = [
        g
        for g in rows
        if g["competition"] == REG
        and datetime.fromisoformat(g["tip"]) >= datetime.fromisoformat(effective)
    ]
    fields = {
        "force": {"game", "team"},
        "streak": {"team"},
        "out": {"player"},
        "available": {"player"},
        "move": {"player", "team"},
        "swap": {"player", "other"},
    }
    require(
        kind in fields
        and set(r)
        == fields[kind]
        | {"kind", "effective", "snapshot"}
        | (set() if kind == "force" else {"until" if "until" in r else "games"}),
        "invalid request fields",
    )
    n = r.get("games", 1)
    require(type(n) == int and 1 <= n <= 82, "invalid duration")
    ids = {v: int(k) for k, v in s["teams"].items()}
    if "team" in r:
        require(r["team"] in ids, "unknown team")
    state = s["rotation"]
    rosters = {}
    names = {}
    for f in s["facts"].values():
        for side in f["teams"]:
            t = int(side["teamId"][4:])
            if t not in rosters:
                rosters[t] = {p["playerId"] for p in side["roster"]}
                names.update({p["playerId"]: p["name"] for p in side["roster"]})

    def owner(p):
        found = [t for t, players in rosters.items() if p in players]
        require(
            len(found) == 1 and p in state["roles"],
            "missing unique roster or prior minutes",
        )
        return found[0]

    players = {}
    forcing = kind in ("force", "streak")
    if forcing:
        team = ids[r["team"]]
        affected = {team}
        if kind == "force":
            candidates = [g for g in candidates if g["id"] == r["game"]]
    else:
        p = r["player"]
        src = owner(p)
        players[p] = names[p]
        team = src
        changed = {t: set(ps) for t, ps in rosters.items()}
        if kind in ("move", "swap"):
            if kind == "swap":
                q = r["other"]
                team = owner(q)
                players[q] = names[q]
                changed[team].remove(q)
                changed[src].add(q)
            else:
                team = ids[r["team"]]
            require(team != src and team in changed, "invalid destination")
            changed[src].remove(p)
            changed[team].add(p)
        affected = {src, team}
    anchor = [g for g in candidates if team in (g["h"], g["a"])]
    if "until" in r:
        end = datetime.fromisoformat(r["until"])
        require(
            kind != "streak"
            and r["until"].endswith("Z")
            and anchor
            and datetime.fromisoformat(anchor[0]["tip"])
            <= end
            <= datetime.fromisoformat(anchor[-1]["tip"]),
            "invalid end",
        )
    else:
        require(len(anchor) >= n, "insufficient eligible games")
        end = datetime.fromisoformat(anchor[n - 1]["tip"])
    ref, alt, details = {}, {}, []
    shown = set()
    for g in candidates:
        i, h, a = g["id"], g["h"], g["a"]
        if not affected.intersection((h, a)) or datetime.fromisoformat(g["tip"]) > end:
            continue
        detail = dict(id=i, official=g["decade"])
        if forcing:
            ref[i] = g["decade"]
            alt[i] = float(team == h)
        else:
            require(not s["facts"][i].get("unmatched"), "unresolved player report")
            sides = {int(x["teamId"][4:]): x for x in s["facts"][i]["teams"]}
            unavailable = {
                t: {v["playerId"] for v in side["availability"] if v["status"] == "out"}
                for t, side in sides.items()
            }

            def project(t, scenario):
                outs = unavailable[t].copy()
                force = None
                if scenario:
                    if kind == "out":
                        outs.add(p)
                    if kind == "available" and t == src:
                        outs.discard(p)
                        force = p
                    if kind in ("move", "swap"):
                        # Explicitly assume incoming players can play for the new club.
                        force = (
                            p
                            if t == team
                            else q
                            if kind == "swap" and t == src
                            else None
                        )
                        if force:
                            outs.discard(force)
                roster = (changed if scenario else rosters)[t]
                z = rotation(state, str(t), outs, roster, force)
                m = z["minutes"]
                require(
                    abs(sum(m.values()) - 240) < 1e-7
                    and min(m.values()) >= 0
                    and max(m.values()) <= 48
                    and not outs.intersection(m),
                    "rotation invariant",
                )
                return z

            for label, target, scenario in [
                ("reference", ref, False),
                ("counterfactual", alt, True),
            ]:
                left, right = [project(t, scenario) for t in (h, a)]
                require(
                    not left["minutes"].keys() & right["minutes"].keys(),
                    "duplicate player",
                )
                target[i] = adjusted(g["decade"], state, left, right)
                if affected.intersection((h, a)) - shown:
                    detail[label + "Minutes"] = {
                        s["teams"][str(t)]: z["minutes"]
                        for t, z in [(h, left), (a, right)]
                    }
        shown.update((h, a))
        details.append(
            dict(
                **detail,
                reference=ref[i],
                counterfactual=alt[i],
                deltaPP=100 * (alt[i] - ref[i]),
            )
        )
    require(details, "empty window")
    return (
        ref,
        alt,
        dict(
            players=players,
            teams=[s["teams"][str(t)] for t in sorted(affected)],
            games=details,
            ends=end.isoformat(),
            experimental=not forcing,
        ),
    )


def scenario(s, r, n):
    jsonschema.validate(r, load(ROOT / "request.schema.json"))
    require(r["snapshot"] == s["snapshot"], "stale base")
    prepared = forecast(s)
    ref, alt, details = prepare(s, prepared[0], r)
    baseline = simulate(s, prepared, n, overrides=ref, detail=False)
    experiment = simulate(s, prepared, n, overrides=alt, detail=False)
    delta = experiment - baseline
    delta[:, :, 1:] *= 100
    results = {}
    for i, t in enumerate(TEAMS):
        results[t] = {
            name: dict(
                reference=baseline[:, i, k].mean(),
                counterfactual=experiment[:, i, k].mean(),
                delta=delta[:, i, k].mean(),
                pairedSE=delta[:, i, k].std(ddof=1) / sqrt(n),
            )
            for k, name in enumerate(["wins", "playoffs", "title"])
        }
    return dict(
        snapshot=s["snapshot"],
        cutoff=s["cutoff"],
        request=r,
        paths=n,
        seed=SEED,
        depth="full" if n == 10000 else "preview",
        units="delta and pairedSE in wins or percentage points",
        results=results,
        **details,
    )


if __name__ == "__main__":
    import os
    if os.getenv("NBA_5D"):
        from d_local import lock
        guard = lock("compute", 25)
        guard.__enter__()
    ptr = load(OUT / "latest.json")
    r = json.loads(sys.stdin.buffer.read().decode("utf-8-sig"))
    require(r["snapshot"] == ptr["snapshot"], "stale snapshot")
    if os.getenv("NBA_5D"):
        require(0 <= (datetime.fromisoformat(now()) - datetime.fromisoformat(ptr["checked"])).total_seconds() < 7200, "stale schedule")
    s = load(OUT / ptr["snapshot"] / "input.json")
    require(
        digest(OUT / ptr["snapshot"] / "input.json")
        == load(OUT / ptr["snapshot"] / "hashes.json")["input.json"],
        "snapshot integrity",
    )
    require(
        not s["reconciliation"]["issues"]
        and (
            not ptr["nextTip"]
            or datetime.fromisoformat(ptr["nextTip"]) > datetime.fromisoformat(now())
        ),
        "expired snapshot",
    )
    try:
        result = scenario(s, r, 10000 if "--full" in sys.argv else 512)
        jsonschema.validate(result, load(ROOT / "result.schema.json"))
        print(json.dumps(result, allow_nan=False))
    except (KeyError, TypeError, ValueError) as e:
        print(
            json.dumps(
                dict(error=str(e) if isinstance(e, ValueError) else "invalid request")
            )
        )
        sys.exit(2)
