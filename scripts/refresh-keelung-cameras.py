"""Refresh Keelung's public CCTV catalog."""
import csv
import io
import json
import math
import pathlib
import urllib.request
from urllib.parse import urlsplit

url = "https://www.klcg.gov.tw/wSite/public/Attachment/016/f1728008895657.csv"
with urllib.request.urlopen(url, timeout=35) as response:
    raw = response.read(8_000_001)
if len(raw) > 8_000_000:
    raise ValueError("Catalog too large")
rows = {}
for row in csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))):
    try:
        lat, lon = float(row["PositionLat"]), float(row["PositionLon"])
        link = urlsplit(row["VideoStreamURL"])
        name = row["SurveillanceDescription"] or row["RoadName"]
        if not (math.isfinite(lat) and math.isfinite(lon) and 24 < lat < 26 and 121 < lon < 122):
            continue
        if link.scheme != "https" or link.hostname != "cctv.klcg.gov.tw" or link.port not in (None,443) or link.username or link.password:
            continue
        if not name or len(link.path) < 2:
            continue
        source = "https://cctv.klcg.gov.tw" + link.path
        rows[source] = [lat,lon,source,name[:120]]
    except (KeyError,ValueError,TypeError):
        continue
if not rows:
    raise ValueError("Empty catalog; retaining previous data")
pathlib.Path("data/keelung-cameras.json").write_text(json.dumps(sorted(rows.values()),ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
print("Keelung cameras:",len(rows))
