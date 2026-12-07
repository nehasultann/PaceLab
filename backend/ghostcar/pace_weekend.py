"""Load a race weekend from OpenF1 and produce the race pace prediction (and, if the race has
been run, its evaluation against what happened)."""

from __future__ import annotations

import logging
from dataclasses import dataclass, field

import pandas as pd

from . import pace
from .openf1 import openf1

log = logging.getLogger(__name__)

FINAL_AFTER = pd.Timedelta(hours=3)  # OpenF1 data is settled this long after a session ends
WET = ("INTERMEDIATE", "WET")


def _finished(s: dict) -> bool:
    return pd.Timestamp(s["date_end"]) + FINAL_AFTER < pd.Timestamp.now(tz="UTC")


def _get(endpoint: str, s: dict) -> pd.DataFrame:
    return pd.DataFrame(openf1(endpoint, cache=_finished(s), session_key=s["session_key"]))


@dataclass
class Weekend:
    meeting: dict
    practice: list[dict] = field(default_factory=list)  # practice sessions, plus the sprint race
    quali: dict | None = None
    race: dict | None = None
    practice_laps: pd.DataFrame = field(default_factory=pd.DataFrame)
    quali_laps: pd.DataFrame = field(default_factory=pd.DataFrame)
    race_laps: pd.DataFrame = field(default_factory=pd.DataFrame)
    race_stints: pd.DataFrame = field(default_factory=pd.DataFrame)
    result: pd.DataFrame = field(default_factory=pd.DataFrame)
    drivers: list[dict] = field(default_factory=list)


def load(meeting_key: int) -> Weekend:
    """Fetch everything the prediction and its evaluation need (about 9 OpenF1 requests)."""
    sessions = openf1("sessions", cache=False, meeting_key=meeting_key)
    meetings = openf1("meetings", meeting_key=meeting_key)
    if not sessions or not meetings:
        raise ValueError("Unknown race weekend")
    now = pd.Timestamp.now(tz="UTC")
    done = [s for s in sessions if pd.Timestamp(s["date_end"]) < now and not s.get("is_cancelled")]
    w = Weekend(meeting=meetings[0])
    w.practice = [s for s in done if s["session_type"] == "Practice" or s["session_name"] == "Sprint"]
    w.quali = next((s for s in done if s["session_name"] == "Qualifying"), None)
    w.race = next((s for s in done if s["session_name"] == "Race"), None)
    if not w.practice:
        raise ValueError("No practice sessions have run yet for this weekend")

    frames = []
    for s in w.practice:
        laps = _get("laps", s)
        stints = _get("stints", s)
        if laps.empty:
            continue
        laps["session"] = s["session_name"]
        frames.append(pace.attach_tyres(laps, stints))
    w.practice_laps = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    if w.quali:
        w.quali_laps = _get("laps", w.quali)
    if w.race:
        w.race_laps = _get("laps", w.race)
        w.race_stints = _get("stints", w.race)
        w.result = _get("session_result", w.race)
    ref = w.race or w.quali or w.practice[-1]
    w.drivers = openf1("drivers", cache=_finished(ref), session_key=ref["session_key"])
    return w


def _wet_share(stints: pd.DataFrame) -> float:
    if stints.empty or "compound" not in stints:
        return 0.0
    laps = (stints.lap_end - stints.lap_start + 1).clip(lower=0)
    return float(laps[stints.compound.isin(WET)].sum() / max(1, laps.sum()))


def predict(
    w: Weekend,
    fuel_s_per_lap: float = pace.DEFAULT_FUEL_S_PER_LAP,
    quali_weight: float = 0.0,
    tolerance: float = pace.RUN_TOLERANCE,
    include_runs: bool = True,
    min_laps: int = pace.MIN_RUN_LAPS,
    driver_ridge: float | None = None,
    practice_weight: float = 0.75,
) -> dict:
    """Prediction for one weekend.

    After qualifying, the prediction blends long-run pace with qualifying (quali_weight). Before
    qualifying, it blends long-run pace with the practice timesheet (practice_weight). Both weights
    come from the backtest. The long-run model and both baselines are reported alongside it."""
    runs = pace.long_runs(w.practice_laps, min_laps=min_laps, tol=tolerance) if not w.practice_laps.empty else pd.DataFrame()
    teams = {int(d["driver_number"]): d.get("team_name") for d in w.drivers} if driver_ridge is not None else None
    table, deg = pace.fit_pace(runs, fuel_s_per_lap, teams=teams, driver_ridge=driver_ridge or 1.0)
    long_run = dict(zip(table.driver_number.astype(int), table.pace))
    practice_best = pace.best_laps(w.practice_laps[w.practice_laps.session.str.startswith("Practice")]) if not w.practice_laps.empty else {}
    quali_best = pace.best_laps(w.quali_laps) if not w.quali_laps.empty else {}
    if quali_best:
        model = pace.blend(long_run, quali_best, quali_weight)
    else:
        model = pace.blend(long_run, practice_best, practice_weight)

    actual: dict[int, float] = {}
    finish: dict[int, dict] = {}
    if w.race and not w.race_laps.empty:
        rp = pace.race_pace(w.race_laps)
        actual = dict(zip(rp.driver_number.astype(int), rp.pace))
        for r in w.result.to_dict("records") if not w.result.empty else []:
            pos = r.get("position")
            finish[int(r["driver_number"])] = {
                "position": None if pos is None or pd.isna(pos) else int(pos),  # DNFs have no position
                "dnf": bool(r.get("dnf")),
                "dns": bool(r.get("dns")),
            }

    wet_race = _wet_share(w.race_stints) > 0.2
    dry_practice_laps = int(w.practice_laps.compound.isin(pace.DRY).sum()) if not w.practice_laps.empty else 0

    def rank(d: dict[int, float]) -> dict[int, int]:
        return {k: i + 1 for i, k in enumerate(sorted(d, key=d.get))}

    ranks = {"model": rank(model), "long_run": rank(long_run), "practice": rank(practice_best), "quali": rank(quali_best), "actual": rank(actual)}
    # Mover signal, measured exactly as in scripts/movers.py: ranks among drivers with both a long
    # run and a qualifying lap; positive = long runs say faster than they qualified.
    both = set(long_run) & set(quali_best)
    rl, rq = rank({d: long_run[d] for d in both}), rank({d: quali_best[d] for d in both})
    movers = {d: rq[d] - rl[d] for d in both}
    info = {int(d["driver_number"]): d for d in w.drivers}
    se = dict(zip(table.driver_number.astype(int), table.se))
    laps_n = dict(zip(table.driver_number.astype(int), table.laps))
    runs_n = dict(zip(table.driver_number.astype(int), table.runs))

    rows = []
    for num in sorted(set(model) | set(practice_best) | set(actual), key=lambda n: (model.get(n, 99), practice_best.get(n, 999))):
        d = info.get(num, {})
        n_laps = int(laps_n.get(num, 0))
        rows.append({
            "number": num,
            "driver": d.get("name_acronym", str(num)),
            "name": d.get("full_name"),
            "team": d.get("team_name"),
            "color": f"#{d.get('team_colour') or '888888'}",
            "pace": None if num not in model else round(float(model[num]), 3),
            "se": None if num not in se else round(float(se[num]), 3),
            "long_run_laps": n_laps,
            "long_runs": int(runs_n.get(num, 0)),
            "confidence": "high" if n_laps >= 15 else "medium" if n_laps >= 8 else "low" if n_laps else "none",
            "rank": ranks["model"].get(num),
            "long_run_pace": None if num not in long_run else round(float(long_run[num]), 3),
            "long_run_rank": ranks["long_run"].get(num),
            # positive: long runs say this driver is faster than they qualified (likely to gain on race pace)
            "mover": movers.get(num),
            "practice_rank": ranks["practice"].get(num),
            "quali_rank": ranks["quali"].get(num),
            "actual_pace": None if num not in actual else round(float(actual[num]), 3),
            "actual_rank": ranks["actual"].get(num),
            "finish": finish.get(num),
        })

    metrics = None
    if actual:
        metrics = {
            "model": pace.evaluate(model, actual),
            "long_run": pace.evaluate(long_run, actual),
            "practice": pace.evaluate(practice_best, actual),
            "quali": pace.evaluate(quali_best, actual),
        }

    out = {
        "meeting_key": w.meeting["meeting_key"],
        "name": w.meeting["meeting_name"],
        "year": w.meeting["year"],
        "circuit": w.meeting.get("circuit_short_name"),
        "sessions": [s["session_name"] for s in w.practice],
        "race_done": bool(actual),
        "wet_race": wet_race,
        "dry_practice_laps": dry_practice_laps,
        "fuel_s_per_lap": fuel_s_per_lap,
        "quali_weight": quali_weight,
        "practice_weight": practice_weight,
        "has_quali": bool(quali_best),
        "degradation": deg,
        "rows": rows,
        "metrics": metrics,
    }
    if include_runs and not runs.empty:
        r = runs.copy()
        r["corrected"] = r.lap_duration + fuel_s_per_lap * r.run_idx
        out["runs"] = [
            {"number": int(n), "session": s, "compound": c, "laps": [[int(a), round(float(t), 3)] for a, t in zip(g.tyre_age, g.corrected)]}
            for (n, s, c, _), g in r.groupby(["driver_number", "session", "compound", "run_id"])
        ]
    return out
