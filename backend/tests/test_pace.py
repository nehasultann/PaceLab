"""Tests for the race pace model on synthetic weekends where the true pace is known."""

import numpy as np
import pandas as pd
import pytest

from ghostcar import pace

rng = np.random.default_rng(7)
TRUE = {1: 0.0, 2: 0.3, 3: 0.6, 4: 0.9, 5: 1.2, 6: 1.5, 7: 1.8}
DEG = {"SOFT": 0.08, "MEDIUM": 0.05, "HARD": 0.03}
OFFSET = {"SOFT": -0.6, "MEDIUM": 0.0, "HARD": 0.4}
FUEL = 0.06


def practice_session(session: str, compounds: dict[int, str], noise=0.08):
    """Each driver: a 2-lap quali sim, then an 11-lap long run (out-lap, 9 push laps, in-lap)."""
    laps, stints = [], []
    for d, base in TRUE.items():
        comp = compounds[d]
        # quali sim stint (laps 1-3): out, fast, in
        for n, t in ((1, 120.0), (2, 88.0 + base), (3, 115.0)):
            laps.append(dict(session=session, driver_number=d, lap_number=n, lap_duration=t, is_pit_out_lap=n == 1))
        stints.append(dict(driver_number=d, lap_start=1, lap_end=3, compound="SOFT", tyre_age_at_start=0, stint_number=1))
        # long run (laps 4-14)
        for i, n in enumerate(range(4, 15)):
            if i == 0:
                t = 125.0  # out-lap
            elif i == 10:
                t = 110.0  # in-lap
            else:
                age = i
                t = 92.0 + base + OFFSET[comp] + DEG[comp] * age - FUEL * (i - 1) + rng.normal(0, noise)
            laps.append(dict(session=session, driver_number=d, lap_number=n, lap_duration=t, is_pit_out_lap=i == 0))
        stints.append(dict(driver_number=d, lap_start=4, lap_end=14, compound=comp, tyre_age_at_start=0, stint_number=2))
    return pd.DataFrame(laps), pd.DataFrame(stints)


def weekend_runs(plan=None):
    """Default plan: FP2 mixed mediums/hards, FP3 everyone on mediums (identifiable, like most real weekends)."""
    plan = plan or (("FP2", {d: ("MEDIUM" if d % 2 else "HARD") for d in TRUE}), ("FP3", {d: "MEDIUM" for d in TRUE}))
    frames = []
    for sess, comps in plan:
        laps, stints = practice_session(sess, comps)
        frames.append(pace.attach_tyres(laps, stints))
    return pace.long_runs(pd.concat(frames, ignore_index=True))


def test_long_runs_drop_quali_sims_out_and_in_laps():
    runs = weekend_runs()
    assert set(runs.run_id.str.endswith("-2")) == {True}  # only the long-run stints survive
    assert runs.lap_duration.max() < 100  # no out-laps or in-laps
    assert runs.groupby("run_id").size().min() >= pace.MIN_RUN_LAPS


def test_fit_recovers_true_order_despite_mixed_compounds():
    table, deg = pace.fit_pace(weekend_runs(), fuel_s_per_lap=FUEL)
    assert list(table.driver_number) == sorted(TRUE, key=TRUE.get)
    for d, true_gap in TRUE.items():
        assert table.set_index("driver_number").loc[d, "pace"] == pytest.approx(true_gap, abs=0.12)
    assert deg["MEDIUM"] == pytest.approx(DEG["MEDIUM"], abs=0.02)


def test_race_pace_ignores_lap_one_pits_and_safety_car():
    rows = []
    for d, base in TRUE.items():
        for n in range(1, 31):
            t = 90.0 + base + rng.normal(0, 0.05)
            if n == 1:
                t += 8  # standing start
            if n in (15, 16):
                t += 30  # safety car: whole field slow
            if d == 1 and n == 20:
                t += 20  # in-lap before a stop
            rows.append(dict(driver_number=d, lap_number=n, lap_duration=t, is_pit_out_lap=(d == 1 and n == 21)))
    rp = pace.race_pace(pd.DataFrame(rows))
    assert list(rp.driver_number) == sorted(TRUE, key=TRUE.get)
    assert rp.set_index("driver_number").loc[7, "pace"] == pytest.approx(1.8, abs=0.1)


def test_evaluate_metrics():
    actual = {d: float(i) for i, d in enumerate(TRUE)}
    perfect = pace.evaluate(dict(actual), actual)
    assert perfect["spearman"] == 1 and perfect["top3"] == 1 and perfect["mae_pos"] == 0
    reversed_ = pace.evaluate({d: -v for d, v in actual.items()}, actual)
    assert reversed_["spearman"] == -1
    assert pace.evaluate({1: 0.0}, actual) is None  # too few drivers in common


def test_confounded_weekend_stays_sensible():
    """Odd drivers only on mediums/softs, even drivers only on hards/mediums: tyre and session
    effects can't be separated from driver pace. The fit must not blow up."""
    plan = (
        ("FP2", {d: ("MEDIUM" if d % 2 else "HARD") for d in TRUE}),
        ("FP3", {d: ("SOFT" if d % 2 else "MEDIUM") for d in TRUE}),
    )
    table, _ = pace.fit_pace(weekend_runs(plan), fuel_s_per_lap=FUEL)
    assert table.pace.max() < 4  # true spread is 1.8 s; with almost no nuisance ridge this was 7.7 s
    odd = [d for d in table.driver_number if d % 2]
    even = [d for d in table.driver_number if not d % 2]
    assert odd == sorted(odd) and even == sorted(even)  # order within each group is still right


def test_blend_weights():
    long_run = {1: 0.0, 2: 0.5, 3: 1.0}
    quali = {1: 80.6, 2: 80.0, 3: 81.0}  # driver 2 on pole
    assert pace.blend(long_run, quali, 0.0) == long_run
    q_only = pace.blend(long_run, quali, 1.0)
    assert min(q_only, key=q_only.get) == 2
    # quali gaps: 1 -> 0.6, 2 -> 0.0, 3 -> 1.0; half/half: 0.30, 0.25, 1.00, then relative to the best
    half = pace.blend(long_run, quali, 0.5)
    assert half == {1: pytest.approx(0.05), 2: pytest.approx(0.0), 3: pytest.approx(0.75)}
    assert pace.blend({}, quali, 0.5)[2] == 0.0  # no long runs: qualifying alone
    assert pace.blend(long_run, {}, 0.5) == long_run  # no qualifying yet: long runs alone


def test_team_pooling_keeps_order_and_pulls_team_mates_together():
    teams = {1: "A", 2: "A", 3: "B", 4: "B", 5: "C", 6: "C", 7: "D"}
    runs = weekend_runs()
    pooled, _ = pace.fit_pace(runs, fuel_s_per_lap=FUEL, teams=teams, driver_ridge=1.0)
    solo, _ = pace.fit_pace(runs, fuel_s_per_lap=FUEL)
    assert list(pooled.driver_number) == list(solo.driver_number)  # 0.3 s apart: far above the noise
    p, s = pooled.set_index("driver_number").pace, solo.set_index("driver_number").pace
    assert 0 < p[2] - p[1] < s[2] - s[1]  # team-mates pulled together, but not past each other


def test_blend_extremes_use_one_source_only():
    """Regression: at weight 0 a driver without a long run must not be filled in from qualifying,
    or 'long runs only' silently borrows qualifying information."""
    long_run = {1: 0.0, 2: 0.4}
    quali = {1: 80.0, 2: 80.2, 3: 80.1}
    assert set(pace.blend(long_run, quali, 0.0)) == {1, 2}
    assert set(pace.blend(long_run, quali, 1.0)) == {1, 2, 3}
    assert set(pace.blend(long_run, quali, 0.5)) == {1, 2, 3}  # in between, gaps are filled
