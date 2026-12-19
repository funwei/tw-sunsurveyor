
const STORAGE_KEY_LAST_STATE = "tw_sunsurveyor_last_state_v2";
const STORAGE_KEY_CUSTOM_SPOTS = "tw_sunsurveyor_pro_spots_v1";
const STORAGE_KEY_CWA_API = "tw_sunsurveyor_cwa_apikey_v1";
const STORAGE_KEY_WX_CACHE = "tw_sunsurveyor_wx_cache_v3";
const STORAGE_KEY_DEM_CACHE = "tw_sunsurveyor_dem_cache_v1";
const STORAGE_KEY_LAYERS = "tw_sunsurveyor_layer_prefs_v1";

let isBrowserOnline = (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean") ? navigator.onLine : true;


let customSpots = [];
try {
  const raw = localStorage.getItem(STORAGE_KEY_CUSTOM_SPOTS);
  if (raw) customSpots = JSON.parse(raw) || [];
} catch (e) { customSpots = []; }

// This marker is added only by the isolated private Worker build.
const privateMode = typeof document !== "undefined" && typeof document.querySelector === "function" &&
  Boolean(document.querySelector('meta[name="tw-private-mode"][content="1"]'));
let cwaApiKey = "";
if(!privateMode)try { cwaApiKey = localStorage.getItem(STORAGE_KEY_CWA_API) || ""; } catch (e) {}
function cwaAvailable(){return privateMode || Boolean(cwaApiKey)}

let layerPrefs = {
  fov: true,
  target: true,
  sunrise: true,
  sunset: true,
  sun: true,
  moon: true,
  milkyway: false,
  wind: true,
  spots: true,
  cctv: false,
  defaultsVersion: 0
};
try {
  const savedPrefs = JSON.parse(localStorage.getItem(STORAGE_KEY_LAYERS) || "null");
  if (savedPrefs && typeof savedPrefs === "object") {
    layerPrefs = { ...layerPrefs, ...savedPrefs };
  }
} catch (e) {}
if (layerPrefs.defaultsVersion !== 2) {
  Object.assign(layerPrefs, { fov: false, target: false, sunrise: true, sunset: true, sun: true, moon: false, milkyway: false, wind: false, spots: false, cctv: false, defaultsVersion: 2 });
  try { localStorage.setItem(STORAGE_KEY_LAYERS, JSON.stringify(layerPrefs)); } catch (e) {}
}

function saveLayerPrefs() {
  try { localStorage.setItem(STORAGE_KEY_LAYERS, JSON.stringify(layerPrefs)); } catch (e) {}
}

let astroThemeMode = "day";
let radarFilterMode = "fire";
let spotRadarScores = [];

function persistCustomSpots() {
  try { localStorage.setItem(STORAGE_KEY_CUSTOM_SPOTS, JSON.stringify(customSpots)); } catch (e) {}
}

