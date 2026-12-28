"""Replay a path prefix or answer a synthetic matchup without issuing anything."""

import argparse
import json
from datetime import date

from b_data import OUT, REG, digest, load, require
from b_score import forecast
from b_sim import simulate

cli = argparse.ArgumentParser()
cli.add_argument("--snapshot")
cli.add_argument("--path", type=int, default=0)
cli.add_argument("--match", nargs=3, metavar=("HOME", "AWAY", "DATE"))
cli.add_argument("--neutral", action="store_true")
args = cli.parse_args()
ptr = load(OUT / "latest.json")
rev = args.snapshot or ptr["snapshot"]
require(rev in ptr["history"], "unknown revision")
folder = OUT / rev
require(
    digest(folder / "input.json") == load(folder / "hashes.json")["input.json"],
    "input drift",
)
s = load(folder / "input.json")
if args.match:
    h, a, day = args.match
    teams = {t: int(i) for i, t in s["teams"].items()}
    require(
        h != a
        and h in teams
        and a in teams
        and date.fromisoformat(day).isoformat() > s["reconciliation"]["through"],
        "invalid matchup",
    )
    # Replace that date's slate. Only earlier scheduled appearances affect rest.
    s["future"] = [g for g in s["future"] if g["date"] < day]
    s["future"].append(
        dict(
            id="hypothetical",
            h=teams[h],
            a=teams[a],
            date=day,
            neutral=args.neutral,
            competition=REG,
        )
    )
    print(json.dumps(forecast(s)[0][-1], indent=2))
else:
    result = simulate(s, forecast(s), max(2, args.path + 1), selected=args.path)
    print(
        json.dumps(
            dict(snapshot=rev, bracket=result["bracket"], games=result["selectedGames"])
        )
    )
