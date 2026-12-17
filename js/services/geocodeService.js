import { TAIWAN_SPOTS } from "../config/constants.js";
import { fetchJsonWithTimeout, fetchPointElevation } from "./http.js";

export async function searchPlaces(rawQuery) {
  const q = (rawQuery || "").trim();
  if (!q) return [];

  const coordMatch = q.match(/(-?\d+\.\d+)\s*[,，\s]\s*(-?\d+\.\d+)/);
  if (coordMatch) {
    const lat = parseFloat(coordMatch[1]);
    const lon = parseFloat(coordMatch[2]);
    if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
      const elev = await fetchPointElevation(lat, lon);
      return [{
        tag: "座標",
        title: `自訂座標 (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
        sub: `海拔約 ${elev}m`,
        lat, lon, elev, az: null
      }];
    }
  }

  const qLower = q.toLowerCase();
  const hits = TAIWAN_SPOTS
    .filter((s) => s.name.toLowerCase().includes(qLower))
    .map((s) => ({
      tag: "機位",
      title: s.name,
      sub: `${s.lat.toFixed(4)}°N, ${s.lon.toFixed(4)}°E ｜ 海拔 ${s.elev}m`,
      lat: s.lat, lon: s.lon, elev: s.elev, az: s.az
    }));

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=6&countrycodes=tw&q=${encodeURIComponent(q)}`;
    const arr = await fetchJsonWithTimeout(url, 4500, { headers: { "Accept-Language": "zh-TW" } });
    if (Array.isArray(arr)) {
      arr.forEach((item) => {
        const lat = parseFloat(item.lat);
        const lon = parseFloat(item.lon);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          const parts = (item.display_name || "").split(",").map((p) => p.trim()).filter(Boolean);
          hits.push({
            tag: "地標",
            title: item.name || parts[0] || q,
            sub: `${parts.slice(0, 4).join(" / ")} (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
            lat, lon, elev: null, az: null
          });
        }
      });
    }
  } catch {}

  return hits;
}
