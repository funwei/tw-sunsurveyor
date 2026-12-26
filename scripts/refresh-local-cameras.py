"""Refresh publicly listed Taichung traffic camera source pages (no credentials)."""
import json
import math
import pathlib
import urllib.request
from urllib.parse import urlsplit

URL = "https://newdatacenter.taichung.gov.tw/api/v1/no-auth/resource.download?rid=6c9f5fd5-d74c-4450-9339-1a00e6cda2e6"
with urllib.request.urlopen(URL, timeout=35) as response:
    raw = response.read(8_000_001)
if len(raw) > 8_000_000:
    raise ValueError("Catalog too large")
rows = json.loads(raw)
if not isinstance(rows, list):
    raise ValueError("Invalid catalog")
result = {}
for row in rows:
    if not isinstance(row, dict):
        continue
    try:
        lat, lon = float(row["py"]), float(row["px"])
        url = urlsplit(row["url"])
        if not (math.isfinite(lat) and math.isfinite(lon) and 23 < lat < 25 and 120 < lon < 122):
            continue
        if url.scheme != "https" or url.hostname != "motoretag.taichung.gov.tw" or url.port or url.username or url.password or url.path != "/ATIS_TCC/Device/Showcctv":
            continue
        if not isinstance(row.get("roadsection"), str) or not row["roadsection"].strip():
            continue
        result[url.geturl()] = [lat, lon, url.geturl(), row["roadsection"].split(",")[0][:120], "臺中市", "臺中市政府交通局"]
    except (KeyError, ValueError, TypeError):
        continue
if not result:
    raise ValueError("Empty catalog; preserve previous file")
pathlib.Path("data/local-cameras.json").write_text(json.dumps(sorted(result.values()), ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
print("Taichung source pages:", len(result))
