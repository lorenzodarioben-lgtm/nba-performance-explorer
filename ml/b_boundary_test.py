"""Offline ledger checks. This module does not publish."""

from collections import defaultdict

from b_data import reconcile
from b_publish import MODEL, eligible, grade
from core import REG


def test_boundary():
    at = "2026-12-25T20:00:00Z"
    tip = "2026-12-25T21:00:00Z"
    game = dict(id="0022600012", competition=REG, h=1, a=2, tip=tip)
    schedule = dict(
        st="scheduled", tip=tip, home=1, away=2, id=game["id"], at=at, date="2026-12-25"
    )
    assert eligible(game, schedule, at)
    assert not eligible(game, schedule, tip)
    assert not eligible(game, dict(schedule, firstPlay=at), at)
    assert not eligible(game, dict(schedule, st="postponed"), at)
    final = dict(game, hp=110, ap=98)
    assert not eligible(final, schedule, at)
    snap = dict(games=[final], schedule={game["id"]: schedule})
    row = dict(
        issued=at,
        cutoff=at,
        tip=tip,
        home=1,
        away=2,
        homeWin=0.7,
        elo=0.6,
        model=MODEL,
        experimentalHome=None,
    )
    history = defaultdict(
        list, {game["id"]: [row, dict(row, issued="2026-12-25T20:50:00Z")]}
    )
    grades, stats = grade(snap, history)
    assert stats["n"] == 1 and grades[game["id"]]["issued"] == at
    schedule["firstPlay"] = "2026-12-25T20:05:00Z"
    assert grade(snap, history)[1]["n"] == 0
    teams = {"1": "BOS", "2": "NYK"}
    assert not reconcile([], [schedule], teams, at)[0]
    del schedule["firstPlay"]
    assert (
        reconcile([], [schedule, dict(schedule, at=tip, st="canceled")], teams, at)[0]
        == reconcile([], [schedule], teams, at)[0]
    )
    print("boundary checks passed")


if __name__ == "__main__":
    test_boundary()
