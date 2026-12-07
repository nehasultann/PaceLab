"""Download every completed race weekend (2023 onwards) for the pace backtest.

Each weekend is saved to cache/weekends/<meeting_key>.pkl so model experiments can run offline.
OpenF1's free tier allows ~30 requests a minute, so the first run takes a while; reruns skip
weekends already saved.

    .venv/bin/python scripts/fetch_weekends.py 2023 2024 2025 2026
"""

import logging
import pickle
import sys
import time
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ghostcar import pace_weekend  # noqa: E402
from ghostcar.openf1 import ROOT, openf1  # noqa: E402

OUT = ROOT / "cache" / "weekends"
logging.basicConfig(level=logging.WARNING)


def main(years: list[int]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    now = pd.Timestamp.now(tz="UTC")
    for year in years:
        sessions = openf1("sessions", cache=False, year=year)
        races = [s for s in sessions if s["session_name"] == "Race" and not s.get("is_cancelled")
                 and pd.Timestamp(s["date_end"]) + pace_weekend.FINAL_AFTER < now]
        for s in sorted(races, key=lambda s: s["date_start"]):
            path = OUT / f"{s['meeting_key']}.pkl"
            if path.exists():
                continue
            t0 = time.time()
            try:
                w = pace_weekend.load(s["meeting_key"])
            except Exception as e:  # keep going; report at the end
                print(f"{year} {s['circuit_short_name']}: FAILED {e}", flush=True)
                continue
            path.write_bytes(pickle.dumps(w))
            print(f"{year} {s['circuit_short_name']}: saved in {time.time() - t0:.0f}s", flush=True)


if __name__ == "__main__":
    main([int(y) for y in sys.argv[1:]] or [2023, 2024, 2025, 2026])
