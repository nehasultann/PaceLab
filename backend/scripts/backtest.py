"""Backtest the race pace predictor on every saved weekend (see fetch_weekends.py).

Settings are chosen on the training seasons only (2023-2024), then reported on the test
seasons (2025-2026, with 2026 separately, the first season of the new regulations).
Wet races are excluded from the headline numbers: dry practice can't predict them.
Writes results/backtest.json, which the app's Backtest view reads.

    .venv/bin/python scripts/backtest.py
"""

import itertools
import json
import pickle
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ghostcar import pace, pace_weekend  # noqa: E402
from ghostcar.openf1 import ROOT  # noqa: E402

TRAIN = {2023, 2024}
TEST = {2025, 2026}
FUELS = [0.0, 0.05, 0.09]
TOLS = [0.02, 0.03]
MIN_LAPS = [5, 8]
QW = [0.0, 0.25, 0.5, 0.75, 0.9, 1.0]
POOL = [None, 0.5, 2.0]  # team pooling: off, or the driver-deviation shrinkage
METRICS = ("spearman", "top3", "mae_pos")


def avg(rows: list[dict], metric: str):
    vals = [r[metric] for r in rows if r]
    return round(float(np.mean(vals)), 3) if vals else None


def main() -> None:
    weekends = [pickle.loads(p.read_bytes()) for p in sorted((ROOT / "cache" / "weekends").glob("*.pkl"))]
    weekends = [w for w in weekends if w.race and not w.race_laps.empty and not w.practice_laps.empty]
    print(f"{len(weekends)} weekends with practice and race data", flush=True)

    per_weekend = []  # one entry per weekend: fixed facts plus metrics for every setting
    for w in weekends:
        rp = pace.race_pace(w.race_laps)
        actual = dict(zip(rp.driver_number.astype(int), rp.pace))
        practice = pace.best_laps(w.practice_laps[w.practice_laps.session.str.startswith("Practice")])
        quali = pace.best_laps(w.quali_laps) if not w.quali_laps.empty else {}
        teams = {int(d["driver_number"]): d.get("team_name") for d in w.drivers}
        entry = {
            "meeting_key": w.meeting["meeting_key"],
            "name": w.meeting["meeting_name"],
            "year": w.meeting["year"],
            "wet": pace_weekend._wet_share(w.race_stints) > 0.2,
            "sessions": [s["session_name"] for s in w.practice],
            "quali": pace.evaluate(quali, actual),
            "practice": pace.evaluate(practice, actual),
            "settings": {},
        }
        for tol, min_laps in itertools.product(TOLS, MIN_LAPS):
            runs = pace.long_runs(w.practice_laps, min_laps=min_laps, tol=tol)
            for fuel, pool in itertools.product(FUELS, POOL):
                table, _ = pace.fit_pace(runs, fuel, teams=teams if pool is not None else None, driver_ridge=pool or 1.0)
                long_run = dict(zip(table.driver_number.astype(int), table.pace))
                for qw in QW:
                    entry["settings"][(fuel, tol, min_laps, pool, qw)] = pace.evaluate(pace.blend(long_run, quali, qw), actual)
        per_weekend.append(entry)
        print(f"  {entry['year']} {entry['name']}", flush=True)

    def dry(years):
        return [e for e in per_weekend if not e["wet"] and e["year"] in years]

    settings = list(per_weekend[0]["settings"])
    train = dry(TRAIN)
    score = {s: avg([e["settings"][s] for e in train], "spearman") or -9 for s in settings}
    chosen = max(settings, key=score.get)
    best_long_run = max((s for s in settings if s[4] == 0.0), key=score.get)

    years = sorted({e["year"] for e in per_weekend})
    groups = {"train 2023-2024": TRAIN, "test 2025-2026": TEST} | {str(y): {y} for y in years}
    summary = {}
    for label, ys in groups.items():
        rows = dry(ys)
        summary[label] = {
            "races": len(rows),
            "model": {m: avg([e["settings"][chosen] for e in rows], m) for m in METRICS},
            "long_run_only": {m: avg([e["settings"][best_long_run] for e in rows], m) for m in METRICS},
            "quali": {m: avg([e["quali"] for e in rows], m) for m in METRICS},
            "practice": {m: avg([e["practice"] for e in rows], m) for m in METRICS},
        }
    wet = [e for e in per_weekend if e["wet"]]

    # how the qualifying weight trades off, on train and test, with the other settings as chosen
    weight_curve = [
        {
            "quali_weight": qw,
            "train": avg([e["settings"][(*chosen[:4], qw)] for e in train], "spearman"),
            "test": avg([e["settings"][(*chosen[:4], qw)] for e in dry(TEST)], "spearman"),
        }
        for qw in QW
    ]

    pooling = [
        {"driver_ridge": pool, "train_long_run": avg([e["settings"][(*best_long_run[:3], pool, 0.0)] for e in train], "spearman"),
         "test_long_run": avg([e["settings"][(*best_long_run[:3], pool, 0.0)] for e in dry(TEST)], "spearman")}
        for pool in POOL
    ]

    out = {
        "pooling": pooling,
        "chosen": {"fuel_s_per_lap": chosen[0], "tolerance": chosen[1], "min_laps": chosen[2], "driver_ridge": chosen[3], "quali_weight": chosen[4]},
        "long_run_setting": {"fuel_s_per_lap": best_long_run[0], "tolerance": best_long_run[1], "min_laps": best_long_run[2], "driver_ridge": best_long_run[3]},
        "summary": summary,
        "weight_curve": weight_curve,
        "wet_races": {
            "races": len(wet),
            "model": {m: avg([e["settings"][chosen] for e in wet], m) for m in METRICS},
            "quali": {m: avg([e["quali"] for e in wet], m) for m in METRICS},
        },
        "weekends": [
            {k: e[k] for k in ("meeting_key", "name", "year", "wet", "sessions")}
            | {"metrics": {"model": e["settings"][chosen], "long_run": e["settings"][best_long_run], "quali": e["quali"], "practice": e["practice"]}}
            for e in per_weekend
        ],
    }
    (ROOT / "results" / "backtest.json").write_text(json.dumps(out, indent=1))
    print(json.dumps({k: out[k] for k in ("chosen", "long_run_setting", "pooling", "weight_curve")}, indent=1))
    for label, r in summary.items():
        print(f"{label:16} races {r['races']:2} | ρ prediction {r['model']['spearman']} long-run {r['long_run_only']['spearman']} quali {r['quali']['spearman']} practice {r['practice']['spearman']}")
    print("wet:", out["wet_races"])


if __name__ == "__main__":
    main()
