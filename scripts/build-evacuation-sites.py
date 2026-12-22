"""Convert GSI's public national designated emergency evacuation CSV to compact WGS84 data."""
import csv
import json
import sys
from pathlib import Path

TYPES = ["flood", "landslide", "storm-surge", "earthquake", "tsunami", "fire", "urban-flood", "volcano"]
sites = []
with open(sys.argv[1], encoding="utf-8-sig", newline="") as source:
    rows = csv.reader(source)
    next(rows)
    for row in rows:
        if len(row) < 16:
            continue
        try:
            lat, lon = float(row[14]), float(row[15])
        except ValueError:
            continue
        if not (20 < lat < 47 and 120 < lon < 155):
            continue
        types = [kind for kind, value in zip(TYPES, row[5:13]) if value.strip() == "1"]
        if types:
            sites.append([row[1], row[3], round(lon, 6), round(lat, 6), types])
Path(sys.argv[2]).write_text(json.dumps(sites, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"{len(sites)} designated emergency evacuation locations")
