"""Download the Tainan public traffic camera catalog."""
import json
import math
import pathlib
import re
import urllib.request
from urllib.parse import urlsplit

url = "https://soa.tainan.gov.tw/Api/Service/Get/e09691fb-cb0c-4204-b58e-910cb60d7a02"
with urllib.request.urlopen(url, timeout=35) as response:
    raw = response.read(8_000_001)
if len(raw) > 8_000_000:
    raise ValueError("Catalog too large")
payload = json.loads(raw)
if not isinstance(payload, dict) or payload.get("success") is False or not isinstance(payload.get("data"), list):
    raise ValueError("Invalid catalog")
rows = {}
for item in payload["data"]:
    try:
        lat, lon = float(item["wgsy"]), float(item["wgsx"])
        link = urlsplit(item["url"])
        name = item["Location"]
        if not (math.isfinite(lat) and math.isfinite(lon) and 22 < lat < 24 and 120 < lon < 122):
            continue
        if link.scheme != "https" or not re.fullmatch(r"trafficvideo\d*\.tainan\.gov\.tw", link.hostname or "") or link.port or link.username or link.password:
            continue
        if not re.fullmatch(r"/[a-fA-F0-9]+", link.path) or not isinstance(name, str) or not name.strip():
            continue
        rows[link.geturl()] = [lat, lon, link.geturl(), name.strip()[:120]]
    except (KeyError, TypeError, ValueError):
        continue
if not rows:
    raise ValueError("Empty catalog; retaining existing data")
pathlib.Path("data/tainan-cameras.json").write_text(json.dumps(sorted(rows.values()), ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
print("Tainan cameras:", len(rows))
