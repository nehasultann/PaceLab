"""Does long-run pace predict who races faster or slower than they qualified?

For each driver: grid gap = quali rank - long-run rank (positive: long runs say faster than they
qualified), outcome = quali rank - actual race-pace rank (positive: raced faster than qualified).
Reports the correlation and how often a strong long-run signal pointed the right way.
"""

import json
import pickle
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ghostcar import pace, pace_weekend  # noqa: E402
from ghostcar.openf1 import ROOT  # noqa: E402

cfg = json.loads((ROOT / "results" / "backtest.json").read_text())["long_run_setting"]


def ranks(d):
    return {k: i + 1 for i, k in enumerate(sorted(d, key=d.get))}


def run(years, threshold=3, source="long_run", seed=0):
    """source: long_run (the model), practice (fastest practice lap) or shuffled (random ranks: the null)."""
    rng = np.random.default_rng(seed)
    signal, outcome = [], []
    for p in sorted((ROOT / "cache" / "weekends").glob("*.pkl")):
        w = pickle.loads(p.read_bytes())
        if not w.race or w.race_laps.empty or w.quali_laps.empty or w.practice_laps.empty or w.meeting["year"] not in years:
            continue
        if pace_weekend._wet_share(w.race_stints) > 0.2:
            continue
        teams = {int(d["driver_number"]): d.get("team_name") for d in w.drivers}
        runs = pace.long_runs(w.practice_laps, min_laps=cfg["min_laps"], tol=cfg["tolerance"])
        table, _ = pace.fit_pace(runs, cfg["fuel_s_per_lap"], teams=teams if cfg["driver_ridge"] is not None else None, driver_ridge=cfg["driver_ridge"] or 1.0)
        lr = dict(zip(table.driver_number.astype(int), table.pace))
        q = pace.best_laps(w.quali_laps)
        rp = pace.race_pace(w.race_laps)
        act = dict(zip(rp.driver_number.astype(int), rp.pace))
        common = set(lr) & set(q) & set(act)
        prac = pace.best_laps(w.practice_laps[w.practice_laps.session.str.startswith("Practice")])
        if source == "practice":
            common &= set(prac)
        rq, ra = (ranks({d: src[d] for d in common}) for src in (q, act))
        if source == "shuffled":
            order = rng.permutation(sorted(common))
            rl = {d: i + 1 for i, d in enumerate(order)}
        else:
            rl = ranks({d: (prac if source == "practice" else lr)[d] for d in common})
        for d in common:
            signal.append(rq[d] - rl[d])
            outcome.append(rq[d] - ra[d])
    s, o = np.array(signal), np.array(outcome)
    strong = np.abs(s) >= threshold
    agree = np.sign(s[strong]) == np.sign(o[strong])
    base = np.mean(np.sign(o[o != 0]) > 0)
    return {
        "drivers": int(len(s)),
        "corr": round(float(np.corrcoef(s, o)[0, 1]), 3),
        "strong_signals": int(strong.sum()),
        "strong_right_direction": round(float(agree.mean()), 3),
        "avg_positions_moved_when_signal_up": round(float(o[s >= threshold].mean()), 2),
        "avg_positions_moved_when_signal_down": round(float(o[s <= -threshold].mean()), 2),
        "share_gaining_overall": round(float(base), 3),
    }


if __name__ == "__main__":
    out = {"threshold": 3}
    for label, years in (("train 2023-2024", {2023, 2024}), ("test 2025-2026", {2025, 2026})):
        nulls = [run(years, source="shuffled", seed=k) for k in range(20)]
        out[label] = {
            "long_runs": run(years),
            "practice": run(years, source="practice"),
            "shuffled": {
                "corr": round(float(np.mean([n["corr"] for n in nulls])), 3),
                "strong_right_direction": round(float(np.mean([n["strong_right_direction"] for n in nulls])), 3),
            },
        }
        print(label, json.dumps(out[label]))
    (ROOT / "results" / "movers.json").write_text(json.dumps(out, indent=1))
