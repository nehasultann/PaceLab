"""Season overview, calendar and driver photos.

- Standings come from OpenF1's official championship endpoints (after the last race).
- Wins, poles, podiums, sprint wins, fastest laps and DNFs are counted from session results.
- "Biggest climber" is Pace Lab's own data pick (most places gained from qualifying position to
  finish). It is not F1's Driver of the Day, which is a fan vote and isn't in any open dataset.
- Photos are freely licensed images from Wikimedia Commons, found through Wikipedia, each with
  its required credit. Drivers without a suitable free photo get none (the UI shows initials).
"""

from __future__ import annotations

import html
import json
import logging
import re
import threading
import time
import unicodedata
from collections import Counter, defaultdict

import httpx
import pandas as pd

from .openf1 import ROOT, openf1

log = logging.getLogger(__name__)

OVERVIEW_DIR = ROOT / "results" / "overview"  # finished seasons are committed, so the page is instant
LIVE_TTL_S = 1800  # the season in progress is refreshed at most every 30 minutes
_live: dict[int, tuple[float, dict]] = {}
_lock = threading.Lock()


def _now() -> pd.Timestamp:
    return pd.Timestamp.now(tz="UTC")


def _done(s: dict) -> bool:
    return pd.Timestamp(s["date_end"]) + pd.Timedelta(hours=3) < _now()


def _pos(v) -> int | None:
    """A finishing position, or None for non-numeric codes such as 'RT', 'DQ' or a missing value."""
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def _display_name(full: str | None) -> str:
    """'Max VERSTAPPEN' -> 'Max Verstappen'."""
    if not full:
        return ""
    return " ".join(w if not w.isupper() else w.capitalize() for w in full.split())


# ---------------------------------------------------------------- season overview


def season_overview(year: int) -> dict:
    path = OVERVIEW_DIR / f"{year}.json"
    if path.exists():
        return json.loads(path.read_text())
    with _lock:
        hit = _live.get(year)
        if hit and time.monotonic() - hit[0] < LIVE_TTL_S:
            return hit[1]
    data = build_overview(year)
    if data["complete"]:
        OVERVIEW_DIR.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, indent=1))
    else:
        with _lock:
            _live[year] = (time.monotonic(), data)
    return data


def build_overview(year: int) -> dict:
    finished_year = year < _now().year
    sessions = openf1("sessions", cache=finished_year, year=year)
    meetings = {m["meeting_key"]: m for m in openf1("meetings", cache=finished_year, year=year)}
    by_meeting: dict[int, dict[str, dict]] = defaultdict(dict)
    for s in sessions:
        if not s.get("is_cancelled"):
            by_meeting[s["meeting_key"]][s["session_name"]] = s
    races_all = sorted((m for m in by_meeting.values() if "Race" in m), key=lambda m: m["Race"]["date_start"])
    done = [m for m in races_all if _done(m["Race"])]

    drivers: dict[int, dict] = {}
    stats: dict[int, Counter] = defaultdict(Counter)
    team_stats: dict[str, Counter] = defaultdict(Counter)
    races = []
    for m in done:
        race = m["Race"]
        key = race["session_key"]
        for d in openf1("drivers", session_key=key):
            drivers[int(d["driver_number"])] = {
                "number": int(d["driver_number"]),
                "code": d.get("name_acronym"),
                "name": _display_name(d.get("full_name")),
                "team": d.get("team_name"),
                "color": f"#{d.get('team_colour') or '888888'}",
            }
        team_of = {n: drivers[n]["team"] for n in drivers}

        result = {int(r["driver_number"]): r for r in openf1("session_result", session_key=key)}
        quali_pos: dict[int, int] = {}
        if "Qualifying" in m and _done(m["Qualifying"]):
            for r in openf1("session_result", session_key=m["Qualifying"]["session_key"]):
                if _pos(r.get("position")):
                    quali_pos[int(r["driver_number"])] = _pos(r["position"])
        sprint_winner = None
        if "Sprint" in m and _done(m["Sprint"]):
            for r in openf1("session_result", session_key=m["Sprint"]["session_key"]):
                if _pos(r.get("position")) == 1:
                    sprint_winner = int(r["driver_number"])
                    stats[sprint_winner]["sprint_wins"] += 1

        pos = {n: _pos(r.get("position")) for n, r in result.items() if _pos(r.get("position"))}
        winner = next((n for n, p in pos.items() if p == 1), None)
        pole = next((n for n, p in quali_pos.items() if p == 1), None)
        for n, p in pos.items():
            if p <= 3:
                stats[n]["podiums"] += 1
                if team_of.get(n):
                    team_stats[team_of[n]]["podiums"] += 1
        for n, r in result.items():
            if r.get("dnf"):
                stats[n]["dnfs"] += 1
        if winner:
            stats[winner]["wins"] += 1
            if team_of.get(winner):
                team_stats[team_of[winner]]["wins"] += 1
        if pole:
            stats[pole]["poles"] += 1
            if team_of.get(pole):
                team_stats[team_of[pole]]["poles"] += 1

        # fastest lap of the race
        fastest = None
        laps = pd.DataFrame(openf1("laps", session_key=key))
        if not laps.empty and "lap_duration" in laps:
            laps = laps.dropna(subset=["lap_duration"])
            if not laps.empty:
                row = laps.loc[laps.lap_duration.idxmin()]
                fastest = {"driver": int(row.driver_number), "time": round(float(row.lap_duration), 3), "lap": int(row.lap_number)}
                stats[fastest["driver"]]["fastest_laps"] += 1

        # biggest climber: most places gained from qualifying to the finish (classified finishers)
        climber = None
        gains = [(quali_pos[n] - p, n) for n, p in pos.items() if n in quali_pos and not result[n].get("dnf")]
        if gains:
            g, n = max(gains)
            if g > 0:
                climber = {"driver": n, "from": quali_pos[n], "to": pos[n], "gained": g}

        info = meetings.get(race["meeting_key"], {})
        races.append({
            "round": len(races) + 1,
            "meeting_key": race["meeting_key"],
            "session_key": key,
            "name": info.get("meeting_name", race.get("circuit_short_name")),
            "circuit": race.get("circuit_short_name"),
            "country": race.get("country_name"),
            "date": race["date_start"][:10],
            "sprint": "Sprint" in m,
            "winner": winner,
            "pole": pole,
            "fastest_lap": fastest,
            "climber": climber,
            "sprint_winner": sprint_winner,
        })

    # official standings after the last race
    drivers_table, teams_table = [], []
    if done:
        last = done[-1]["Race"]["session_key"]
        for r in sorted(openf1("championship_drivers", session_key=last), key=lambda r: _pos(r.get("position_current")) or 99):
            n = int(r["driver_number"])
            d = drivers.get(n, {"number": n, "code": str(n), "name": str(n), "team": None, "color": "#888888"})
            s = stats[n]
            drivers_table.append({**d, "position": r.get("position_current"), "points": r.get("points_current"),
                                  **{k: s[k] for k in ("wins", "podiums", "poles", "sprint_wins", "fastest_laps", "dnfs")}})
        team_colors = {d["team"]: d["color"] for d in drivers.values() if d["team"]}
        for r in sorted(openf1("championship_teams", session_key=last), key=lambda r: _pos(r.get("position_current")) or 99):
            t = r["team_name"]
            s = team_stats[t]
            teams_table.append({"team": t, "color": team_colors.get(t, "#888888"), "position": r.get("position_current"),
                                "points": r.get("points_current"), "wins": s["wins"], "podiums": s["podiums"], "poles": s["poles"]})

    def leaders(key: str, n: int = 5) -> list[dict]:
        rows = sorted((r for r in drivers_table if r.get(key)), key=lambda r: -r[key])[:n]
        return [{"number": r["number"], "code": r["code"], "name": r["name"], "team": r["team"], "color": r["color"], "value": r[key]} for r in rows]

    return {
        "year": year,
        "races_done": len(done),
        "races_total": len(races_all),
        "complete": bool(races_all) and len(done) == len(races_all),
        "drivers": drivers_table,
        "teams": teams_table,
        "records": {k: leaders(k) for k in ("wins", "poles", "podiums", "fastest_laps", "sprint_wins")},
        "races": races,
        "driver_info": {str(n): d for n, d in drivers.items()},
    }


# ---------------------------------------------------------------- calendar


def calendar(year: int) -> dict:
    meetings = openf1("meetings", cache=False, year=year)
    sessions = openf1("sessions", cache=False, year=year)
    by_meeting: dict[int, list] = defaultdict(list)
    for s in sessions:
        by_meeting[s["meeting_key"]].append(s)
    events = []
    for m in sorted(meetings, key=lambda m: m["date_start"]):
        ss = sorted(by_meeting.get(m["meeting_key"], []), key=lambda s: s["date_start"])
        names = {s["session_name"] for s in ss}
        events.append({
            "meeting_key": m["meeting_key"],
            "name": m["meeting_name"],
            "location": m.get("location"),
            "country": m.get("country_name"),
            "circuit": m.get("circuit_short_name"),
            "start": m["date_start"],
            "end": m["date_end"],
            "gmt_offset": m.get("gmt_offset"),
            "testing": "test" in m["meeting_name"].lower(),
            "sprint": "Sprint" in names,
            "cancelled": bool(m.get("is_cancelled")),
            "sessions": [{"name": s["session_name"], "start": s["date_start"], "end": s["date_end"]} for s in ss],
        })
    return {"year": year, "events": events}


# ---------------------------------------------------------------- photos (Wikimedia Commons)

WIKI = "https://en.wikipedia.org/w/api.php"
COMMONS = "https://commons.wikimedia.org/w/api.php"
PHOTOS = ROOT / "results" / "photos.json"
FREE = re.compile(r"^(cc[ -]by|cc[ -]by-sa|cc0|public domain|pd)", re.I)
_wiki = httpx.Client(timeout=30, follow_redirects=True, headers={"User-Agent": "PaceLab/0.1 (open-source F1 data project; https://github.com/nehasultann/PaceLab)"})


def _fold(s: str) -> str:
    return unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()


def _strip_html(s: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", s or "")).strip()


def _same_person(name: str, title: str) -> bool:
    """The article is about this driver: surname and first name match (short forms allowed,
    e.g. Alex for Alexander), and it isn't about a father with the same name ("Sr.")."""
    t = _fold(title)
    parts = [_fold(w) for w in name.split()]
    first, last = parts[0], parts[-1]
    if last not in t or "sr." in t or "senior" in t:
        return False
    words = t.replace("(", " ").replace(")", " ").split()
    return any(w.startswith(first[:4]) or first.startswith(w[:4]) for w in words if len(w) >= 3)


def _commons_file(filename: str) -> dict | None:
    """Thumbnail, licence and credit for a Commons file, or None if it isn't freely licensed."""
    f = _wiki.get(COMMONS, params={
        "action": "query", "format": "json", "titles": f"File:{filename}", "prop": "imageinfo",
        "iiprop": "extmetadata|url", "iiurlwidth": 360,
    }).json()
    info = next(iter(f.get("query", {}).get("pages", {}).values()), {}).get("imageinfo", [{}])[0]
    meta = info.get("extmetadata", {})
    licence = _strip_html(meta.get("LicenseShortName", {}).get("value", ""))
    if not FREE.match(licence) or not info.get("thumburl"):
        return None
    return {
        "url": info["thumburl"],
        "author": _strip_html(meta.get("Artist", {}).get("value", "")) or "Unknown",
        "licence": licence,
        "licence_url": meta.get("LicenseUrl", {}).get("value"),
        "source": info.get("descriptionurl"),
    }


def find_photo(name: str) -> dict | None:
    """A freely licensed photo of a driver, with its credit, or None.

    Looks for the driver's Wikipedia article, then uses its lead image if that is free, or else the
    image on the driver's Wikidata entry (always hosted on Commons). Every file's licence is checked.
    """
    q = _wiki.get(WIKI, params={
        "action": "query", "format": "json", "generator": "search", "gsrsearch": f"{name} racing driver", "gsrlimit": 5,
        "prop": "pageimages|pageprops", "piprop": "name", "pilicense": "free", "ppprop": "wikibase_item",
    }).json()
    pages = sorted(q.get("query", {}).get("pages", {}).values(), key=lambda p: p.get("index", 99))
    page = next((p for p in pages if _same_person(name, p.get("title", ""))), None)
    if not page:
        return None
    candidates = [page.get("pageimage")]
    item = page.get("pageprops", {}).get("wikibase_item")
    if item:
        wd = _wiki.get("https://www.wikidata.org/w/api.php", params={"action": "wbgetclaims", "format": "json", "entity": item, "property": "P18"}).json()
        for claim in wd.get("claims", {}).get("P18", []):
            candidates.append(claim.get("mainsnak", {}).get("datavalue", {}).get("value"))
    for filename in filter(None, candidates):
        found = _commons_file(filename)
        if found:
            return {**found, "article": page["title"]}
    return None


def photos(names: list[str]) -> dict[str, dict | None]:
    """Photos for driver names, cached in results/photos.json (committed with the credits)."""
    cache = json.loads(PHOTOS.read_text()) if PHOTOS.exists() else {}
    changed = False
    for n in names:
        if n and n not in cache:
            try:
                cache[n] = find_photo(n)
            except httpx.HTTPError as e:
                log.warning("Photo lookup failed for %s: %s", n, e)
                continue
            changed = True
            time.sleep(0.3)  # be polite to Wikimedia
    if changed:
        PHOTOS.parent.mkdir(parents=True, exist_ok=True)
        PHOTOS.write_text(json.dumps(cache, indent=1, ensure_ascii=False))
    return {n: cache.get(n) for n in names}
