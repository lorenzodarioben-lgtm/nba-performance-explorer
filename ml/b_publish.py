"""Single writer. Only the atomic pointer makes a revision and its ledger visible."""

import json
import os
from d_local import claim
import subprocess
import sys
import time
from datetime import timedelta

import jsonschema
from b_checks import metric
from b_data import (
    META,
    OUT,
    SOURCE,
    B,
    Counter,
    capture,
    key,
    load,
    marker,
    require,
    write,
)
from b_score import forecast
from b_sim import ROUNDS, RULES, SEED, defaultdict, simulate
from core import NAMES, REG, ROOT, W, datetime, digest, now
from scenario import assess

LIVE = OUT.name == "live"
PTR = OUT / "latest.json"
ERROR = OUT / "failure.json"
MODEL = META["models"]["2026"]["version"]
PASS_D = os.getenv("NBA_5D") == "1" and os.getenv("NBA_D_MODE") != "rollback"
if PASS_D:
    import d_runtime as runtime
    MODEL = runtime.MODEL
dt = datetime.fromisoformat


def issues(previous):
    result = defaultdict(list)
    for path in sorted((W / "issued").glob("*.json")):
        x = load(path)
        if x["mode"] == "issued":
            result[x["gameId"][4:]].append(
                dict(
                    issued=x["generated"],
                    tip=x["tip"],
                    model=x["model"],
                    homeWin=x["homeWin"],
                    elo=x["elo"],
                    cutoff=x["evidenceCutoff"],
                    experimentalHome=x["availability"]["experimentalHome"],
                    home=int(x["home"][4:]),
                    away=int(x["away"][4:]),
                    version=x["dataVersion"],
                )
            )
    for rev in previous:
        require(
            digest(OUT / rev / "issues.json")
            == load(OUT / rev / "hashes.json")["issues.json"],
            "ledger drift",
        )
        for i, item in load(OUT / rev / "issues.json").items():
            result[i].append(item)
    for history in result.values():
        history.sort(key=lambda x: dt(x["issued"]))
    return result


def observe_play(ptr):
    """Near tip, add only first observations of play. Never use current scores."""
    if (
        not LIVE
        or not ptr.get("nextTip")
        or dt(ptr["nextTip"]) - dt(now()) > timedelta(hours=1)
    ):
        return
    path = OUT / "play.json"
    seen = load(path) if path.exists() else {}
    games = json.loads(
        subprocess.check_output(
            ["node", "--import", "tsx", "ml/tip.ts"],
            cwd=ROOT.parent,
            timeout=12,
        )
    )
    observed = now()
    for g in games:
        if g["gameStatus"] >= 2:
            seen.setdefault(g["gameId"], observed)
    if seen:
        write(path, seen)


def eligible(g, r, at):
    return (
        g.get("competition") == REG
        and r.get("st") == "scheduled"
        and r.get("tip") == g.get("tip")
        and not g.get("started")
        and "hp" not in g
        and dt(at) < dt(r["tip"])
        and (not r.get("firstPlay") or dt(at) < dt(r["firstPlay"]))
    )


def grade(s, ledger):
    graded = {}
    missing = Counter()
    for g in s["games"]:
        if g["competition"] != REG:
            continue
        i = g["id"]
        r = s["schedule"].get(i, {})
        if i in s.get("reconciliation", {}).get("aliases", {}):
            i = s["reconciliation"]["aliases"][i]
            r = s["schedule"].get(i, {})
        if r.get("st") in ("canceled", "withdrawn", "postponed"):
            missing["inactiveSchedule"] += 1
            continue
        if not ledger[i]:
            missing["noIssue"] += 1
            continue
        candidates = [
            x
            for x in ledger[i]
            if r.get("tip") == x["tip"]
            and x["home"] == g["h"]
            and x["away"] == g["a"]
            and x["model"] == MODEL
            and dt(x["cutoff"])
            <= dt(x["issued"])
            <= min(dt(x["tip"]), dt(r.get("firstPlay") or x["tip"]))
            - timedelta(minutes=15)
        ]
        if not candidates:
            missing["revisionOrLead"] += 1
            continue
        item = max(candidates, key=lambda x: x["issued"])
        graded[i] = dict(**item, y=int(g["hp"] > g["ap"]), score=[g["hp"], g["ap"]])
    rows = list(graded.values())
    rich = [x for x in rows if x["experimentalHome"] is not None]
    return graded, dict(
        n=len(rows),
        missing=missing,
        team=metric(rows, "homeWin"),
        elo=metric(rows, "elo"),
        matchedTeam=metric(rich, "homeWin"),
        experimental=metric(rich, "experimentalHome"),
    )


def independent_fixture(s, g, at):
    """A started game can hold season paths without censoring later tips on that slate."""
    problems = s["reconciliation"]["issues"]
    if not problems:
        return True
    if not PASS_D or g["date"] != dt(at).astimezone(runtime.EAST).date().isoformat():
        return False
    pending = []
    for reason in problems:
        if reason == "incomplete 82-game schedule":
            continue
        if not reason.endswith(" started or unresolved, awaiting accepted result"):
            return False
        row = s["schedule"].get(reason.split()[0])
        if (not row or row["date"] != g["date"] or not row.get("tip")
                or (dt(row["tip"]) > dt(at) and not row.get("firstPlay"))
                or {row["home"], row["away"]} & {g["h"], g["a"]}):
            return False
        pending.append(row)
    return bool(pending) and s["reconciliation"]["counting"] + len(pending) == 1230


def prior_version(history, g, extra, evidence, rich, version):
    """Reuse a genuine issue across platforms only for numerical noise in probabilities."""
    if not extra:
        return version
    for item in reversed(history):
        if item["version"] == version:
            return version
        if (item["model"] != MODEL or item["tip"] != g["tip"]
                or (item["home"], item["away"]) != (g["h"], g["a"])):
            continue
        old = item.get("challengers", {}).get("probabilities", {})
        current = extra["probabilities"]
        if old.keys() != current.keys() or not all(
            abs(old[k] - current[k]) <= 1e-12 for k in current
        ):
            continue
        prev = item["experimentalHome"]
        if (prev is None) != (rich is None) or (rich is not None and abs(prev - rich) > 1e-12):
            continue
        # Reconstruct the original digest with today's exact inputs, evidence,
        # report flags and features. Never round stored or displayed forecasts.
        candidate = key([g["x"], g["tip"], dict(extra, probabilities=old), MODEL, evidence, prev])
        if candidate == item["version"]:
            return candidate
    return version


def slate(s, rows, ledger, at, issue):
    output = []
    batch = {}
    if PASS_D:
        box_state = dict(s["rotation"], impact=load(runtime.D / "impact2026.json")["box"])
    for g in rows:
        i = g["id"]
        f = s["facts"].get(i)
        if not f:
            continue
        p = g["decade"]
        rich = None
        box = None
        if not f.get("unmatched"):
            try:
                rich = assess(s["rotation"], g, f, dt(s["cutoff"]), p)[0]
                if PASS_D:
                    box = assess(box_state, g, f, dt(s["cutoff"]), p)[0]
            except ValueError:
                pass
        history = ledger[i]
        evidence = [
            {
                k: x[k]
                for k in ("playerId", "status", "publishedAt", "observedAt", "revision")
            }
            for t in f["teams"]
            for x in t["availability"]
        ]
        extra = runtime.shadow(g, rich, f, box) if PASS_D and g["competition"] == REG else None
        version = key(
            [
                g["x"],
                g["tip"],
                extra if PASS_D else s["reconciliation"]["source"]["gamesSha256"],
                MODEL,
                evidence,
                rich,
            ]
        )
        version = prior_version(history, g, extra, evidence, rich, version)
        if (
            issue
            and eligible(g, s["schedule"][i], at)
            and independent_fixture(s, g, at)
            and not any(item["version"] == version for item in history)
        ):
            batch[i] = dict(
                issued=at,
                tip=g["tip"],
                model=MODEL,
                cutoff=s["cutoff"],
                homeWin=p,
                elo=g["elo"],
                experimentalHome=rich,
                version=version,
                home=g["h"],
                away=g["a"],
                inputs=g["x"],
                evidence=evidence,
                scheduledObserved=f["schedule"]["observedAt"],
                scores=g["scores"],
                **({"challengers": extra} if extra else {}),
            )
            history.append(batch[i])
        output.append(
            dict(
                id=i,
                gameId="nba:" + i,
                home=s["teams"][str(g["h"])],
                away=s["teams"][str(g["a"])],
                homeId="nba:" + str(g["h"]),
                awayId="nba:" + str(g["a"]),
                date=g["date"],
                tip=g["tip"],
                homeWin=p,
                awayWin=1 - p,
                elo=g["elo"],
                drivers=dict(zip(NAMES, g["x"])),
                scores=g["scores"],
                neutral=True if g["neutral"] else None,
                scheduledObserved=f["schedule"]["observedAt"],
                experimentalHome=rich,
                issued=next((x["issued"] for x in reversed(history) if x["version"] == version), None),
                history=[
                    {
                        k: x[k]
                        for k in ["issued", "tip", "homeWin", "elo", "model", "cutoff"]
                    }
                    for x in history
                ],
                link="/api/predictions/games/" + i + "?snapshot=" + s["snapshot"],
            )
        )
    return output, batch


def validate(bundle):
    jsonschema.Draft202012Validator(load(ROOT / "bundle.schema.json")).validate(bundle)
    for g in bundle["games"]:
        require(abs(g["homeWin"] + g["awayWin"] - 1) < 1e-12, "probability mismatch")
    if bundle["paths"]:
        teams = bundle["teams"]
        require(len(teams) == 30, "team count")
        for name, total in zip(
            ["wins", "losses", "direct", "playIn"] + ROUNDS,
            [1230, 1230, 12, 8, 16, 8, 4, 2, 1],
        ):
            require(
                abs(sum(t[name] for t in teams.values()) - total) < 1e-7,
                "aggregate " + name,
            )
        for t in teams.values():
            require(
                abs(sum(t["seeds"]) - t["playoffs"]) < 1e-8
                and abs(sum(t["ranks"]) - 1) < 1e-8,
                "seed sum",
            )


def run(n):
    start = time.perf_counter()
    ptr = load(PTR) if PTR.exists() else {}
    observe_play(ptr)
    previous = ptr.get("history", [])
    slot, stamp = marker()
    code = [
        digest(ROOT / p)
        for p in [
            "b_score.py",
            "b_data.py",
            "b_sim.py",
            "b_publish.py",
            "evidence.ts",
            "tip.ts",
            "bundle.schema.json",
        ]
    ]
    markerKey = key(
        [
            slot,
            stamp,
            n,
            MODEL,
            digest(B / "score-2026.json"),
            code,
            [digest(ROOT / p) for p in ("d_config.json","d_models.py","d_runtime.py")] if PASS_D else None,
            [p.name for p in sorted((W / "issued").glob("*.json"))],
        ]
    )
    checked = load(SOURCE / "current/state.json")["feeds"]["schedule"]["checkedAt"]
    if (
        ptr.get("marker") == markerKey
        and (ptr.get("checked") == checked or ptr.get("simulationKey"))
        and (not ptr.get("nextTip") or dt(ptr["nextTip"]) > dt(now()))
    ):
        if ptr.get("checked") != checked:
            write(PTR, dict(ptr, checked=checked))
        write(ERROR, None)
        return "unchanged " + ptr["snapshot"]
    s = capture()
    report = s["reconciliation"]
    require((slot, stamp) == (report["slot"], report["marker"]), "superseded capture")
    if previous:
        before = load(OUT / previous[-1] / "input.json")
        require(
            {g["id"] for g in before["games"]} <= {g["id"] for g in s["games"]},
            "accepted final lost",
        )
        require(
            dt(report["acceptedBuilt"])
            >= dt(before["reconciliation"]["acceptedBuilt"]),
            "stale results",
        )
    rev = key([markerKey, s["cutoff"]])[:20]
    s["snapshot"] = rev
    if PASS_D:
        runtime.activate(s)
    ledger = issues(previous)
    grades, live = grade(s, ledger)
    if PASS_D:
        paired, shadow_metrics = runtime.grade_all(s, ledger)
    prepared = forecast(s)
    fresh = 0 <= (dt(now()) - dt(report["schedule"]["checkedAt"])).total_seconds() < 7200
    if not fresh:
        report["issues"].append("stale schedule")
    simulationKey = key(
        [
            s["games"],
            s["future"],
            n,
            digest(ROOT / "b_sim.py"),
            digest(ROOT / "b_score.py"),
            digest(B / "score-2026.json"),
            MODEL,
            s.get("policy"),
            SEED,
        ]
    )
    if report["issues"]:
        sim = dict(paths=0, teams={}, bracket=None, series=[], rules=RULES)
    elif previous and ptr.get("simulationKey") == simulationKey:
        base = OUT / previous[-1]
        require(
            digest(base / "bundle.json") == ptr["hashes"][previous[-1]],
            "previous bundle drift",
        )
        prior = load(base / "bundle.json")
        sim = {
            k: prior[k]
            for k in (
                "paths",
                "teams",
                "bracket",
                "series",
                "rules",
                "seed",
                "worstSEpp",
            )
        }
        sim["selectedGames"] = load(base / "path.json")
    else:
        sim = simulate(s, prepared, n)
    trace = sim.pop("selectedGames", [])
    at = now()
    games, batch = slate(s, prepared[0], ledger, at, LIVE and fresh
                         and (dt(at)-dt(report["schedule"]["checkedAt"])).total_seconds()<7200)
    elapsed = time.perf_counter() - start
    bundle = dict(
        version="nba.predictions.v1",
        snapshot=rev,
        season=s["season"],
        through=report["through"],
        generated=at,
        cutoff=s["cutoff"],
        model=MODEL,
        reconciliation=report,
        seconds=elapsed,
        mode="prospective" if LIVE else "isolated replay",
        games=games,
        performance=dict(**load(B / "checks.json"), live=live),
        assumptions=[
            "Team only. No injury adjustment.",
            *(["5D regular-season blend. 5A postseason. Experimental stint ratings."] if PASS_D else []),
            "Fixed strength, scheduled rest, equal playoff rest.",
            "Scores and season paths exploratory. Intervals include overtime.",
        ],
        **sim,
    )
    if PASS_D:
        bundle["shadow"] = dict(grades=shadow_metrics, policy={k:v for k,v in runtime.CONFIG.items() if k!="artifacts"})
        pooled = load(runtime.D / "comparison.json")[REG]["pooled"]
        injuries = load(runtime.D / "availability.json")
        bundle["performance"]["passD"] = dict(
            baseline=pooled["decade"], stack=pooled["stack"],
            recovered=injuries["original"]["strict"]["matched"]["stack"]["n"],
            morning=injuries["morning"]["strict"]["matched"]["rapm"],
            evening=injuries["evening"]["strict"]["matched"]["rapm"],
        )
        for y, values in bundle["performance"]["scores"].items():
            values["ridge"] = load(runtime.D / "scorecheck.json")[y]["stack"]
    stage = OUT / ("stage-" + rev)
    stage.mkdir()
    files = {
        "input": s,
        "bundle": bundle,
        "issues": batch,
        "grades": grades,
        "path": trace,
    }
    if PASS_D:
        files["paired-grades"] = paired
    for name, data in files.items():
        write(stage / (name + ".json"), data)
    hashes = {p.name: digest(p) for p in stage.glob("*.json")}
    validate(load(stage / "bundle.json"))
    require(all(digest(stage / k) == v for k, v in hashes.items()), "staged corruption")
    write(stage / "hashes.json", hashes)
    require((slot, stamp) == marker(), "superseded job")
    require(all(dt(g["tip"]) > dt(now()) for g in games), "tip during production")
    stage.rename(OUT / rev)
    write(
        PTR,
        dict(
            snapshot=rev,
            marker=markerKey,
            checked=report["schedule"]["checkedAt"],
            simulationKey=simulationKey if sim["paths"] else None,
            history=previous + [rev],
            hashes={**ptr.get("hashes", {}), rev: hashes["bundle.json"]},
            coherent=rev if sim["paths"] else ptr.get("coherent"),
            nextTip=min((g["tip"] for g in games), default=None),
        ),
    )
    write(ERROR, None)
    return dict(
        snapshot=rev,
        seconds=elapsed,
        issues=len(batch),
        paths=sim["paths"],
        warnings=report["issues"],
    )


def refresh():
    with (OUT / "producer.lock").open("a+b") as lock:
        lock.seek(0)
        claim(lock)
        try:
            print(run(10000 if LIVE else 64), flush=True)
        except Exception as e:
            write(
                ERROR,
                dict(
                    at=now(),
                    reason=str(e)[:100]
                    if type(e) == ValueError and len(str(e)) < 80 and "/" not in str(e) and "\\" not in str(e)
                    else "candidate failed verification",
                ),
            )
            raise


if __name__ == "__main__":
    import os
    if os.getenv("NBA_5D"):
        from d_local import lock
        guard = lock("compute", 65)
        guard.__enter__()
    if "--watch" not in sys.argv:
        refresh()
    else:
        while True:
            try:
                refresh()
            except Exception as e:
                print(type(e).__name__, flush=True)
            time.sleep(60)
