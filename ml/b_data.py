"""Read-only capture of accepted slots and the Pass 4 journal."""

import gzip
import re
import subprocess
import tempfile
from collections import Counter
from typing import TypedDict

from core import (
    REG,
    ROOT,
    Path,
    W,
    batches,
    datetime,
    digest,
    generate,
    hashlib,
    json,
    now,
    opening,
    os,
    read,
    season,
)
from rotation import record

B = W / "5b"
B.mkdir(exist_ok=True)
SOURCE = Path(
    os.environ.get("NBA_5B_SOURCE", ROOT.parent / "test-results/preview-current")
)
OUT = B / ("rehearsal" if "NBA_5B_SOURCE" in os.environ else "live")
if os.getenv("NBA_5D") == "1":
    OUT = Path(os.environ["NBA_PREDICTIONS_DIR"])
OUT.mkdir(exist_ok=True)
META = read("manifest")
FIELDS = "min fgm fga fg3m fg3a ftm fta oreb dreb reb ast stl blk tov pf pts pm".split()
COMP = {"002": REG, "005": "play-in", "004": "playoffs"}


class Snapshot(TypedDict):
    version: str
    season: str
    cutoff: str
    games: list[dict]
    future: list[dict]
    teams: dict
    state: dict
    rotation: dict
    facts: dict
    reconciliation: dict
    schedule: dict
    snapshot: str


def load(p):
    return json.loads(p.read_bytes())


def key(obj):
    return hashlib.sha256(
        json.dumps(obj, sort_keys=True, allow_nan=False).encode()
    ).hexdigest()


def write(p, obj):
    tmp = p.with_suffix(".pending")
    tmp.write_text(
        json.dumps(obj, allow_nan=False, separators=(",", ":")), encoding="utf8"
    )
    tmp.replace(p)


def require(test, msg):
    if not test:
        raise ValueError(msg)


def marker():
    slot = load(SOURCE / "active.json")[0]
    require(re.fullmatch(r"season-[\w-]+", slot), "bad slot")
    c = SOURCE / "current"
    feeds = load(c / "state.json")["feeds"]
    stamps = {
        str(p.relative_to(c)): [p.stat().st_size, p.stat().st_mtime_ns]
        for p in c.rglob("*.jsonl")
        if p.name != "reports.jsonl"
    }
    return slot, key(
        [
            digest(SOURCE / slot / "index.json"),
            digest(SOURCE / slot / "extras-index.json")
            if (SOURCE / slot / "extras-index.json").exists()
            else None,
            digest(OUT / "play.json") if (OUT / "play.json").exists() else None,
            stamps,
            {
                k: v.get("changedAt")
                for k, v in feeds.items()
                if k not in ("portraits", "injuries")
            },
        ]
    )


def boxes(slot):
    folder = SOURCE / slot
    entry = load(folder / "index.json")["seasons"][-1]
    sn = entry["season"]
    require(sn == season(max(map(int, META["models"]))), "unsupported season")

    def verified(k):
        raw = (folder / f"{sn}.{k}.json.gz").read_bytes()
        require(
            hashlib.sha256(raw).hexdigest() == entry[k + "Sha256"],
            "bad accepted digest",
        )
        data = json.loads(gzip.decompress(raw))
        require(data["season"] == sn, "season conflict")
        return data

    summary = verified("summary")
    require(summary["status"] == "complete", "unverified results")
    rows = []
    for comp, scope in verified("games")["scopes"].items():
        if not scope:
            continue
        info = summary["scopes"][comp]
        invalid = set(info["incompleteBoxGames"])
        for d in (info.get("sourceTotalsCheck") or {}).get("disputes", []):
            if "min" in d["held"]:
                invalid.update(d.get("conflicts") or d["games"])
        lines = {
            (i, t): dict(zip(FIELDS, line, strict=True))
            for i, t, *line in scope["teamLines"]
        }
        minutes = {}
        for i, p, t, m, *_ in scope["playerLines"]:
            minutes.setdefault((i, t), {})[str(p)] = m
        for i, date_, h, a, hp, ap, n in scope["games"]:
            require(COMP[i[:3]] == comp and hp != ap and h != a, "invalid final")
            box = [lines[i, t] for t in (h, a)]
            require([b["pts"] for b in box] == [hp, ap], "box disagreement")
            rows.append(
                dict(
                    id=i,
                    date=date_,
                    h=h,
                    a=a,
                    hp=hp,
                    ap=ap,
                    neutral=bool(n),
                    competition=comp,
                    box=box,
                    minutes=None
                    if i in invalid
                    else [minutes.get((i, t)) for t in (h, a)],
                )
            )
    # Pass 4 stores play-ins separately. Only import a digest-attested slot supplement.
    extras = folder / "extras-index.json"
    sha = load(extras).get("postseasonSha256") if extras.exists() else None
    if sha:
        raw = (folder / "postseason.json.gz").read_bytes()
        require(hashlib.sha256(raw).hexdigest() == sha, "bad play-in digest")
        for g in json.loads(gzip.decompress(raw))["playIn"]:
            if g["season"] != sn:
                continue
            require(
                g["gameId"].startswith("005") and g["homeScore"] != g["awayScore"],
                "invalid play-in",
            )
            rows.append(
                dict(
                    id=g["gameId"],
                    date=g["date"],
                    h=g["homeId"],
                    a=g["awayId"],
                    hp=g["homeScore"],
                    ap=g["awayScore"],
                    competition="play-in",
                    box=None,
                    minutes=None,
                    neutral=False,
                )
            )
    wins, losses = Counter(), Counter()
    for g in rows:
        if g["competition"] == REG:
            w, l = (g["h"], g["a"]) if g["hp"] > g["ap"] else (g["a"], g["h"])
            wins[w] += 1
            losses[l] += 1
    require(
        {s["teamId"]: (s["wins"], s["losses"]) for s in summary["standings"]}
        == {t: (wins[t], losses[t]) for t in wins.keys() | losses.keys()},
        "standings mismatch",
    )
    return entry, rows, summary["builtAt"]


def opening_at(year):
    # Cache only the previous season's terminal state, never target outcomes.
    p = B / f"opening-{year}.json"
    if not p.exists():
        state = None
        for y in range(1983, year):
            state = opening(state)
            generate(state, read(season(y)), y)
            if y >= 2023:
                write(B / f"opening-{y + 1}.json", opening(state))
    return load(p)


def reconcile(rows, lines, teams, at):
    fixed = {g["id"]: g for g in rows}
    require(len(fixed) == len(rows), "duplicate final")
    schedule = {}
    aliases = {}
    for r in lines:
        if datetime.fromisoformat(r["at"]) > datetime.fromisoformat(at):
            continue
        i = r["id"].removeprefix("nba:").zfill(10)
        if i[:3] not in COMP:
            continue
        require(re.fullmatch(r"00[245]\d{7}", i), "invalid game id")
        if r.get("was"):
            aliases[r["was"].removeprefix("nba:").zfill(10)] = i
        old = schedule.get(i)
        if old and old["at"] == r["at"]:
            require(old == r, "conflicting schedule")
        if not old or datetime.fromisoformat(old["at"]) < datetime.fromisoformat(
            r["at"]
        ):
            schedule[i] = r
    pending = []
    partition = Counter()
    issues = []
    seen = set()
    appearances = {(g["date"], t) for g in rows for t in (g["h"], g["a"])}
    for i, r in schedule.items():
        if i in aliases or r["st"] in ("withdrawn", "canceled", "postponed"):
            partition["replaced" if i in aliases else r["st"]] += 1
            continue
        h, a = r["home"], r["away"]
        require(h != a and all(str(t) in teams for t in (h, a)), "unknown team")
        match = (r["date"], h, a)
        old = next((k for k, v in aliases.items() if v == i and k in fixed), i)
        if old in fixed:
            g = fixed[old]
            require(match == (g["date"], g["h"], g["a"]), "accepted pairing mismatch")
            continue
        if match in seen:
            continue
        seen.add(match)
        if any((r["date"], t) in appearances for t in (h, a)):
            issues.append(i + " conflicting team date")
            continue
        appearances.update((r["date"], t) for t in (h, a))
        if (
            r["st"] != "scheduled"
            or r.get("firstPlay")
            or not r["tip"]
            or datetime.fromisoformat(r["tip"]) <= datetime.fromisoformat(at)
        ):
            partition["inProgress" if r["st"] == "live" else "unresolved"] += 1
            issues.append(i + " started or unresolved, awaiting accepted result")
            continue
        neutral = i in ("0022600075", "0022600076")
        pending.append(
            dict(
                id=i,
                date=r["date"],
                tip=r["tip"],
                h=h,
                a=a,
                neutral=neutral,
                competition=COMP[i[:3]],
            )
        )
    counts = Counter(
        t for g in rows + pending if g["competition"] == REG for t in (g["h"], g["a"])
    )
    if len(counts) != 30 or set(counts.values()) != {82}:
        issues.append("incomplete 82-game schedule")
    pending.sort(key=lambda g: (g["date"], g["tip"], g["id"]))
    summary = dict(
        accepted=len(rows),
        through=max((g["date"] for g in rows), default=None),
        future=len(pending),
        exceptions=partition,
        cupFinalExcluded=len(
            {
                r["id"]
                for r in lines
                if r["id"].startswith("006")
                and datetime.fromisoformat(r["at"]) <= datetime.fromisoformat(at)
            }
        ),
        counting=sum(counts.values()) // 2,
        appearances={teams[str(t)]: n for t, n in counts.items()},
        horizon=max((g["date"] for g in pending), default=None),
        issues=issues,
        aliases=aliases,
        phase=next(
            (
                c
                for c in ("playoffs", "play-in")
                if any(g["competition"] == c for g in rows)
            ),
            REG,
        ),
        neutral=[g["id"] for g in pending if g["neutral"]],
        standings="accepted NBA W/L matched",
        venue="Paris and Manchester neutral. Other future sites assume designated home.",
    )
    return pending, schedule, summary


def capture() -> Snapshot:
    slot, stamp = marker()
    entry, rows, built = boxes(slot)
    sn = entry["season"]
    c = SOURCE / "current"
    with tempfile.TemporaryDirectory(dir=B) as tmp:
        for p in [c / "state.json", *c.rglob("*.jsonl")]:
            dest = Path(tmp) / p.relative_to(c)
            dest.parent.mkdir(exist_ok=True, parents=True)
            dest.write_bytes(p.read_bytes())
        at = now()
        require(marker() == (slot, stamp), "source changed")
        feeds = load(Path(tmp) / "state.json")["feeds"]
        lines = list(
            map(
                json.loads,
                (Path(tmp) / f"schedule-{sn}.jsonl").read_bytes().splitlines(),
            )
        )
        fixtures = json.loads(
            subprocess.check_output(
                ["node", "--import", "tsx", "ml/evidence.ts", tmp, at],
                timeout=45,
                cwd=ROOT.parent,
            )
        )
    for name, sha in META["hashes"].items():
        require(digest(W / name) == sha, "5A drift")
    teams = read("state")["teams"]
    if (OUT / "play.json").exists():
        observed = load(OUT / "play.json")
        for line in lines:
            played = observed.get(line["id"])
            if played and datetime.fromisoformat(played) <= datetime.fromisoformat(at):
                line["firstPlay"] = played
    future, schedule, report = reconcile(rows, lines, teams, at)
    if (
        any(g["competition"] == "playoffs" for g in rows)
        and sum(g["competition"] == "play-in" for g in rows) != 6
    ):
        report["issues"].append("Awaiting accepted play-in results")
    report.update(
        schedule=feeds["schedule"],
        source=entry,
        acceptedBuilt=built,
        marker=stamp,
        slot=slot,
    )
    state = opening_at(int(sn[:4]))
    generate(state, dict(games=rows, teams=teams), int(sn[:4]))
    rotation = dict(
        impact=read("rotation2026")["impact"], recent={}, membership={}, roles={}
    )
    for _, batch in batches(rows):
        for g in batch:
            record(rotation, g)
    if entry == META["inputs"]["index"]["seasons"][-1]:
        require(
            state == read("state")["team"] and rotation == read("rotation2026"),
            "5A state mismatch",
        )
    return Snapshot(
        snapshot=key([entry, stamp, at])[:20],
        version="nba.season.v1",
        season=sn,
        cutoff=at,
        games=rows,
        future=future,
        teams=teams,
        state=state,
        rotation=rotation,
        facts={f["gameId"][4:]: f for f in fixtures},
        reconciliation=report,
        schedule=schedule,
    )


if __name__ == "__main__":
    s = capture()
    write(B / "input.json", s)
    print(s["reconciliation"])
