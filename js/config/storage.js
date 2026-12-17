import { STORAGE_KEYS, TAIWAN_SPOTS, DEFAULT_TARGET } from "./constants.js";

export function loadLastState() {
  const fallback = {
    location: { ...TAIWAN_SPOTS[0], source: "spot" },
    target: { ...DEFAULT_TARGET },
    camera: { az: TAIWAN_SPOTS[0].az, focal: TAIWAN_SPOTS[0].focal }
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEYS.LAST_STATE);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return {
      location: {
        name: parsed?.location?.name || fallback.location.name,
        lat: Number.isFinite(parsed?.location?.lat) ? parsed.location.lat : fallback.location.lat,
        lon: Number.isFinite(parsed?.location?.lon) ? parsed.location.lon : fallback.location.lon,
        elev: Number.isFinite(parsed?.location?.elev) ? parsed.location.elev : fallback.location.elev,
        source: parsed?.location?.source || "manual"
      },
      target: {
        lat: Number.isFinite(parsed?.target?.lat) ? parsed.target.lat : fallback.target.lat,
        lon: Number.isFinite(parsed?.target?.lon) ? parsed.target.lon : fallback.target.lon,
        elev: Number.isFinite(parsed?.target?.elev) ? parsed.target.elev : fallback.target.elev
      },
      camera: {
        az: Number.isFinite(parsed?.camera?.az) ? parsed.camera.az : fallback.camera.az,
        focal: String(parsed?.camera?.focal || fallback.camera.focal)
      }
    };
  } catch {
    return fallback;
  }
}

export function saveLastState(state) {
  try {
    localStorage.setItem(
      STORAGE_KEYS.LAST_STATE,
      JSON.stringify({
        location: state.location,
        target: state.target,
        camera: state.camera
      })
    );
  } catch {}
}
