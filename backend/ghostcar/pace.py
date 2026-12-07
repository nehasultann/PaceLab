"""Race pace prediction from practice long runs.

Pipeline for one race weekend, using only data available before the race:
  1. attach tyre compound and tyre age to every practice lap
  2. find long runs: stints with at least MIN_RUN_LAPS consistent laps (no out/in or cool-down laps)
  3. fit one least-squares model over all long-run laps of the weekend:
        lap_time + fuel * laps_into_run = driver + compound + session + deg[compound] * tyre_age
     Fuel burn makes a car faster each lap; it is collinear with tyre age inside a run, so it is
     a fixed hyperparameter (seconds per lap) chosen by backtesting, not estimated per weekend.
  4. the driver terms are the predicted race pace (seconds per lap, relative to the fastest)

The prediction is evaluated against each driver's actual race pace: the median green-flag lap
(no lap 1, pit laps or safety-car laps). Finishing order is reported too but contains crashes
and strategy, so race pace is the fairer target.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

MIN_RUN_LAPS = 5
RUN_TOLERANCE = 0.03  # laps within 3% of a run's typical pace count as representative
DRY = ("SOFT", "MEDIUM", "HARD")
DEFAULT_FUEL_S_PER_LAP = 0.05


# ---------------------------------------------------------------- preparing laps


def attach_tyres(laps: pd.DataFrame, stints: pd.DataFrame) -> pd.DataFrame:
    """Add compound, tyre_age and stint_number to each lap from OpenF1 stints."""
    out = laps.copy()
    out["compound"] = None
    out["tyre_age"] = np.nan
    out["stint_number"] = np.nan
    if stints.empty:
        return out
    for s in stints.itertuples():
        m = (out.driver_number == s.driver_number) & (out.lap_number >= s.lap_start) & (out.lap_number <= s.lap_end)
        out.loc[m, "compound"] = s.compound
        age0 = s.tyre_age_at_start if pd.notna(s.tyre_age_at_start) else 0
        out.loc[m, "tyre_age"] = age0 + (out.loc[m, "lap_number"] - s.lap_start)
        out.loc[m, "stint_number"] = s.stint_number
    return out


def long_runs(laps: pd.DataFrame, min_laps: int = MIN_RUN_LAPS, tol: float = RUN_TOLERANCE) -> pd.DataFrame:
    """Representative laps from long runs.

    A run is one driver's stint in one session. Out-laps, in-laps (the lap before a pit-out lap)
    and slow laps (cool-down, traffic) are dropped by keeping laps within `tol` of the run's
    20th-percentile time. Runs with fewer than `min_laps` remaining laps are qualifying
    simulations or short checks, and are discarded.
    """
    df = laps.dropna(subset=["lap_duration", "compound", "tyre_age", "stint_number"])
    df = df[df.compound.isin(DRY)]
    out = []
    for (sess, drv, stint), g in df.groupby(["session", "driver_number", "stint_number"]):
        g = g.sort_values("lap_number")
        g = g[~g.is_pit_out_lap.fillna(False).astype(bool)]
        if len(g) < min_laps:
            continue
        g = g.iloc[:-1]  # the last lap of a stint is usually the in-lap
        ref = np.percentile(g.lap_duration, 20)
        keep = g[g.lap_duration <= ref * (1 + tol)].copy()
        if len(keep) < min_laps:
            continue
        keep["run_id"] = f"{sess}-{drv}-{int(stint)}"
        keep["run_idx"] = keep.lap_number - keep.lap_number.min()
        out.append(keep)
    return pd.concat(out, ignore_index=True) if out else pd.DataFrame()


# ---------------------------------------------------------------- model


def fit_pace(
    runs: pd.DataFrame,
    fuel_s_per_lap: float = DEFAULT_FUEL_S_PER_LAP,
    ridge: float = 1e-3,
    nuisance_ridge: float = 0.3,
    teams: dict[int, str] | None = None,
    driver_ridge: float = 1.0,
) -> tuple[pd.DataFrame, dict]:
    """Fit the weekend model. Returns per-driver pace (s/lap behind the fastest, with a standard
    error) and the fitted tyre degradation per compound (s per lap of tyre age).

    Compound and session offsets get a stronger ridge (nuisance_ridge): when a weekend's tyre
    choices make them hard to separate from driver pace (e.g. one group of drivers only ran
    softs), they shrink towards zero instead of producing wild values. Driver and degradation
    terms keep only a tiny ridge for numerical stability.

    With `teams` (driver -> team), pace is pooled by team: each team gets a pace term fitted
    from both cars' laps, and each driver a deviation from it shrunk by `driver_ridge`.
    Team-mates share a car, so this cuts the noise of fitting each driver from a few runs."""
    if runs.empty:
        return pd.DataFrame(columns=["driver_number", "pace", "se", "laps", "runs"]), {}
    y = runs.lap_duration.to_numpy(float) + fuel_s_per_lap * runs.run_idx.to_numpy(float)

    drivers = sorted(runs.driver_number.unique())
    compounds = sorted(runs.compound.unique())
    sessions = sorted(runs.session.unique())
    cols: list[np.ndarray] = []
    names: list[tuple[str, object]] = []
    team_of = {d: (teams or {}).get(int(d)) for d in drivers}
    pooled = teams is not None and all(team_of.values())
    if pooled:
        for t in sorted(set(team_of.values())):
            cols.append(runs.driver_number.map(team_of).eq(t).to_numpy(float))
            names.append(("team", t))
    for d in drivers:
        cols.append((runs.driver_number == d).to_numpy(float))
        names.append(("driver", d))
    for c in compounds[1:]:  # first compound is the reference level
        cols.append((runs.compound == c).to_numpy(float))
        names.append(("compound", c))
    for s in sessions[1:]:
        cols.append((runs.session == s).to_numpy(float))
        names.append(("session", s))
    for c in compounds:
        cols.append(((runs.compound == c) * runs.tyre_age).to_numpy(float))
        names.append(("deg", c))
    X = np.column_stack(cols)

    def penalty_for(kind: str) -> float:
        if kind in ("compound", "session"):
            return nuisance_ridge
        if kind == "driver" and pooled:
            return driver_ridge
        return ridge

    penalty = np.array([penalty_for(kind) for kind, _ in names])
    A = X.T @ X + np.diag(penalty)
    beta = np.linalg.solve(A, X.T @ y)
    resid = y - X @ beta
    dof = max(1, len(y) - X.shape[1])
    sigma2 = float(resid @ resid) / dof
    cov = sigma2 * np.linalg.inv(A)

    idx = {n: i for i, n in enumerate(names)}
    def total(d) -> float:
        return beta[idx[("driver", d)]] + (beta[idx[("team", team_of[d])]] if pooled else 0.0)

    def total_se(d) -> float:
        i = idx[("driver", d)]
        var = cov[i, i]
        if pooled:
            j = idx[("team", team_of[d])]
            var += cov[j, j] + 2 * cov[i, j]
        return float(np.sqrt(max(var, 0.0)))

    eff = np.array([total(d) for d in drivers])
    se = np.array([total_se(d) for d in drivers])
    counts = runs.groupby("driver_number").agg(laps=("lap_duration", "size"), runs=("run_id", "nunique"))
    table = pd.DataFrame({"driver_number": drivers, "pace": eff - eff.min(), "se": se})
    table = table.join(counts, on="driver_number").sort_values("pace").reset_index(drop=True)
    deg = {c: round(float(beta[idx[("deg", c)]]), 4) for c in compounds}
    return table, deg


# ---------------------------------------------------------------- actual race pace


def race_pace(laps: pd.DataFrame, min_laps: int = 10) -> pd.DataFrame:
    """Each driver's median green-flag lap in the race.

    Dropped: lap 1, pit-out laps and in-laps, and safety-car / VSC laps, found as laps where the
    whole field's median time is more than 7% slower than the race's typical lap.
    """
    df = laps.dropna(subset=["lap_duration"]).copy()
    df = df[df.lap_number > 1]
    pit_out = df[df.is_pit_out_lap.fillna(False).astype(bool)][["driver_number", "lap_number"]]
    in_laps = set(zip(pit_out.driver_number, pit_out.lap_number - 1))
    df = df[~df.is_pit_out_lap.fillna(False).astype(bool)]
    df = df[[(d, n) not in in_laps for d, n in zip(df.driver_number, df.lap_number)]]
    if df.empty:
        return pd.DataFrame(columns=["driver_number", "pace", "laps"])
    typical = df.lap_duration.median()
    field = df.groupby("lap_number").lap_duration.median()
    green = field[field <= typical * 1.07].index
    df = df[df.lap_number.isin(green)]
    df = df[df.lap_duration <= df.groupby("driver_number").lap_duration.transform("median") * 1.05]
    agg = df.groupby("driver_number").lap_duration.agg(["median", "size"]).reset_index()
    agg = agg[agg["size"] >= min_laps]
    agg = agg.rename(columns={"median": "pace", "size": "laps"})
    agg["pace"] = agg.pace - agg.pace.min()
    return agg.sort_values("pace").reset_index(drop=True)


# ---------------------------------------------------------------- evaluation


def _ranks(values: np.ndarray) -> np.ndarray:
    order = np.argsort(values, kind="stable")
    r = np.empty(len(values))
    r[order] = np.arange(1, len(values) + 1)
    return r


def evaluate(pred: dict[int, float], actual: dict[int, float]) -> dict | None:
    """Compare a predicted pace (lower = faster) with actual race pace over the drivers in both.

    spearman: rank correlation (1 = perfect order); top3: share of the actual top 3 predicted in
    the top 3; mae_pos: mean absolute error in positions.
    """
    common = sorted(set(pred) & set(actual))
    if len(common) < 6:
        return None
    p = _ranks(np.array([pred[d] for d in common]))
    a = _ranks(np.array([actual[d] for d in common]))
    spearman = float(np.corrcoef(p, a)[0, 1])
    top_p = {common[i] for i in np.argsort(p)[:3]}
    top_a = {common[i] for i in np.argsort(a)[:3]}
    return {
        "spearman": round(spearman, 3),
        "top3": round(len(top_p & top_a) / 3, 3),
        "mae_pos": round(float(np.mean(np.abs(p - a))), 2),
        "drivers": len(common),
    }


def blend(long_run: dict[int, float], quali_best: dict[int, float], quali_weight: float) -> dict[int, float]:
    """Combine long-run pace (s/lap behind the fastest) with qualifying pace (s behind pole).

    quali_weight 0 = long runs only, 1 = qualifying only. A driver missing from one source
    uses the other alone.
    """
    if not quali_best or quali_weight <= 0:
        return dict(long_run)  # weight 0 means long runs only: no other source fills gaps
    pole = min(quali_best.values())
    q = {d: t - pole for d, t in quali_best.items()}
    if not long_run or quali_weight >= 1:
        return q
    out = {}
    for d in set(long_run) | set(q):
        if d in long_run and d in q:
            out[d] = (1 - quali_weight) * long_run[d] + quali_weight * q[d]
        else:
            out[d] = long_run.get(d, q.get(d))
    best = min(out.values())
    return {d: v - best for d, v in out.items()}


def best_laps(laps: pd.DataFrame) -> dict[int, float]:
    """Fastest valid lap per driver (used for the practice and qualifying baselines)."""
    df = laps.dropna(subset=["lap_duration"])
    df = df[~df.is_pit_out_lap.fillna(False).astype(bool)]
    return {int(k): float(v) for k, v in df.groupby("driver_number").lap_duration.min().items()}
