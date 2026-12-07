"""Session, lap and telemetry data built on OpenF1 (no F1 account needed)."""

from __future__ import annotations

import json
import logging
import time

import httpx

import numpy as np
import pandas as pd

from . import compare
from .openf1 import ROOT, RateLimited, circuit, openf1

log = logging.getLogger(__name__)

__all__ = ["ROOT", "events", "session_summary", "comparison", "lap_starts"]

PAD_S = 2.0  # fetch a little telemetry either side of the lap so we can interpolate the ends


def _ts(values) -> pd.Series:
    return pd.to_datetime(pd.Series(values), utc=True, format="ISO8601")


def _iso(ts: pd.Timestamp) -> str:
    return ts.tz_convert("UTC").strftime("%Y-%m-%dT%H:%M:%S.%f")


EVENTS_DIR = ROOT / "cache" / "events"
EVENTS_TTL_S = 600  # how often the current season's calendar is refreshed


def events(year: int) -> list[dict]:
    """Race weekends of a season with the sessions that have finished.

    Saved to disk: a finished season is never fetched again, the current one at most every
    10 minutes, and a saved copy is served when OpenF1 is busy so the page never waits on it.
    """
    path = EVENTS_DIR / f"{year}.json"
    saved = json.loads(path.read_text()) if path.exists() else None
    season_over = year < pd.Timestamp.now(tz="UTC").year
    if saved and "circuit_key" not in saved[0]:
        saved = None  # written by an older version without circuit info
    if saved and (season_over or time.time() - path.stat().st_mtime < EVENTS_TTL_S):
        return saved
    try:
        out = _events(year)
    except (RateLimited, httpx.HTTPError):
        if saved:
            log.info("OpenF1 busy, serving saved %s calendar", year)
            return saved
        raise
    EVENTS_DIR.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out))
    return out


def _events(year: int) -> list[dict]:
    meetings = openf1("meetings", cache=False, year=year)
    sessions = openf1("sessions", cache=False, year=year)
    now = pd.Timestamp.now(tz="UTC")
    by_meeting: dict[int, list] = {}
    for s in sessions:
        if s.get("is_cancelled") or pd.Timestamp(s["date_end"]) > now:
            continue
        by_meeting.setdefault(s["meeting_key"], []).append(s)

    out = []
    for m in sorted(meetings, key=lambda m: m["date_start"]):
        if "test" in m["meeting_name"].lower() or m["meeting_key"] not in by_meeting:
            continue
        ss = sorted(by_meeting[m["meeting_key"]], key=lambda s: s["date_start"])
        out.append(
            {
                "meeting_key": m["meeting_key"],
                "name": m["meeting_name"],
                "circuit_key": ss[0]["circuit_key"],
                "circuit": ss[0]["circuit_short_name"],
                "country": m["country_name"],
                "sessions": [{"key": s["session_key"], "name": s["session_name"]} for s in ss],
            }
        )
    return out


def _session_info(session_key: int) -> dict:
    rows = openf1("sessions", session_key=session_key)
    if not rows:
        raise ValueError(f"Unknown session {session_key}")
    return rows[0]


def _laps(session_key: int) -> pd.DataFrame:
    df = pd.DataFrame(openf1("laps", session_key=session_key))
    if df.empty:
        raise ValueError("No lap data for this session")
    df = df.dropna(subset=["date_start", "lap_duration"]).copy()
    df["start"] = pd.to_datetime(df["date_start"], utc=True, format="ISO8601")
    return df


def _compound(stints: pd.DataFrame, driver: int, lap: int) -> str | None:
    if stints.empty:
        return None
    s = stints[(stints.driver_number == driver) & (stints.lap_start <= lap) & (stints.lap_end >= lap)]
    return None if s.empty else s.iloc[0]["compound"]


def _num(v) -> float | None:
    return None if v is None or pd.isna(v) else round(float(v), 3)


def _pit_stops(session_key: int) -> dict[int, list[dict]]:
    """Real pit stops per car (lap entered, stationary and pit-lane time).

    Drive-throughs, e.g. the whole field following the safety car through the pit lane, have no
    stationary time and are left out. If a session reports no stationary times at all, every pit
    entry is kept.
    """
    rows = openf1("pit", session_key=session_key)
    with_stop = [r for r in rows if r.get("stop_duration")]
    keep = with_stop if with_stop else rows
    out: dict[int, list[dict]] = {}
    for r in keep:
        out.setdefault(int(r["driver_number"]), []).append(
            {"lap": int(r["lap_number"]), "stop": r.get("stop_duration"), "lane": r.get("pit_duration")}
        )
    for v in out.values():
        v.sort(key=lambda x: x["lap"])
    return out


def session_summary(session_key: int) -> dict:
    info = _session_info(session_key)
    drivers = openf1("drivers", session_key=session_key)
    laps = _laps(session_key)
    stints = pd.DataFrame(openf1("stints", session_key=session_key))
    stops = _pit_stops(session_key)
    # official classification (finishing order, or qualifying / practice order)
    position = {}
    for r in openf1("session_result", session_key=session_key):
        try:
            position[int(r["driver_number"])] = int(r["position"])
        except (TypeError, ValueError, KeyError):
            pass  # DNFs and other non-numeric codes have no position

    out = []
    for d in drivers:
        num = d["driver_number"]
        mine = laps[laps.driver_number == num].sort_values("lap_number")
        if mine.empty:
            continue
        timed = mine[~mine.get("is_pit_out_lap", False).fillna(False).astype(bool)]
        fastest = timed.loc[timed.lap_duration.idxmin()] if not timed.empty else None
        out.append(
            {
                "abbr": d["name_acronym"],
                "number": num,
                "name": d["full_name"],
                "team": d.get("team_name"),
                "color": f"#{d.get('team_colour') or '888888'}",
                "fastest_lap": None if fastest is None else int(fastest.lap_number),
                "stops": stops.get(num, []),
                "position": position.get(num),
                "laps": [
                    {
                        "lap": int(l.lap_number),
                        "time": round(float(l.lap_duration), 3),
                        "compound": _compound(stints, num, int(l.lap_number)),
                        "pit_out": bool(getattr(l, "is_pit_out_lap", False) is True),
                        "s": [_num(getattr(l, f"duration_sector_{k}", None)) for k in (1, 2, 3)],
                    }
                    for l in mine.itertuples()
                ],
            }
        )
    # classified order first (so the default comparison is winner vs runner-up, or pole vs P2),
    # then anyone unclassified by their fastest lap
    out.sort(key=lambda d: (d["position"] is None, d["position"] or 0, min((l["time"] for l in d["laps"]), default=1e9)))
    return {
        "session_key": session_key,
        "event": info.get("circuit_short_name"),
        "country": info.get("country_name"),
        "session": info["session_name"],
        "year": info["year"],
        "drivers": out,
    }


def _resolve_driver(drivers: list[dict], who: str) -> dict:
    for d in drivers:
        if str(d["driver_number"]) == who or d["name_acronym"].upper() == who.upper():
            return d
    raise ValueError(f"Driver {who} not in this session")


def _pick_lap(laps: pd.DataFrame, num: int, lap: str):
    mine = laps[laps.driver_number == num]
    if mine.empty:
        raise ValueError(f"No laps for car {num}")
    if lap == "fastest":
        timed = mine[~mine.get("is_pit_out_lap", False).fillna(False).astype(bool)]
        return (timed if not timed.empty else mine).sort_values("lap_duration").iloc[0]
    sel = mine[mine.lap_number == int(lap)]
    if sel.empty:
        raise ValueError(f"Car {num} has no timed lap {lap}")
    return sel.iloc[0]


def _ultimate(session_key: int, laps: pd.DataFrame, num: int, rotation: float) -> tuple[dict, dict]:
    """A driver's ultimate lap: their best sector 1, 2 and 3 from any laps, stitched into one trace."""
    mine = laps[laps.driver_number == num].dropna(subset=["duration_sector_1", "duration_sector_2", "duration_sector_3"])
    mine = mine[~mine.get("is_pit_out_lap", False).fillna(False).astype(bool)]
    if mine.empty:
        raise ValueError("No laps with sector times for this driver")
    sectors = []
    for k in (1, 2, 3):
        row = mine.loc[mine[f"duration_sector_{k}"].idxmin()]
        sectors.append((row, k))
    traces: dict[int, dict] = {}
    for row, _ in sectors:
        lap_no = int(row["lap_number"])
        if lap_no not in traces:
            traces[lap_no] = _lap_trace(session_key, num, row, rotation)

    def frac(tr: dict) -> np.ndarray:
        """Share of the lap covered, 0..1, so different laps can be matched by position."""
        d = np.maximum.accumulate(np.asarray(tr["d"], float))
        return d / d[-1]

    # Sector boundaries as positions on track: where sector k ended on the lap that owns sector k
    bounds = [0.0]
    for row, k in sectors[:2]:
        tr = traces[int(row["lap_number"])]
        s1, s2, s3 = (float(row[f"duration_sector_{i}"]) for i in (1, 2, 3))
        t_end = (s1 if k == 1 else s1 + s2) * float(row["lap_duration"]) / (s1 + s2 + s3)
        bounds.append(float(np.interp(t_end, tr["t"], frac(tr))))
    bounds.append(1.0)

    def nearest_time(tr: dict, guess: float, x: float, y: float) -> float:
        """Time within ±1 s of guess when this lap's car was closest to (x, y): a seamless join."""
        t = np.asarray(tr["t"], float)
        w = (t >= guess - 1) & (t <= guess + 1)
        if not w.any():
            return guess
        d2 = (np.asarray(tr["x"])[w] - x) ** 2 + (np.asarray(tr["y"])[w] - y) ** 2
        return float(t[w][int(np.argmin(d2))])

    pieces, meta = [], []
    prev_end_xy = None
    for (row, k), f0, f1 in zip(sectors, bounds[:-1], bounds[1:]):
        lap_no = int(row["lap_number"])
        tr = traces[lap_no]
        fr = frac(tr)
        t0 = float(np.interp(f0, fr, tr["t"]))
        t1 = float(np.interp(f1, fr, tr["t"]))
        if prev_end_xy is not None:
            t0 = nearest_time(tr, t0, *prev_end_xy)
        prev_end_xy = (float(np.interp(t1, tr["t"], tr["x"])), float(np.interp(t1, tr["t"], tr["y"])))
        pieces.append((tr, t0, t1))
        meta.append({"sector": k, "lap": lap_no, "time": round(float(row[f"duration_sector_{k}"]), 3)})
    trace = compare.stitch(pieces)
    # the official ultimate time is the sum of the best sector times; stretch the stitched trace to match
    total = round(sum(m["time"] for m in meta), 3)
    trace = compare.resample_by_time({**trace, "t": np.asarray(trace["t"]) * (total / float(trace["t"][-1]))}, hz=10, end=total)
    best_real = float(mine["lap_duration"].min())
    return trace, {"sectors": meta, "time": total, "gain_vs_fastest": round(best_real - total, 3), "start": sectors[0][0]["start"]}


def _weather_at(session_key: int, when: pd.Timestamp) -> dict | None:
    """Weather reading nearest to a moment (OpenF1 samples about once a minute)."""
    rows = openf1("weather", session_key=session_key)
    if not rows:
        return None
    best = min(rows, key=lambda r: abs(pd.Timestamp(r["date"]) - when))
    return {
        "air": best.get("air_temperature"),
        "track": best.get("track_temperature"),
        "humidity": best.get("humidity"),
        "wind": best.get("wind_speed"),
        "rain": bool(best.get("rainfall")),
    }


def build_trace(car: list[dict], loc: list[dict], lap_start: pd.Timestamp, rotation: float) -> dict[str, np.ndarray]:
    """Merge OpenF1 car_data and location rows into one trace, time relative to lap start.

    Distance is integrated from speed, which is more accurate than summing the ~4 Hz XY path.
    """
    if len(car) < 5 or len(loc) < 5:
        raise ValueError("Not enough telemetry for this lap")
    c = pd.DataFrame(car)
    p = pd.DataFrame(loc)
    tc = (_ts(c["date"]) - lap_start).dt.total_seconds().to_numpy()
    tp = (_ts(p["date"]) - lap_start).dt.total_seconds().to_numpy()
    oc, op = np.argsort(tc), np.argsort(tp)
    tc, tp = tc[oc], tp[op]
    c, p = c.iloc[oc], p.iloc[op]

    speed = c["speed"].to_numpy(float)
    ms = speed / 3.6
    d = np.concatenate([[0.0], np.cumsum((ms[1:] + ms[:-1]) / 2 * np.diff(tc))])
    d -= np.interp(0.0, tc, d)  # distance 0 at the start line

    x, y = compare.rotate(p["x"].to_numpy(float), p["y"].to_numpy(float), rotation)
    return {
        "t": tc,
        "d": d,
        "x": np.interp(tc, tp, x),
        "y": np.interp(tc, tp, y),
        "z": np.interp(tc, tp, p["z"].to_numpy(float)) if "z" in p else np.zeros(len(tc)),
        "speed": speed,
        "throttle": c["throttle"].to_numpy(float).clip(0, 100),
        "brake": (c["brake"].to_numpy(float) > 0).astype(float),
        "gear": c["n_gear"].to_numpy(float),
        "rpm": c["rpm"].to_numpy(float) if "rpm" in c else np.zeros(len(c)),
        # F1 timing encodes an open DRS flap as 10, 12 or 14
        "drs": (pd.to_numeric(c["drs"], errors="coerce").fillna(0).to_numpy(float) >= 10).astype(float) if "drs" in c else np.zeros(len(c)),
    }


def _lap_trace(session_key: int, num: int, lap, rotation: float) -> dict[str, np.ndarray]:
    start = pd.Timestamp(lap["start"])
    end = start + pd.Timedelta(seconds=float(lap["lap_duration"]))
    window = {"date>": _iso(start - pd.Timedelta(seconds=PAD_S)), "date<": _iso(end + pd.Timedelta(seconds=PAD_S))}
    car = openf1("car_data", session_key=session_key, driver_number=num, **window)
    loc = openf1("location", session_key=session_key, driver_number=num, **window)
    trace = build_trace(car, loc, start, rotation)
    return compare.resample_by_time(trace, hz=10, end=float(lap["lap_duration"]))


def _corner_distances(trace, cx, cy) -> list[float]:
    out = []
    for x, y in zip(cx, cy):
        i = int(np.argmin((trace["x"] - x) ** 2 + (trace["y"] - y) ** 2))
        out.append(float(trace["d"][i]))
    return out


_SHORT = {"Practice 1": "FP1", "Practice 2": "FP2", "Practice 3": "FP3", "Qualifying": "Q", "Sprint": "S",
          "Sprint Qualifying": "SQ", "Sprint Shootout": "SQ", "Race": "R"}


def comparison(session_key: int, a: str, lap_a: str, b: str, lap_b: str, session_b: int | None = None) -> dict:
    """Compare two laps. Car B may come from another session at the same circuit (e.g. another season)."""
    key_b = session_b or session_key
    info_a, info_b = _session_info(session_key), _session_info(key_b)
    cross = key_b != session_key
    if cross and info_a["circuit_key"] != info_b["circuit_key"]:
        raise ValueError("Both laps must be at the same circuit")
    geo = circuit(info_a["circuit_key"], info_a["year"])
    rotation = float(geo.get("rotation", 0) or 0)

    def label(abbr: str, info: dict) -> str:
        if not cross:
            return abbr
        if info_a["year"] != info_b["year"]:
            return f"{abbr} '{str(info['year'])[2:]}"
        return f"{abbr} {_SHORT.get(info['session_name'], info['session_name'])}"

    cars, traces = [], []
    for key, info, who, lap_sel in ((session_key, info_a, a, lap_a), (key_b, info_b, b, lap_b)):
        drivers = openf1("drivers", session_key=key)
        laps = _laps(key)
        stints = pd.DataFrame(openf1("stints", session_key=key))
        drv = _resolve_driver(drivers, who)
        num = drv["driver_number"]
        ultimate = None
        if lap_sel == "ultimate":
            tr, ultimate = _ultimate(key, laps, num, rotation)
            lap = pd.Series({"lap_number": 0, "lap_duration": ultimate["time"], "start": ultimate.pop("start")})
        else:
            lap = _pick_lap(laps, num, lap_sel)
            tr = _lap_trace(key, num, lap, rotation)
        traces.append(tr)
        cars.append(
            {
                "driver": label(drv["name_acronym"], info),
                "abbr": drv["name_acronym"],
                "number": num,
                "color": f"#{drv.get('team_colour') or '888888'}",
                "team": drv.get("team_name"),
                "season": info["year"],
                "session": info["session_name"],
                "session_key": key,
                "lap": int(lap["lap_number"]),
                "lap_time": round(float(lap["lap_duration"]), 3),
                "compound": _compound(stints, num, int(ultimate["sectors"][0]["lap"] if ultimate else lap["lap_number"])),
                "ultimate": ultimate,
                "weather": _weather_at(key, pd.Timestamp(lap["start"])),
                "trace": compare.to_lists(tr),
            }
        )

    corners_raw = geo.get("corners", [])
    cx = np.array([c["trackPosition"]["x"] for c in corners_raw], dtype=float)
    cy = np.array([c["trackPosition"]["y"] for c in corners_raw], dtype=float)
    cx, cy = compare.rotate(cx, cy, rotation)
    corner_d = _corner_distances(traces[0], cx, cy)
    corners = [
        {"number": f"{c['number']}{c.get('letter') or ''}", "x": round(float(x), 1), "y": round(float(y), 1), "d": round(dd, 1)}
        for c, x, y, dd in zip(corners_raw, cx, cy, corner_d)
    ]
    insights = compare.corner_insights(traces[0], traces[1], [(c["number"], c["d"]) for c in corners])

    out = {
        "session_key": session_key,
        "cross": cross,
        "track": compare.to_lists({"x": traces[0]["x"][::3], "y": traces[0]["y"][::3], "d": traces[0]["d"][::3]}, 1),
        "corners": corners,
        "cars": cars,
        "delta": compare.to_lists(compare.time_delta(traces[0], traces[1]), 3),
        "sectors": compare.sector_winners(traces[0], traces[1], corner_d),
        "insights": insights,
    }
    if cross:
        out["era"] = compare.era_summary(traces[0], traces[1], insights)
    return out


MAX_GRID = 6


def grid(session_key: int, drivers: list[str]) -> dict:
    """Fastest laps of several drivers in one session, for the grid battle, plus a driving-style profile each."""
    if not 2 <= len(drivers) <= MAX_GRID:
        raise ValueError(f"Pick 2 to {MAX_GRID} drivers")
    info = _session_info(session_key)
    roster = openf1("drivers", session_key=session_key)
    laps = _laps(session_key)
    geo = circuit(info["circuit_key"], info["year"])
    rotation = float(geo.get("rotation", 0) or 0)

    cars, traces = [], []
    for who in drivers:
        drv = _resolve_driver(roster, who)
        lap = _pick_lap(laps, drv["driver_number"], "fastest")
        tr = _lap_trace(session_key, drv["driver_number"], lap, rotation)
        traces.append(tr)
        cars.append({
            "driver": drv["name_acronym"],
            "color": f"#{drv.get('team_colour') or '888888'}",
            "team": drv.get("team_name"),
            "lap": int(lap["lap_number"]),
            "lap_time": round(float(lap["lap_duration"]), 3),
        })
    order = sorted(range(len(cars)), key=lambda i: cars[i]["lap_time"])
    cars = [cars[i] for i in order]
    traces = [traces[i] for i in order]
    lead = traces[0]

    corners_raw = geo.get("corners", [])
    cx, cy = compare.rotate(
        np.array([c["trackPosition"]["x"] for c in corners_raw], dtype=float),
        np.array([c["trackPosition"]["y"] for c in corners_raw], dtype=float),
        rotation,
    )
    corner_d = _corner_distances(lead, cx, cy)
    for car, tr in zip(cars, traces):
        car["style"] = compare.driving_style(tr, corner_d, lead_length=float(lead["d"][-1]))
        # only what the map and leaderboard need, at 5 Hz, to keep the payload small
        car["trace"] = compare.to_lists({k: np.asarray(tr[k])[::2] for k in ("t", "x", "y", "d", "speed")})
    return {
        "session_key": session_key,
        "track": compare.to_lists({"x": lead["x"][::3], "y": lead["y"][::3], "d": lead["d"][::3]}, 1),
        "corners": [{"number": f"{c['number']}{c.get('letter') or ''}", "x": round(float(x), 1), "y": round(float(y), 1)}
                    for c, x, y in zip(corners_raw, cx, cy)],
        "cars": cars,
    }


def lap_starts(session_key: int) -> tuple[dict, pd.DataFrame, list[dict]]:
    """Session info, lap start times (UTC) per driver and the driver list, for placing radio clips."""
    info = _session_info(session_key)
    laps = _laps(session_key)[["driver_number", "lap_number", "start"]]
    laps = laps.rename(columns={"lap_number": "LapNumber", "start": "LapStartDate"})
    return info, laps, openf1("drivers", session_key=session_key)
