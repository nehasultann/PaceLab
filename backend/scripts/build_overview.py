"""Build season overviews (results/overview/<year>.json) and driver photos (results/photos.json).

Finished seasons are saved for good; the season in progress is never saved (the API refreshes it).

    .venv/bin/python scripts/build_overview.py 2023 2024 2025 2026
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ghostcar import overview  # noqa: E402

for year in [int(y) for y in sys.argv[1:]] or [2023, 2024, 2025, 2026]:
    data = overview.season_overview(year)
    names = [d["name"] for d in data["driver_info"].values()]
    found = overview.photos(names)
    print(f"{year}: {data['races_done']}/{data['races_total']} races, complete={data['complete']}, "
          f"photos {sum(1 for v in found.values() if v)}/{len(names)}", flush=True)
