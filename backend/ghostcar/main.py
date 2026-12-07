"""HTTP API for Pace Lab.

Run:  uvicorn ghostcar.main:app --reload --port 8000
"""

from __future__ import annotations

import logging

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from . import f1data, overview, pace_weekend, radio
from .openf1 import ROOT

logging.basicConfig(level=logging.INFO)

app = FastAPI(title="Pace Lab API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_methods=["*"],
    allow_headers=["*"],
)


async def _call(fn, *args):
    try:
        return await run_in_threadpool(fn, *args)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=str(e)) from e
    except httpx.HTTPError as e:
        logging.getLogger(__name__).warning("Upstream error: %s", e)
        raise HTTPException(status_code=502, detail="The F1 data service did not respond, try again shortly") from e


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/events/{year}")
async def events(year: int):
    return await _call(f1data.events, year)


@app.get("/api/session/{session_key}")
async def session(session_key: int):
    return await _call(f1data.session_summary, session_key)


@app.get("/api/compare/{session_key}")
async def compare(session_key: int, a: str, b: str, lap_a: str = "fastest", lap_b: str = "fastest", session_b: int | None = None):
    """Compare two laps; pass session_b to take car B from another session at the same circuit."""
    return await _call(f1data.comparison, session_key, a, lap_a, b, lap_b, session_b)


@app.get("/api/grid/{session_key}")
async def grid(session_key: int, drivers: str):
    """Fastest laps of 2-6 drivers (comma-separated codes) for the grid battle."""
    return await _call(f1data.grid, session_key, [d.strip() for d in drivers.split(",") if d.strip()])


@app.get("/api/radio/{session_key}")
async def radio_clips(session_key: int):
    _, laps, drivers = await _call(f1data.lap_starts, session_key)
    return await _call(radio.list_clips, session_key, laps, drivers)


class AnalyzeRequest(BaseModel):
    url: str
    driver: str | None = None
    lap: int | None = None
    event: str | None = None
    session: str | None = None
    compound: str | None = None
    transcript: str | None = None  # skip speech-to-text and use this text
    force: bool = False


@app.post("/api/radio/analyze")
async def analyze(req: AnalyzeRequest):
    ctx = {"event": req.event, "session": req.session, "driver": req.driver, "lap": req.lap, "tyre": req.compound}
    return await _call(radio.analyze, req.url, ctx, req.transcript, req.force)



class ClientLog(BaseModel):
    kind: str
    msg: str
    url: str | None = None


@app.post("/api/client-log")
async def client_log(entry: ClientLog):
    """Errors reported by the browser (failed scripts or styles, uncaught errors), for diagnosis."""
    logging.getLogger("client").warning("[%s] %s (page %s)", entry.kind[:20], entry.msg[:500], (entry.url or "")[:200])
    return {"ok": True}


BACKTEST = ROOT / "results" / "backtest.json"


def _pace_settings() -> dict:
    """Settings chosen by the backtests (scripts/backtest.py, scripts/prequali.py), on 2023-2024 only.

    The long-run model uses the setting that predicted race pace best on its own; the final
    prediction uses the chosen qualifying weight (after qualifying) or practice weight (before)."""
    import json

    cfg = {"fuel_s_per_lap": 0.0, "tolerance": 0.03, "min_laps": 8, "driver_ridge": 2.0, "quali_weight": 1.0, "practice_weight": 0.75}
    if BACKTEST.exists():
        b = json.loads(BACKTEST.read_text())
        cfg |= b["long_run_setting"] | {"quali_weight": b["chosen"]["quali_weight"]}
    pre = ROOT / "results" / "prequali.json"
    if pre.exists():
        cfg["practice_weight"] = json.loads(pre.read_text())["chosen_practice_weight"]
    return cfg


@app.get("/api/pace/backtest")
async def pace_backtest():
    """How accurate the race pace predictor has been on past seasons."""
    import json

    if not BACKTEST.exists():
        raise HTTPException(status_code=404, detail="The backtest hasn't been run yet (scripts/backtest.py).")
    out = json.loads(BACKTEST.read_text())
    for name in ("movers", "prequali"):
        extra = ROOT / "results" / f"{name}.json"
        if extra.exists():
            out[name] = json.loads(extra.read_text())
    return out


@app.get("/api/pace/season")
async def pace_season():
    """Next-season outlook: expected team order from late-season race pace, with its validation."""
    import json

    path = ROOT / "results" / "season_forecast.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="The season outlook hasn't been computed yet (scripts/season_forecast.py).")
    return json.loads(path.read_text())


@app.get("/api/pace/{meeting_key}")
async def pace_prediction(meeting_key: int):
    """Race pace prediction for a weekend from its practice long runs (and qualifying, once run)."""
    cfg = _pace_settings()
    weekend = await _call(pace_weekend.load, meeting_key)
    return await _call(
        pace_weekend.predict, weekend, cfg["fuel_s_per_lap"], cfg["quali_weight"], cfg["tolerance"], True,
        cfg["min_laps"], cfg["driver_ridge"], cfg["practice_weight"],
    )


# ---------------------------------------------------------------- season overview


@app.get("/api/overview/{year}")
async def season_overview(year: int):
    """Standings, records and race-by-race results for a season."""
    return await _call(overview.season_overview, year)


@app.get("/api/calendar/{year}")
async def calendar(year: int):
    """A season's calendar with every session."""
    return await _call(overview.calendar, year)


@app.get("/api/photos")
async def photos(names: str):
    """Freely licensed driver photos from Wikimedia Commons, with credits (comma-separated names)."""
    return await _call(overview.photos, [n.strip() for n in names.split(",") if n.strip()][:40])


@app.get("/api/regulations")
async def regulations():
    """Measured effect of the latest regulation change (pole times and top speeds per circuit)."""
    import json

    path = ROOT / "results" / "regulations.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Not computed yet (scripts/regulations.py).")
    return json.loads(path.read_text())
