"""Season-to-season outlook: does a team's race pace at the end of one season predict its pace
at the start of the next?

Each dry race gives every team a race-pace gap to the fastest team, in percent of the lap time
(so Monaco and Monza are comparable). A season's form is the average gap over its last K races,
or over the whole season. It is scored against the average gap over the first K races of the
next season.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from . import pace

# Same entrant under different names over the years
TEAM_ALIASES = {
    "Alfa Romeo": "Sauber / Audi",
    "Kick Sauber": "Sauber / Audi",
    "Audi": "Sauber / Audi",
    "AlphaTauri": "Racing Bulls",
    "RB": "Racing Bulls",
    "Racing Bulls": "Racing Bulls",
}


def team_name(raw: str | None) -> str | None:
    return TEAM_ALIASES.get(raw, raw) if raw else None


def team_gaps(race_laps: pd.DataFrame, drivers: list[dict]) -> dict[str, float]:
    """Each team's race-pace gap to the fastest team in one race, in percent of the lap time.
    A team's pace is the mean of its drivers' green-flag race pace."""
    rp = pace.race_pace(race_laps)
    if rp.empty:
        return {}
    laps = race_laps.dropna(subset=["lap_duration"])
    typical = float(laps[laps.lap_number > 1].lap_duration.median())
    team_of = {int(d["driver_number"]): team_name(d.get("team_name")) for d in drivers}
    rp["team"] = rp.driver_number.astype(int).map(team_of)
    by_team = rp.dropna(subset=["team"]).groupby("team").pace.mean()
    if by_team.empty:
        return {}
    gaps = (by_team - by_team.min()) / typical * 100
    return {t: round(float(g), 4) for t, g in gaps.items()}


def form(races: list[dict[str, float]]) -> dict[str, dict]:
    """Average gap per team over a list of races, with its standard error and race count."""
    out: dict[str, dict] = {}
    teams = {t for r in races for t in r}
    for t in teams:
        vals = np.array([r[t] for r in races if t in r])
        if len(vals) == 0:
            continue
        out[t] = {
            "gap_pct": round(float(vals.mean()), 3),
            "se": round(float(vals.std(ddof=1) / np.sqrt(len(vals))), 3) if len(vals) > 1 else None,
            "races": int(len(vals)),
        }
    return out


def spearman(pred: dict[str, float], actual: dict[str, float]) -> dict | None:
    common = sorted(set(pred) & set(actual))
    if len(common) < 5:
        return None
    rank = lambda d: pd.Series([d[t] for t in common]).rank().to_numpy()  # noqa: E731
    rho = float(np.corrcoef(rank(pred), rank(actual))[0, 1])
    p_order = sorted(common, key=pred.get)
    a_order = sorted(common, key=actual.get)
    return {"spearman": round(rho, 3), "top_team_right": p_order[0] == a_order[0], "teams": len(common)}
