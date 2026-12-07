"""Classify a team-radio transcript with keyword rules.

Categories: pit_call (box, pit window), strategy (plan A/B, undercut, stay out), incident
(penalties, flags, safety car), car_issue (damage, power unit, brakes), tyres (grip, wear,
lock-ups, compounds), weather, pace_gap (gaps, lap times, push/manage), morale, other.
"""

from __future__ import annotations

import re

_RULES: list[tuple[str, str]] = [
    ("pit_call", r"\bbox\b|\bpit (this|now|confirm)|pit window|in this lap"),
    ("strategy", r"plan [a-z]\b|undercut|overcut|strat \d|swap|let .* (by|through)|target lap|stay(ing)? out"),
    ("incident", r"penalt|track limits|safety car|\bvsc\b|yellow|red flag|contact|crash|investigat|stewards"),
    ("car_issue", r"damage|problem|issue|power|engine|brake|gearbox|overheat|lost .* (power|drive)|vibration"),
    ("tyres", r"tyre|tire|grip|lock(ing|ed|s)?\b|lock-?up|deg\b|degradation|graining|blister|mediums?|hards?|softs?|inters?|wets?"),
    ("weather", r"rain|wet|dry|drizzle|weather"),
    ("pace_gap", r"\bgap\b|seconds|tenths|push|lift and coast|manage|pace|\bdrs\b|lap time|delta"),
    ("morale", r"get in|yes+|come on|well done|p1|win|unbelievable|what are you doing|f\*+|mate"),
]
_CODE = re.compile(r"plan [a-z]\b|strat \d+|mode \w+|position \d+|multi(function)? \w+", re.I)


def tag_with_keywords(transcript: str, ctx: dict) -> dict:
    text = transcript.lower()
    category = next((cat for cat, pat in _RULES if re.search(pat, text)), "other")
    pit = bool(re.search(_RULES[0][1], text)) and "stay out" not in text
    urgent = pit or category in ("incident", "car_issue") or "now" in text
    return {
        "category": category,
        "summary": transcript[:140] if transcript else "No speech detected.",
        "urgency": "high" if urgent else "low",
        "pit_signal": pit,
        "possible_code_words": sorted({m.group(0) for m in _CODE.finditer(transcript)}),
        "bluff_likelihood": "none",
        "tagger": "keywords",
    }


def tag(transcript: str, ctx: dict) -> dict:
    """Tag one transcript. ctx (driver, lap, tyre...) is accepted for future use."""
    return tag_with_keywords(transcript.strip(), ctx)
