"""Offline tests: comparison math, radio lap placement, keyword tagger, URL guard."""

import numpy as np
import pandas as pd
import pytest

from ghostcar import compare, radio, tagger


def straight_lap(speed_ms: float, length: float = 1000.0, hz: float = 20.0):
    t = np.arange(0, length / speed_ms, 1 / hz)
    d = t * speed_ms
    return {
        "t": t,
        "d": d,
        "x": d,
        "y": np.zeros_like(d),
        "z": np.zeros_like(d),
        "speed": np.full_like(d, speed_ms * 3.6),
        "throttle": np.full_like(d, 100.0),
        "brake": np.zeros_like(d),
        "gear": np.full_like(d, 8.0),
        "rpm": np.full_like(d, 11000.0),
        "drs": np.zeros_like(d),
    }


def test_rotate_quarter_turn():
    x, y = compare.rotate(np.array([1.0]), np.array([0.0]), 90)
    assert x[0] == pytest.approx(0, abs=1e-9)
    assert y[0] == pytest.approx(1)


def test_delta_grows_for_slower_car():
    fast, slow = straight_lap(50), straight_lap(40)
    out = compare.time_delta(fast, slow, step_m=100)
    # at 500 m: fast 10 s, slow 12.5 s -> B is 2.5 s behind
    i = list(out["d"]).index(500)
    assert out["delta"][i] == pytest.approx(2.5, abs=0.05)
    assert np.all(np.diff(out["delta"]) >= -1e-9)


def test_resample_uniform_and_ends_at_lap_time():
    lap = straight_lap(50)
    r = compare.resample_by_time(lap, hz=10)
    assert r["t"][0] == 0
    assert r["t"][-1] == pytest.approx(lap["t"][-1])
    assert np.allclose(np.diff(r["t"][:-1]), 0.1)


def test_sector_winners_sum_to_total_gap():
    fast, slow = straight_lap(50), straight_lap(40)
    sectors = compare.sector_winners(fast, slow, [250, 600])
    assert len(sectors) == 3
    total = compare.time_delta(fast, slow, step_m=1)["delta"][-1]
    assert sum(s["gain_a"] for s in sectors) == pytest.approx(total, abs=0.01)


def test_place_on_lap():
    base = pd.Timestamp("2025-03-16T04:00:00Z")
    laps = pd.DataFrame({"LapNumber": [2, 1, 3], "LapStartDate": [base + pd.Timedelta(seconds=s) for s in (90, 0, 180)]})
    assert radio.place_on_lap(base + pd.Timedelta(seconds=100), laps) == (2, 10.0)
    assert radio.place_on_lap(base - pd.Timedelta(seconds=5), laps) == (None, None)
    assert radio.place_on_lap(base + pd.Timedelta(seconds=999), laps)[0] == 3


def test_keyword_tagger():
    out = tagger.tag_with_keywords("Box box, box this lap. Plan B.", {})
    assert out["category"] == "pit_call"
    assert out["pit_signal"] is True
    assert "Plan B" in out["possible_code_words"]
    assert tagger.tag_with_keywords("The tyres are gone, no grip", {})["category"] == "tyres"
    staying = tagger.tag_with_keywords("If there was a safety car we would stay out on this set", {})
    assert staying["category"] == "strategy"
    assert staying["pit_signal"] is False


def test_tag_uses_keyword_rules():
    out = tagger.tag("  Box box, box this lap.  ", {})
    assert out["tagger"] == "keywords" and out["category"] == "pit_call"
    assert tagger.tag("", {})["summary"] == "No speech detected."


@pytest.mark.parametrize("url", ["http://livetiming.formula1.com/a.mp3", "https://evil.example/a.mp3", "file:///etc/passwd"])
def test_audio_url_guard(url):
    with pytest.raises(ValueError):
        radio._check_url(url)


def test_circuit_falls_back_to_previous_year(monkeypatch):
    import httpx

    from ghostcar import openf1

    calls = []

    def fake(url, params=None, cache=True, empty_on_404=True):
        calls.append(url)
        if url.endswith("/2026"):
            raise httpx.HTTPStatusError("404", request=httpx.Request("GET", url), response=httpx.Response(404))
        return {"rotation": 90, "corners": [{"number": 1}]}

    monkeypatch.setattr(openf1, "get_json", fake)
    assert openf1.circuit(63, 2026)["rotation"] == 90
    assert calls[-1].endswith("/2025")


def test_circuit_missing_everywhere_returns_empty(monkeypatch):
    from ghostcar import openf1

    monkeypatch.setattr(openf1, "get_json", lambda *a, **k: [])
    assert openf1.circuit(1, 2026) == {}


def test_429_is_retried_then_succeeds(monkeypatch, tmp_path):
    import httpx

    from ghostcar import openf1

    req = httpx.Request("GET", "https://api.openf1.org/v1/laps")
    responses = iter([httpx.Response(429, headers={"retry-after": "0"}, request=req), httpx.Response(200, json=[{"ok": 1}], request=req)])
    monkeypatch.setattr(openf1._client, "get", lambda url, params=None: next(responses))
    monkeypatch.setattr(openf1, "_acquire_slot", lambda deadline: None)
    monkeypatch.setattr(openf1, "_block_for", lambda r: None)
    monkeypatch.setattr(openf1, "CACHE_DIR", tmp_path)
    assert openf1.get_json(openf1.OPENF1 + "/laps", {"a": 1}) == [{"ok": 1}]


def test_events_served_from_saved_copy_when_openf1_busy(monkeypatch, tmp_path):
    import json
    import os

    from ghostcar import f1data
    from ghostcar.openf1 import RateLimited

    monkeypatch.setattr(f1data, "EVENTS_DIR", tmp_path)
    saved = [{"meeting_key": 1, "name": "Test GP", "country": "X", "circuit_key": 10, "circuit": "Test", "sessions": []}]
    (tmp_path / "2026.json").write_text(json.dumps(saved))
    os.utime(tmp_path / "2026.json", (0, 0))  # stale, so a refresh is attempted

    def busy(year):
        raise RateLimited("busy")

    monkeypatch.setattr(f1data, "_events", busy)
    monkeypatch.setattr(f1data.pd.Timestamp, "now", classmethod(lambda cls, tz=None: f1data.pd.Timestamp("2026-06-01", tz="UTC")))
    assert f1data.events(2026) == saved


def braking_lap(brake_at: float, apex_speed: float, length: float = 1000.0, hz: float = 50.0):
    """Car at 300 km/h that brakes at `brake_at` m down to `apex_speed` at 600 m, then accelerates."""
    d_grid = np.linspace(0, length, 2001)
    v = np.full_like(d_grid, 300.0)
    brk = (d_grid >= brake_at) & (d_grid < 600)
    v[brk] = 300 - (300 - apex_speed) * (d_grid[brk] - brake_at) / (600 - brake_at)
    after = d_grid >= 600
    v[after] = np.minimum(300, apex_speed + (d_grid[after] - 600) * 0.4)
    ms = v / 3.6
    t = np.concatenate([[0], np.cumsum(np.diff(d_grid) / ((ms[1:] + ms[:-1]) / 2))])
    tg = np.arange(0, t[-1], 1 / hz)
    di = np.interp(tg, t, d_grid)
    return {
        "t": tg, "d": di, "x": di, "y": np.zeros_like(di), "z": np.zeros_like(di),
        "speed": np.interp(di, d_grid, v), "throttle": np.where(np.interp(di, d_grid, brk.astype(float)) > 0.5, 0, 100.0),
        "brake": np.interp(di, d_grid, brk.astype(float)), "gear": np.full_like(di, 6.0), "rpm": np.full_like(di, 11000.0), "drs": np.zeros_like(di),
    }


def test_corner_insights_late_braker_gains():
    late = braking_lap(brake_at=520, apex_speed=110)   # brakes 80 m before the apex
    early = braking_lap(brake_at=480, apex_speed=100)  # brakes 120 m before, slower apex
    ins = compare.corner_insights(late, early, [("1", 600.0)])
    assert len(ins) == 1
    c = ins[0]
    assert c["gain_a"] > 0  # the late braker (car A) gains time
    assert c["brake_a"] == pytest.approx(80, abs=3)
    assert c["brake_b"] == pytest.approx(120, abs=3)
    assert c["min_speed_a"] > c["min_speed_b"]
    assert c["avg_speed_a"] > c["avg_speed_b"]
    total = compare.time_delta(late, early, step_m=1)["delta"][-1]
    assert c["gain_a"] == pytest.approx(total, abs=0.01)  # one corner covers the whole lap


def test_corner_insights_flat_out_has_no_brake_point():
    ins = compare.corner_insights(straight_lap(50), straight_lap(40), [("1", 300.0), ("2", 700.0)])
    assert [c["brake_a"] for c in ins] == [None, None]
    assert sum(c["gain_a"] for c in ins) == pytest.approx(compare.time_delta(straight_lap(50), straight_lap(40), 1)["delta"][-1], abs=0.01)


def straight_then_corner(peak_at: float, fade: float):
    """1000 m straight: accelerate to 320 km/h at `peak_at` m, then lose `fade` km/h at full throttle,
    then brake into a corner. Returns a trace."""
    d_grid = np.linspace(0, 1300, 2601)
    v = np.where(d_grid < peak_at, 200 + 120 * d_grid / peak_at, 320 - fade * (d_grid - peak_at) / (1000 - peak_at))
    after = d_grid > 1000
    v[after] = np.maximum(110, v[after][0] if after.any() else 0) - (d_grid[after] - 1000) * 0.5
    v = np.maximum(v, 100)
    thr = np.where(d_grid <= 1000, 100.0, 0.0)
    brk = np.where(d_grid > 1000, 1.0, 0.0)
    ms = v / 3.6
    t = np.concatenate([[0], np.cumsum(np.diff(d_grid) / ((ms[1:] + ms[:-1]) / 2))])
    tg = np.arange(0, t[-1], 0.02)
    di = np.interp(tg, t, d_grid)
    f = lambda arr: np.interp(di, d_grid, arr)  # noqa: E731
    return {"t": tg, "d": di, "x": di, "y": np.zeros_like(di), "z": np.zeros_like(di), "speed": f(v), "throttle": f(thr),
            "brake": f(brk), "gear": np.full_like(di, 8.0), "rpm": np.full_like(di, 11500.0), "drs": np.zeros_like(di)}


def test_era_summary_detects_end_of_straight_fade():
    old = straight_then_corner(peak_at=950, fade=0)    # still accelerating to the end
    new = straight_then_corner(peak_at=600, fade=25)   # peaks early, then loses 25 km/h flat out
    era = compare.era_summary(old, new, [])
    assert len(era["straights"]) == 1
    st = era["straights"][0]
    assert st["fade_a"] < 3
    assert st["fade_b"] == pytest.approx(25, abs=3)
    assert st["peak_at_b"] < st["peak_at_a"]
    assert era["top_speed"]["a"] == pytest.approx(320, abs=2)


def test_full_throttle_runs():
    d = np.arange(0, 1000.0)
    thr = np.where((d > 100) & (d < 500), 100, 0)
    assert compare.full_throttle_runs(d, thr, 250) == [(101.0, 499.0)]
    assert compare.full_throttle_runs(d, thr, 500) == []


def test_stitch_joins_sectors_continuously():
    fast, slow = straight_lap(50), straight_lap(40)  # 20 s and 25 s laps over 1000 m
    # first half from the fast lap (0-10 s), second half from the slow lap (12.5-25 s)
    out = compare.stitch([(fast, 0.0, 10.0), (slow, 12.5, 25.0)])
    assert out["t"][-1] == pytest.approx(22.5)
    assert out["d"][-1] == pytest.approx(1000, abs=2)
    assert np.all(np.diff(out["d"]) >= -1e-6)  # distance never jumps back
    assert np.interp(5.0, out["t"], out["speed"]) == pytest.approx(180, abs=1)   # fast car's speed
    assert np.interp(20.0, out["t"], out["speed"]) == pytest.approx(144, abs=1)  # slow car's speed



def test_driving_style_metrics():
    lap = braking_lap(brake_at=500, apex_speed=100)
    st = compare.driving_style(lap, [600.0], lead_length=float(lap["d"][-1]))
    assert st["top_speed"] == pytest.approx(300, abs=1)
    assert st["avg_corner_speed"] == pytest.approx(100, abs=3)
    assert st["braking_pct"] == pytest.approx(10, abs=1)  # brakes for 100 m of 1000 m
    assert st["coasting_pct"] < 1
    smooth = compare.driving_style(straight_lap(50), [], lead_length=1000)
    assert smooth["throttle_activity"] < st["throttle_activity"]
