"""Tests for the season outlook on synthetic races."""

import numpy as np
import pandas as pd
import pytest

from ghostcar import season


def race(team_pace: dict[str, float], base=90.0, laps=20):
    """Two drivers per team, each lapping at base + team pace (+ tiny noise)."""
    rng = np.random.default_rng(1)
    rows, drivers = [], []
    num = 1
    for team, p in team_pace.items():
        for _ in range(2):
            drivers.append({"driver_number": num, "team_name": team})
            for n in range(1, laps + 1):
                rows.append({"driver_number": num, "lap_number": n, "lap_duration": base + p + rng.normal(0, 0.01), "is_pit_out_lap": False})
            num += 1
    return pd.DataFrame(rows), drivers


def test_team_gaps_in_percent_and_aliases_merge():
    laps, drivers = race({"Red Bull Racing": 0.0, "AlphaTauri": 0.9, "Williams": 1.8})
    gaps = season.team_gaps(laps, drivers)
    assert set(gaps) == {"Red Bull Racing", "Racing Bulls", "Williams"}  # AlphaTauri -> Racing Bulls
    assert gaps["Red Bull Racing"] == pytest.approx(0, abs=0.02)
    assert gaps["Racing Bulls"] == pytest.approx(1.0, abs=0.05)  # 0.9 s of a ~90 s lap
    assert season.team_name("Alfa Romeo") == season.team_name("Audi") == "Sauber / Audi"


def test_form_and_spearman():
    races = [{"A": 0.0, "B": 0.5, "C": 1.0, "D": 1.5, "E": 2.0}, {"A": 0.2, "B": 0.4, "C": 1.2, "D": 1.4, "E": 2.2}]
    f = season.form(races)
    assert f["A"]["gap_pct"] == pytest.approx(0.1) and f["A"]["races"] == 2
    pred = {t: v["gap_pct"] for t, v in f.items()}
    s = season.spearman(pred, {"A": 0, "B": 1, "C": 2, "D": 3, "E": 4})
    assert s["spearman"] == pytest.approx(1.0) and s["top_team_right"]
    assert season.spearman({"A": 0}, {"A": 0}) is None  # too few teams
