"""What the 2026 regulations did, measured: pole lap time and top speed-trap speed at every circuit
raced in both 2025 and 2026 (from the weekends cached by fetch_weekends.py). Circuits where either
qualifying session had rain are left out (OpenF1 weather), since a wet lap says nothing about the rules.
Writes results/regulations.json.
"""

import json
import pickle
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ghostcar import pace  # noqa: E402
from ghostcar.openf1 import ROOT, openf1  # noqa: E402

OLD, NEW = 2025, 2026
by = {}
for p in sorted((ROOT / "cache" / "weekends").glob("*.pkl")):
    w = pickle.loads(p.read_bytes())
    y = w.meeting["year"]
    if y not in (OLD, NEW) or w.quali_laps.empty:
        continue
    best = pace.best_laps(w.quali_laps)
    speeds = w.quali_laps.get("st_speed")
    by[(w.meeting["circuit_key"], y)] = {
        "name": w.meeting["meeting_name"],
        "circuit": w.meeting.get("circuit_short_name"),
        "pole": min(best.values()) if best else None,
        "top_speed": float(np.nanmax(speeds)) if speeds is not None and speeds.notna().any() else None,
        "wet": any(r.get("rainfall") for r in openf1("weather", session_key=w.quali["session_key"])),
    }

rows, wet = [], []
for (ck, y), v in by.items():
    if y != NEW or (ck, OLD) not in by:
        continue
    o = by[(ck, OLD)]
    if not (v["pole"] and o["pole"]):
        continue
    if v["wet"] or o["wet"]:
        wet.append({"circuit": v["circuit"], "wet_in": [yr for yr, x in ((OLD, o), (NEW, v)) if x["wet"]]})
        continue
    rows.append({
        "circuit": v["circuit"], "name": v["name"],
        "pole_old": round(o["pole"], 3), "pole_new": round(v["pole"], 3),
        "diff_s": round(v["pole"] - o["pole"], 3), "diff_pct": round((v["pole"] / o["pole"] - 1) * 100, 2),
        "speed_old": o["top_speed"], "speed_new": v["top_speed"],
    })
rows.sort(key=lambda r: r["diff_s"])
speed_pairs = [(r["speed_old"], r["speed_new"]) for r in rows if r["speed_old"] and r["speed_new"]]
out = {
    "from": OLD, "to": NEW, "circuits": rows, "excluded_wet": wet,
    "avg_diff_s": round(float(np.mean([r["diff_s"] for r in rows])), 3),
    "avg_diff_pct": round(float(np.mean([r["diff_pct"] for r in rows])), 2),
    "slower_count": sum(r["diff_s"] > 0 for r in rows),
    "avg_speed_change": round(float(np.mean([n - o for o, n in speed_pairs])), 1) if speed_pairs else None,
}
(ROOT / "results" / "regulations.json").write_text(json.dumps(out, indent=1))
print(json.dumps({k: v for k, v in out.items() if k != "circuits"}))
print("median diff %.3f s" % float(np.median([r["diff_s"] for r in rows])))
for r in rows[:3] + rows[-3:]:
    print(f"  {r['circuit']:14} pole {r['pole_old']} -> {r['pole_new']}  ({r['diff_s']:+.3f} s, {r['diff_pct']:+.2f}%)  speed {r['speed_old']} -> {r['speed_new']}")
