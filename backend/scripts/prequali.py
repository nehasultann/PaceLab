"""Before qualifying: does blending long-run pace with the practice timesheet beat either alone?

Weight 0 = long runs only, 1 = fastest practice lap only. Chosen on 2023-2024, reported on 2025-2026.
Writes results/prequali.json.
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
WEIGHTS = [0.0, 0.25, 0.5, 0.75, 1.0]
rows = []
for p in sorted((ROOT / "cache" / "weekends").glob("*.pkl")):
    w = pickle.loads(p.read_bytes())
    if not w.race or w.race_laps.empty or w.practice_laps.empty or pace_weekend._wet_share(w.race_stints) > 0.2:
        continue
    teams = {int(d["driver_number"]): d.get("team_name") for d in w.drivers}
    runs = pace.long_runs(w.practice_laps, min_laps=cfg["min_laps"], tol=cfg["tolerance"])
    table, _ = pace.fit_pace(runs, cfg["fuel_s_per_lap"], teams=teams if cfg["driver_ridge"] is not None else None, driver_ridge=cfg["driver_ridge"] or 1.0)
    lr = dict(zip(table.driver_number.astype(int), table.pace))
    prac = pace.best_laps(w.practice_laps[w.practice_laps.session.str.startswith("Practice")])
    rp = pace.race_pace(w.race_laps)
    act = dict(zip(rp.driver_number.astype(int), rp.pace))
    rows.append({"year": w.meeting["year"], "by_weight": {wt: pace.evaluate(pace.blend(lr, prac, wt), act) for wt in WEIGHTS}})


def score(years, wt):
    vals = [r["by_weight"][wt]["spearman"] for r in rows if r["year"] in years and r["by_weight"][wt]]
    return round(float(np.mean(vals)), 3)


train, test = {2023, 2024}, {2025, 2026}
curve = [{"practice_weight": wt, "train": score(train, wt), "test": score(test, wt)} for wt in WEIGHTS]
best = max(curve, key=lambda c: c["train"])
out = {"chosen_practice_weight": best["practice_weight"], "curve": curve}
(ROOT / "results" / "prequali.json").write_text(json.dumps(out, indent=1))
print(json.dumps(out, indent=1))
