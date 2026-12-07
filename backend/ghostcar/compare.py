"""Pure functions for comparing two laps. No FastF1 or network here, so it is easy to test.

A "trace" is a dict of equal-length numpy arrays describing one lap:
    t      seconds since the lap started
    d      distance travelled along the lap, metres
    x, y   car position, track coordinates (already rotated for display)
    z      elevation, same units as x and y
    speed  km/h
    throttle 0-100
    brake  0/1
    gear   1-8
    rpm    engine revs per minute
    drs    1 when the rear-wing flap is open (DRS), else 0
"""

from __future__ import annotations

import math
from typing import Mapping

import numpy as np

Trace = Mapping[str, np.ndarray]

CHANNELS = ("x", "y", "z", "d", "speed", "throttle", "brake", "gear", "rpm", "drs")


def rotate(x: np.ndarray, y: np.ndarray, degrees: float) -> tuple[np.ndarray, np.ndarray]:
    """Rotate points around the origin, used to match the official track-map orientation."""
    a = math.radians(degrees)
    c, s = math.cos(a), math.sin(a)
    return x * c - y * s, x * s + y * c


def _monotonic(values: np.ndarray) -> np.ndarray:
    """Make a series non-decreasing (telemetry distance can jitter backwards slightly)."""
    return np.maximum.accumulate(values)


def resample_by_time(trace: Trace, hz: float = 10.0, end: float | None = None) -> dict[str, np.ndarray]:
    """Resample every channel onto a uniform time grid from 0 to `end` (default: last sample)."""
    t = _monotonic(np.asarray(trace["t"], dtype=float))
    end = float(t[-1]) if end is None else end
    grid = np.arange(0.0, end, 1.0 / hz)
    grid = np.append(grid, end)
    out = {"t": grid}
    for ch in CHANNELS:
        out[ch] = np.interp(grid, t, np.asarray(trace[ch], dtype=float))
    return out


def time_delta(a: Trace, b: Trace, step_m: float = 5.0) -> dict[str, np.ndarray]:
    """Gap between two laps along the lap distance.

    Returns distance grid `d` and `delta` = time(B) - time(A) at each distance.
    Positive delta means car A is ahead (reached that point earlier).

    Each lap's distance comes from integrating speed, so the two totals differ slightly
    (different lines, sensor noise). Both are scaled to car A's lap length so the final
    delta equals the true lap-time difference.
    """
    da = _monotonic(np.asarray(a["d"], dtype=float))
    db = _monotonic(np.asarray(b["d"], dtype=float))
    if db[-1] > 0:
        db = db * (da[-1] / db[-1])
    end = da[-1]
    grid = np.arange(0.0, end, step_m)
    ta = np.interp(grid, da, np.asarray(a["t"], dtype=float))
    tb = np.interp(grid, db, np.asarray(b["t"], dtype=float))
    return {"d": grid, "delta": tb - ta}


def sector_winners(a: Trace, b: Trace, corners_d: list[float]) -> list[dict]:
    """Who was faster between consecutive corners ("mini-sectors").

    corners_d: distances (m) of corner apexes along the lap, ascending.
    """
    delta = time_delta(a, b, step_m=1.0)
    d, g = delta["d"], delta["delta"]
    if len(d) == 0:
        return []
    edges = [0.0] + [c for c in sorted(corners_d) if 0 < c < d[-1]] + [float(d[-1])]
    out = []
    for start, end in zip(edges[:-1], edges[1:]):
        g0 = float(np.interp(start, d, g))
        g1 = float(np.interp(end, d, g))
        gained = g1 - g0  # >0: A gained time in this segment
        out.append({"start": start, "end": end, "gain_a": round(gained, 3)})
    return out


def _brake_point(d: np.ndarray, brake: np.ndarray, lo: float, hi: float) -> float | None:
    """Distance where the car first brakes in [lo, hi], or None if it does not brake there."""
    mask = (d >= lo) & (d <= hi) & (brake > 0.5)
    return float(d[mask][0]) if mask.any() else None


def _min_in(d: np.ndarray, v: np.ndarray, lo: float, hi: float) -> float:
    mask = (d >= lo) & (d <= hi)
    return float(v[mask].min()) if mask.any() else float(np.interp((lo + hi) / 2, d, v))


def corner_insights(a: Trace, b: Trace, corners: list[tuple[str, float]]) -> list[dict]:
    """Corner-by-corner breakdown of where time was won or lost.

    corners: (label, apex distance in metres along car A's lap).
    Each corner covers the stretch from the midpoint with the previous apex to the midpoint
    with the next one. For both cars it reports the braking point, minimum (apex) speed and
    exit speed, plus the time car A gained (positive) or lost (negative) over the stretch.
    """
    da = _monotonic(np.asarray(a["d"], dtype=float))
    db = _monotonic(np.asarray(b["d"], dtype=float))
    if len(da) < 2 or len(db) < 2 or da[-1] <= 0:
        return []
    db = db * (da[-1] / db[-1])
    lap = float(da[-1])
    delta = time_delta(a, b, step_m=1.0)
    gd, gv = delta["d"], delta["delta"]

    cs = sorted((label, float(apex)) for label, apex in corners if 0 < apex < lap)
    cs.sort(key=lambda c: c[1])
    out = []
    for i, (label, apex) in enumerate(cs):
        start = 0.0 if i == 0 else (cs[i - 1][1] + apex) / 2
        end = lap if i == len(cs) - 1 else (apex + cs[i + 1][1]) / 2
        gain = float(np.interp(end, gd, gv) - np.interp(start, gd, gv))
        search_lo = max(start, apex - 400)
        ba = _brake_point(da, np.asarray(a["brake"], float), search_lo, apex)
        bb = _brake_point(db, np.asarray(b["brake"], float), search_lo, apex)
        exit_at = min(apex + 120, end)
        grid = np.linspace(start, end, 50)
        # Distance-weighted average speed over the stretch: the direct cause of the time gained.
        avg_a = float(np.mean(np.interp(grid, da, a["speed"])))
        avg_b = float(np.mean(np.interp(grid, db, b["speed"])))
        out.append(
            {
                "corner": label,
                "start": round(start, 1),
                "apex": round(apex, 1),
                "end": round(end, 1),
                "gain_a": round(gain, 3),
                # metres before the apex where each car started braking (None: flat out)
                "brake_a": None if ba is None else round(apex - ba, 1),
                "brake_b": None if bb is None else round(apex - bb, 1),
                "min_speed_a": round(_min_in(da, np.asarray(a["speed"], float), apex - 60, apex + 60), 1),
                "min_speed_b": round(_min_in(db, np.asarray(b["speed"], float), apex - 60, apex + 60), 1),
                "exit_speed_a": round(float(np.interp(exit_at, da, a["speed"])), 1),
                "exit_speed_b": round(float(np.interp(exit_at, db, b["speed"])), 1),
                "avg_speed_a": round(avg_a, 1),
                "avg_speed_b": round(avg_b, 1),
            }
        )
    return out


def full_throttle_runs(d: np.ndarray, throttle: np.ndarray, min_len: float = 250.0) -> list[tuple[float, float]]:
    """Stretches (start, end distance) where the throttle stays at or above 95%, at least min_len long."""
    flat = throttle >= 95
    runs, start = [], None
    for i, on in enumerate(flat):
        if on and start is None:
            start = d[i]
        if (not on or i == len(flat) - 1) and start is not None:
            end = d[i] if on else d[i - 1]  # last full-throttle sample
            if end - start >= min_len:
                runs.append((float(start), float(end)))
            start = None
    return runs


def era_summary(a: Trace, b: Trace, insights: list[dict]) -> dict:
    """How two laps of the same circuit differ in character (built for comparing regulation eras).

    Straights are car A's full-throttle stretches. On each one, both cars get a peak speed,
    the speed where car A lifts, and the "fade": how much speed is lost from the peak while
    still on the straight (the signature of a car running out of deployable electrical energy).
    """
    da = _monotonic(np.asarray(a["d"], float))
    db = _monotonic(np.asarray(b["d"], float))
    db = db * (da[-1] / db[-1])
    grid = np.arange(0.0, da[-1], 1.0)
    ch = lambda tr, dd, k: np.interp(grid, dd, np.asarray(tr[k], float))  # noqa: E731
    sa, sb = ch(a, da, "speed"), ch(b, db, "speed")
    ta, tb = ch(a, da, "throttle"), ch(b, db, "throttle")

    straights = []
    for start, end in full_throttle_runs(grid, ta):
        w = (grid >= start) & (grid <= end)
        idx = np.where(w)[0]
        row = {"start": round(start), "end": round(end)}
        for side, sp, thr in (("a", sa, ta), ("b", sb, tb)):
            seg = sp[idx]
            peak_i = int(np.argmax(seg))
            row[f"peak_{side}"] = round(float(seg[peak_i]), 1)
            row[f"peak_at_{side}"] = round(float(grid[idx[peak_i]]))
            row[f"end_{side}"] = round(float(seg[-1]), 1)
            row[f"fade_{side}"] = round(float(seg[peak_i] - seg[peak_i:].min()), 1)
            on = np.where(thr[idx] >= 95)[0]
            row[f"lift_early_{side}"] = round(float(end - grid[idx[on[-1]]])) if len(on) else round(end - start)
        straights.append(row)

    def corner_avg(key_a: str, key_b: str, pick) -> dict:
        rows = [c for c in insights if pick(c)]
        if not rows:
            return {"a": None, "b": None, "n": 0}
        return {"a": round(float(np.mean([c[key_a] for c in rows])), 1), "b": round(float(np.mean([c[key_b] for c in rows])), 1), "n": len(rows)}

    braked = [c for c in insights if c["brake_a"] is not None and c["brake_b"] is not None]
    both = lambda f: {"a": round(float(f(a, da)), 3), "b": round(float(f(b, db)), 3)}  # noqa: E731
    return {
        "top_speed": {"a": round(float(sa.max()), 1), "b": round(float(sb.max()), 1)},
        "full_throttle_pct": {"a": round(float((ta >= 95).mean() * 100), 1), "b": round(float((tb >= 95).mean() * 100), 1)},
        "braking_pct": {
            "a": round(float((ch(a, da, "brake") > 0.5).mean() * 100), 1),
            "b": round(float((ch(b, db, "brake") > 0.5).mean() * 100), 1),
        },
        "slow_corners": corner_avg("min_speed_a", "min_speed_b", lambda c: min(c["min_speed_a"], c["min_speed_b"]) < 150),
        "fast_corners": corner_avg("min_speed_a", "min_speed_b", lambda c: min(c["min_speed_a"], c["min_speed_b"]) >= 150),
        # positive: car B starts braking further before the apex than car A
        "brake_point_shift_m": round(float(np.mean([c["brake_b"] - c["brake_a"] for c in braked])), 1) if braked else None,
        "max_rpm": both(lambda tr, _: np.max(tr["rpm"])),
        "top_gear": both(lambda tr, _: np.max(tr["gear"])),
        "drs_pct": {
            "a": round(float((ch(a, da, "drs") > 0.5).mean() * 100), 1) if "drs" in a else 0.0,
            "b": round(float((ch(b, db, "drs") > 0.5).mean() * 100), 1) if "drs" in b else 0.0,
        },
        "straights": straights,
    }


def stitch(pieces: list[tuple[Trace, float, float]], hz: float = 10.0) -> dict[str, np.ndarray]:
    """Join time windows from several laps into one continuous lap (used for the "ultimate lap").

    pieces: (trace, t_start, t_end) in lap order, e.g. sector 1 from lap 12, sector 2 from lap 15...
    Time and distance continue from one piece to the next.
    """
    parts: dict[str, list[np.ndarray]] = {k: [] for k in ("t",) + CHANNELS}
    t_off = d_off = 0.0
    for tr, t0, t1 in pieces:
        t = np.asarray(tr["t"], float)
        grid = np.arange(t0, t1, 1.0 / (hz * 4))
        grid = np.append(grid, t1)
        seg = {ch: np.interp(grid, t, np.asarray(tr[ch], float)) for ch in CHANNELS}
        seg["d"] = seg["d"] - seg["d"][0] + d_off
        parts["t"].append(grid - t0 + t_off)
        for ch in CHANNELS:
            parts[ch].append(seg[ch])
        t_off += t1 - t0
        d_off = float(seg["d"][-1])
    joined = {k: np.concatenate(v) for k, v in parts.items()}
    # drop the duplicated sample where two pieces meet
    keep = np.concatenate([[True], np.diff(joined["t"]) > 1e-9])
    joined = {k: v[keep] for k, v in joined.items()}
    return resample_by_time(joined, hz=hz, end=t_off)


def driving_style(tr: Trace, corner_d: list[float], lead_length: float) -> dict:
    """How a lap was driven, as comparable numbers.

    corner_d: apex distances on the reference lap, which is lead_length metres long; they are
    scaled onto this lap so every driver is measured at the same corners.
    """
    t = np.asarray(tr["t"], float)
    d = _monotonic(np.asarray(tr["d"], float))
    grid = np.arange(0.0, d[-1], 1.0)
    on = lambda k: np.interp(grid, d, np.asarray(tr[k], float))  # noqa: E731
    thr, brk, spd = on("throttle"), on("brake") > 0.5, on("speed")
    scale = d[-1] / lead_length if lead_length else 1.0
    apex_speeds = []
    for c in corner_d:
        a = c * scale
        w = (grid > a - 40) & (grid < a + 40)
        if w.any():
            apex_speeds.append(float(spd[w].min()))
    gears = np.round(np.asarray(tr["gear"], float))
    dthr = np.abs(np.diff(np.asarray(tr["throttle"], float))) / np.maximum(np.diff(t), 1e-6)
    return {
        "top_speed": round(float(spd.max()), 1),
        "full_throttle_pct": round(float((thr >= 95).mean() * 100), 1),
        "braking_pct": round(float(brk.mean() * 100), 1),
        # neither pedal pressed: lift-and-coast or managing the car
        "coasting_pct": round(float(((thr < 10) & ~brk).mean() * 100), 1),
        "avg_corner_speed": round(float(np.mean(apex_speeds)), 1) if apex_speeds else None,
        "gear_changes": int((np.diff(gears) != 0).sum()),
        # mean rate of throttle change (% per second): lower means smoother inputs
        "throttle_activity": round(float(np.mean(dthr)), 1),
    }


def to_lists(arrays: Mapping[str, np.ndarray], decimals: int = 2) -> dict[str, list[float]]:
    """JSON-friendly rounded lists."""
    return {k: np.round(np.asarray(v, dtype=float), decimals).tolist() for k, v in arrays.items()}
