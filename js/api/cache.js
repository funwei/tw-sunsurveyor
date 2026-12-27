// 使用原始座標區分近距離機位。舊版兩位小數的快取不可用來還原精確位置。
function weatherPointKey(lat, lon) {
  return "point:" + lat + "," + lon;
}

function retryDeadline(response) {
  const raw = response.headers.get("Retry-After");
  const now = Date.now();
  const deadline = Number.isFinite(+raw) ? now + 1000 * Number(raw) : Date.parse(raw);
  return Math.max(now + 60000, deadline || 0);
}

const SPOT_WEEK_CACHE_LIMIT = 12;
const SPOT_WEEK_CACHE_TTL = 30 * 60 * 1000;

function freshForecast(w, now=Date.now()) {
  if(!(Number.isFinite(w?._received)&&now>=w._received&&now-w._received<SPOT_WEEK_CACHE_TTL))return false;
  // Normalized IFS snapshots must also cover today's Taiwan calendar day.
  // Other sources and receipt-only metadata retain their existing age rules.
  return w._forecastSchema!==1||!["Open-Meteo","Open-Meteo GFS"].includes(w._source)||hasUsableIfsDay(w,now);
}
const wxCache = new (class extends Map {
  set(k, v) {
    if (v && !v._received) v._received = Date.now();
    return super.set(k, v);
  }
  has(k) {
    return this.get(k) !== undefined;
  }
  get(k) {
    const v = super.get(k);
    return freshForecast(v) ? v : undefined;
  }
})();
const wxInFlight = new Map();
let openMeteoCooldownUntil = 0;

try {
  const savedWx = JSON.parse(localStorage.getItem(STORAGE_KEY_WX_CACHE) || "{}");
  const nowMs = Date.now();
  Object.entries(savedWx).forEach(([k, v]) => {
    if (k.startsWith("point:") && v?.ts === v?.data?._received && validStoredWeather(k,v?.data,nowMs))
      wxCache.set(k, v.data);
  });
} catch (e) {}

function savePersistentCache(storageKey, mapObj, maxEntries = 25) {
  try {
    const entries = Array.from(mapObj.entries()).filter(([k,v])=>storageKey!==STORAGE_KEY_WX_CACHE||validStoredWeather(k,v)).slice(-maxEntries);
    const out = {};
    entries.forEach(([k, v]) => {
      out[k] = storageKey === STORAGE_KEY_WX_CACHE ? { ts: v._received, data: v } : v;
    });
    localStorage.setItem(storageKey, JSON.stringify(out));
  } catch (e) {}
}

const spotWeekCache = new Map();
