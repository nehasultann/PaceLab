"""Team radio: find clips on OpenF1, place them on laps, transcribe and tag them."""

from __future__ import annotations

import hashlib
import json
import logging
import threading
from pathlib import Path
from urllib.parse import urlparse

import httpx
import pandas as pd

from . import tagger
from .openf1 import ROOT, openf1

log = logging.getLogger(__name__)

ALLOWED_AUDIO_HOSTS = {"livetiming.formula1.com"}
RADIO_DIR = ROOT / "cache" / "radio"
WHISPER_MODEL = "base.en"

_whisper = None
_whisper_lock = threading.Lock()


# ---------- locating clips ----------


def place_on_lap(when: pd.Timestamp, lap_starts: pd.DataFrame) -> tuple[int | None, float | None]:
    """Lap number a message belongs to and seconds into that lap.

    lap_starts: one driver's laps with columns LapNumber and LapStartDate (UTC), any order.
    A message before the first lap returns (None, None).
    """
    laps = lap_starts.sort_values("LapStartDate")
    before = laps[laps["LapStartDate"] <= when]
    if before.empty:
        return None, None
    row = before.iloc[-1]
    return int(row["LapNumber"]), round((when - row["LapStartDate"]).total_seconds(), 1)


def list_clips(session_key: int, laps: pd.DataFrame, drivers: list[dict]) -> dict:
    """All radio clips of a session, each placed on a lap, with any cached analysis.

    laps: columns driver_number, LapNumber, LapStartDate (UTC).
    """
    items = openf1("team_radio", session_key=session_key)
    abbr_of = {d["driver_number"]: d["name_acronym"] for d in drivers}
    by_number = {int(n): g for n, g in laps.groupby("driver_number")}
    clips = []
    for item in items:
        num = int(item["driver_number"])
        when = pd.Timestamp(item["date"])
        lap, offset = None, None
        if num in by_number:
            lap, offset = place_on_lap(when, by_number[num])
        abbr = abbr_of.get(num)
        clips.append(
            {
                "id": clip_id(item["recording_url"]),
                "url": item["recording_url"],
                "date": item["date"],
                "driver": abbr,
                "driver_number": num,
                "lap": lap,
                "lap_offset_s": offset,
                "analysis": cached_analysis(item["recording_url"]),
            }
        )
    clips.sort(key=lambda c: c["date"])
    return {"session_key": session_key, "clips": clips}


# ---------- analysis ----------


def clip_id(url: str) -> str:
    return hashlib.sha1(url.encode()).hexdigest()[:16]


def _analysis_path(url: str) -> Path:
    return RADIO_DIR / f"{clip_id(url)}.json"


def cached_analysis(url: str) -> dict | None:
    p = _analysis_path(url)
    return json.loads(p.read_text()) if p.exists() else None


def _check_url(url: str) -> None:
    host = urlparse(url).hostname
    if urlparse(url).scheme != "https" or host not in ALLOWED_AUDIO_HOSTS:
        raise ValueError("Only official F1 live-timing audio URLs are allowed")


def _download(url: str) -> Path:
    _check_url(url)
    audio_dir = RADIO_DIR / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)
    path = audio_dir / f"{clip_id(url)}.mp3"
    if not path.exists():
        r = httpx.get(url, timeout=30, follow_redirects=False)
        r.raise_for_status()
        path.write_bytes(r.content)
    return path


def _decode_16k_mono(path: Path):
    """MP3 -> float32 mono 16 kHz samples (what Whisper expects).

    Done here rather than inside faster-whisper because its decoder passes an
    argument newer PyAV releases no longer accept.
    """
    import av
    import numpy as np

    chunks = []
    resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
    with av.open(str(path)) as container:
        for frame in container.decode(audio=0):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):  # flush
            chunks.append(out.to_ndarray().reshape(-1))
    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(chunks).astype(np.float32) / 32768.0


def transcribe(path: Path) -> str:
    """Speech-to-text with faster-whisper (runs locally on CPU)."""
    global _whisper
    try:
        from faster_whisper import WhisperModel
    except ImportError as e:
        raise RuntimeError("faster-whisper is not installed; type a transcript instead") from e
    with _whisper_lock:
        if _whisper is None:
            _whisper = WhisperModel(WHISPER_MODEL, device="cpu", compute_type="int8")
        segments, _ = _whisper.transcribe(
            _decode_16k_mono(path),
            beam_size=5,
            vad_filter=True,
            initial_prompt="Formula 1 team radio. Box box. Plan B. Mediums, hards, softs. Gap, DRS, undercut.",
        )
        return " ".join(s.text.strip() for s in segments).strip()


def analyze(url: str, context: dict, transcript: str | None = None, force: bool = False) -> dict:
    """Transcribe (unless a transcript is given) and tag one clip. Results are cached per clip."""
    _check_url(url)
    if not force and transcript is None:
        hit = cached_analysis(url)
        if hit:
            return hit

    source = "manual"
    if transcript is None:
        transcript = transcribe(_download(url))
        source = f"whisper:{WHISPER_MODEL}"

    tags = tagger.tag(transcript, context)
    result = {"transcript": transcript, "transcript_source": source, **tags}
    RADIO_DIR.mkdir(parents=True, exist_ok=True)
    _analysis_path(url).write_text(json.dumps(result, indent=2))
    return result
