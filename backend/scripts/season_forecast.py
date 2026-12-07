"""2027 outlook: expected team order from 2026 race pace, with the method validated on past seasons.

Validation: predict each season's first K races from the previous season (late-season form or the
full-season average). The method is chosen on the transitions with stable regulations
(2023->2024, 2024->2025), because 2026->2027 is also stable; 2025->2026 (new rules) is reported
separately as the stress test. Writes results/season_forecast.json.

    .venv/bin/python scripts/season_forecast.py
"""

import json
import pickle
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ghostcar import pace_weekend, season  # noqa: E402
from ghostcar.openf1 import ROOT  # noqa: E402

K = 6  # races at the end of one season / start of the next
STABLE = [(2023, 2024), (2024, 2025)]
REG_CHANGE = [(2025, 2026)]

by_year: dict[int, list[tuple[pd.Timestamp, dict]]] = {}
colors: dict[str, tuple[pd.Timestamp, str]] = {}  # latest team colour seen
for p in sorted((ROOT / "cache" / "weekends").glob("*.pkl")):
    w = pickle.loads(p.read_bytes())
    if not w.race or w.race_laps.empty or pace_weekend._wet_share(w.race_stints) > 0.2:
        continue
    when = pd.Timestamp(w.race["date_start"])
    for d in w.drivers:
        t = season.team_name(d.get("team_name"))
        if t and d.get("team_colour") and (t not in colors or colors[t][0] < when):
            colors[t] = (when, "#" + d["team_colour"])
    gaps = season.team_gaps(w.race_laps, w.drivers)
    if gaps:
        by_year.setdefault(w.meeting["year"], []).append((pd.Timestamp(w.race["date_start"]), gaps))
races = {y: [g for _, g in sorted(v, key=lambda x: x[0])] for y, v in by_year.items()}

methods = {
    "late": lambda rs: season.form(rs[-K:]),
    "full": lambda rs: season.form(rs),
}


def evaluate(a: int, b: int) -> dict:
    target = {t: v["gap_pct"] for t, v in season.form(races[b][:K]).items()}
    return {m: season.spearman({t: v["gap_pct"] for t, v in f(races[a]).items()}, target) for m, f in methods.items()}


validation = [{"from": a, "to": b, "regulation_change": (a, b) in REG_CHANGE, **evaluate(a, b)} for a, b in STABLE + REG_CHANGE if a in races and b in races]
score = {m: float(np.mean([v[m]["spearman"] for v in validation if not v["regulation_change"] and v[m]])) for m in methods}
chosen = max(score, key=score.get)

latest = max(races)
late, full = methods["late"](races[latest]), methods["full"](races[latest])
outlook = sorted(
    (
        {
            "team": t,
            "color": colors.get(t, (None, "#888888"))[1],
            "gap_pct": late[t]["gap_pct"] if chosen == "late" else full[t]["gap_pct"],
            "se": (late if chosen == "late" else full)[t]["se"],
            "late_gap_pct": late.get(t, {}).get("gap_pct"),
            "full_gap_pct": full[t]["gap_pct"],
            # negative: the team ended the season closer to the front than its season average
            "trend_pct": round(late[t]["gap_pct"] - full[t]["gap_pct"], 3) if t in late else None,
            "races": full[t]["races"],
        }
        for t in full
    ),
    key=lambda r: r["gap_pct"],
)
out = {
    "season": latest + 1,
    "based_on": latest,
    "window": K,
    "method": chosen,
    "method_scores_stable": {m: round(v, 3) for m, v in score.items()},
    "validation": validation,
    "outlook": outlook,
    # teams whose uncertainty overlaps the leader's: too close to call
    "too_close": [r["team"] for r in outlook if r["gap_pct"] - 2 * (r["se"] or 0) <= outlook[0]["gap_pct"] + 2 * (outlook[0]["se"] or 0)],
}
(ROOT / "results" / "season_forecast.json").write_text(json.dumps(out, indent=1))
print(json.dumps({k: out[k] for k in ("season", "method", "method_scores_stable", "validation")}, indent=1))
for i, r in enumerate(outlook, 1):
    print(f"{i:2} {r['team']:16} gap {r['gap_pct']:.3f}% ± {r['se']}  (late {r['late_gap_pct']}, full {r['full_gap_pct']}, trend {r['trend_pct']})")
