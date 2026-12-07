"""Small client for OpenF1 (https://openf1.org) and MultiViewer circuit data, with a disk cache.

Historical sessions never change, so responses are cached forever once a session has ended.
"""

from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
from collections import deque
from pathlib import Path

import httpx

log = logging.getLogger(__name__)

ROOT = Path(__file__).resolve().parents[1]
CACHE_DIR = ROOT / "cache" / "http"
OPENF1 = "https://api.openf1.org/v1"
MULTIVIEWER = "https://api.multiviewer.app/api/v1"

_client = httpx.Client(timeout=60, headers={"User-Agent": "pacelab/0.1"})

# OpenF1's free tier allows 30 requests/minute per IP and answers 429 with Retry-After: 60.
# Requests queue for a free slot instead of failing, with headroom below the limit, and a 429
# pauses *all* requests for the full Retry-After (early retries count against the limit too).
MIN_INTERVAL_S = 0.5
PER_MINUTE = 24
MAX_WAIT_S = 150  # give up on a single request after this long
_rate_lock = threading.Lock()
_recent: deque[float] = deque()
_blocked_until = 0.0


class RateLimited(RuntimeError):
    pass


def _cache_path(url: str, params: dict) -> Path:
    key = url + "?" + "&".join(f"{k}={params[k]}" for k in sorted(params))
    return CACHE_DIR / f"{hashlib.sha1(key.encode()).hexdigest()}.json"


def _acquire_slot(deadline: float) -> None:
    """Block until a request fits the rate limit, or raise if that would pass the deadline."""
    with _rate_lock:
        while True:
            now = time.monotonic()
            while _recent and now - _recent[0] > 60:
                _recent.popleft()
            wait = _blocked_until - now
            if _recent:
                wait = max(wait, MIN_INTERVAL_S - (now - _recent[-1]))
            if len(_recent) >= PER_MINUTE:
                wait = max(wait, 60 - (now - _recent[0]) + 0.1)
            if wait <= 0:
                _recent.append(now)
                return
            if now + wait > deadline:
                raise RateLimited("OpenF1 allows 30 requests a minute and is busy, try again in a minute")
            time.sleep(min(wait, 1.0))  # re-check often so a lifted block is noticed


def _block_for(r: httpx.Response) -> None:
    global _blocked_until
    try:
        pause = float(r.headers.get("retry-after", "60"))
    except ValueError:
        pause = 60.0
    with _rate_lock:
        _blocked_until = max(_blocked_until, time.monotonic() + pause + 1)
        _recent.clear()  # the server's window restarts after the block
    log.warning("OpenF1 rate limit hit, pausing requests for %.0fs", pause)


_key_locks: dict[str, threading.Lock] = {}
_key_locks_guard = threading.Lock()


def get_json(url: str, params: dict | None = None, cache: bool = True, empty_on_404: bool = True):
    """GET JSON with the disk cache. Identical concurrent requests share one upstream call."""
    params = params or {}
    path = _cache_path(url, params)
    if not cache:
        return _fetch(url, params, path, cache, empty_on_404)
    with _key_locks_guard:
        lock = _key_locks.setdefault(path.name, threading.Lock())
    with lock:  # a second caller waits here, then reads what the first one cached
        if path.exists():
            return json.loads(path.read_text())
        return _fetch(url, params, path, cache, empty_on_404)


def _fetch(url: str, params: dict, path: Path, cache: bool, empty_on_404: bool):

    limited = url.startswith(OPENF1)
    deadline = time.monotonic() + MAX_WAIT_S
    while True:
        if limited:
            _acquire_slot(deadline)
        r = _client.get(url, params=params)
        if r.status_code == 429 and limited:
            _block_for(r)
            continue
        if r.status_code == 404 and empty_on_404:
            data = []  # OpenF1 answers 404 when a filter matches nothing
            break
        r.raise_for_status()
        data = r.json()
        break

    if cache:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data))
    return data


def openf1(endpoint: str, cache: bool = True, **params):
    """GET an OpenF1 endpoint. Keys like 'date>' are passed through as filters."""
    return get_json(f"{OPENF1}/{endpoint}", params, cache=cache)


def circuit(circuit_key: int, year: int) -> dict:
    """Corner markers and map rotation from the MultiViewer API (same data FastF1 uses).

    Falls back to the previous seasons' layout when a year is missing. Returns {} if none is found,
    and the map is then drawn without corner numbers.
    """
    for y in (year, year - 1, year - 2):
        try:
            data = get_json(f"{MULTIVIEWER}/circuits/{circuit_key}/{y}", empty_on_404=False)
        except httpx.HTTPError as e:
            log.info("No circuit info for %s/%s: %s", circuit_key, y, e)
            continue
        if isinstance(data, dict) and isinstance(data.get("corners"), list):
            return data
    log.warning("Circuit info unavailable for circuit %s", circuit_key)
    return {}
