// 氣象署測站、行政區定位、週預報及時段解析。
let cwaStationsCache = null;
let cwaLastFetchTime = 0;
let stationRefreshTask = null, stationRefreshFailed = false;
const CWA_STATION_CACHE_MS = 300000;
function cwaStationCacheFresh(now=Date.now()){
  return Array.isArray(cwaStationsCache)&&now>=cwaLastFetchTime&&now-cwaLastFetchTime<CWA_STATION_CACHE_MS;
}

// CWA 週預報按縣市取得，依行政界線定位，不以最近的鄉鎮公所代替。
const countyNames =
  "宜蘭縣 桃園市 新竹縣 苗栗縣 彰化縣 南投縣 雲林縣 嘉義縣 屏東縣 台東縣 花蓮縣 澎湖縣 基隆市 新竹市 嘉義市 台北市 高雄市 新北市 台中市 台南市 連江縣 金門縣".split(
    " ",
  );
const twName = (v) =>
  String(v || "")
    .trim()
    .replaceAll("臺", "台");
const twStamp = (ms) => new Date(ms).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false });
const weeks = new Map(),
  districts = new Map(),
  cwaPending = new Map(),
  cwaFailures = new Map();
let boundaryTask,
  cwaRetryAt = 0,
  stationEpoch = 0,
  stationWarning = "";

function decodeTowns(data) {
  const { scale, translate } = data.transform;
  const arcs = data.arcs.map((points) => {
    let x = 0,
      y = 0;
    return points.map(([dx, dy]) => [
      (x += dx) * scale[0] + translate[0],
      (y += dy) * scale[1] + translate[1],
    ]);
  });
  return data.objects.towns.geometries.map((g) => {
    const polys = (g.type === "Polygon" ? [g.arcs] : g.arcs).map((poly) =>
      poly.map((ring) => ring.flatMap((i) => (i < 0 ? arcs[~i].slice().reverse() : arcs[i]))),
    );
    return { county: twName(g.properties.COUNTYNAME), town: twName(g.properties.TOWNNAME), polys };
  });
}
function insideRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i],
      [c, d] = ring[j];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) inside = !inside;
  }
  return inside;
}
async function resolveTown(spot) {
  const key = compareSpotKey(spot);
  if (districts.has(key)) return districts.get(key);
  if (!boundaryTask) {
    if(!isBrowserOnline)throw Error("離線，未下載行政界線");
    boundaryTask = fetch("https://cdn.jsdelivr.net/npm/taiwan-atlas@2021.9.20/towns-10t.json", {
      signal: AbortSignal.timeout(12000),
      referrerPolicy: "no-referrer",
    })
      .then((r) => r.json())
      .then(decodeTowns)
      .catch(() => {
        boundaryTask = null;
        throw Error("行政界線下載失敗");
      });
  }
  const towns = await boundaryTask;
  const matches = towns.filter((t) =>
    t.polys.some((p) => p.reduce((v, r) => v !== insideRing(r, spot.lon, spot.lat), false)),
  );
  const d = matches[0],
    idx = countyNames.indexOf(d?.county);
  if (matches.length !== 1 || idx < 0) throw Error("座標無法確認鄉鎮");
  const result = {
    county: d.county,
    town: d.town,
    id: "F-D0047-" + String(idx * 4 + 3).padStart(3, "0"),
  };
  districts.set(key, result);
  return result;
}

// Ignore missing records without losing valid neighbouring forecast periods.
function cwaForecastRows(rows) {
  return Array.isArray(rows) ? rows.filter(row => row && typeof row === "object") : [];
}

function getCwaElement(location, keys) {
  const elements = cwaForecastRows(location?.WeatherElement || location?.weatherElement);
  // Prefer the specific named field over backward-compatible aliases.
  for (const key of keys) {
    const match = elements.find((e) => (e.ElementName || e.elementName) === key);
    if (match) return match;
  }
}

function nextCwaIssue(ms) {
  const cycle = 21600000,
    offset = 12600000; // 05:30 / 11:30 / 17:30 / 23:30 Asia/Taipei
  return (Math.floor((ms - offset) / cycle) + 1) * cycle + offset;
}
function cwaWeekExpiry(requestedAt, received) {
  const next = nextCwaIssue(received);
  const last = next - 21600000;
  // The open-data update can lag the scheduled bulletin (e.g. 05:30 → 06:14).
  // With no verified issue timestamp, keep an on-demand revalidation window.
  // Do not start any polling or extra background requests.
  const graceEnd = last + 75 * 60000;
  if (requestedAt < last || received < graceEnd)
    return Math.min(next, received + 15 * 60000);
  return Math.min(next, received + 30 * 60000);
}
async function loadCwaWeekForecast(spot, signal, force = false, { keepOtherCounties = false } = {}) {
  if(signal.aborted)return;
  const epoch = stationEpoch;
  const district = await resolveTown(spot);
  if (signal.aborted || epoch !== stationEpoch) return;
  const { id, county, town } = district;
  // Inspecting a map point must not abort the selected camera's forecast.
  if (!keepOtherCounties) {
    for (const [other, job] of cwaPending)
      if (other.startsWith("F-D0047-") && other !== id && other !== MARINE_DATASET) job.controller.abort();
  }
  let entry = weeks.get(id);
  if (force || cwaPending.has(id) || !entry || Date.now() >= entry.expires) {
    const requestedAt = Date.now();
    const list = await fetchCwaDataset(id);
    if (signal.aborted || epoch !== stationEpoch) return;
    const received = Date.now();
    if (!list.some(l => l.county === county && l.locationName === town)) throw Error("縣市或鄉鎮未匹配");
    entry = { list, received, expires: cwaWeekExpiry(requestedAt, received) };
    weeks.set(id, entry);
  }
  if (!entry.list.some((l) => l.county === county && l.locationName === town))
    throw Error("縣市或鄉鎮未匹配");
  return entry;
}

function parseCwaTaiwanTime(value) {
  const raw = String(value || "").trim();
  if (!raw) return NaN;
  const normalized = raw.includes("T") ? raw : raw.replace(" ", "T");
  return Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(normalized) ? normalized : normalized + "+08:00");
}

const CWA_POP12_KEYS = ["12小時降雨機率", "降雨機率"];
// The weekly town product can begin with a shortened 6-hour validity
// interval (e.g. 12:00–18:00) even for its named 12-hour PoP element.
const CWA_POP12_DURATIONS = [6 * 3600000, 12 * 3600000];
function cwaPeriodTimes(location, keys, allowedDurations = null) {
  const elements = keys ? [getCwaElement(location || {}, keys)].filter(Boolean)
    : cwaForecastRows(location?.WeatherElement || location?.weatherElement);
  return elements
    .flatMap((e) => cwaForecastRows(e.Time || e.time))
    .filter((t) => {
      const span =
        parseCwaTaiwanTime(t.EndTime || t.endTime) - parseCwaTaiwanTime(t.StartTime || t.startTime);
      return allowedDurations === null ? span > 0 && span <= 43200000 : allowedDurations.includes(span);
    });
}
function cwaNextWeatherHint(loc, date, minute) {
  if (!Number.isFinite(minute)) return "";
  const selected = parseCwaTaiwanTime(date + "T00:00:00") + minute * 60000;
  const start = t => parseCwaTaiwanTime(t.StartTime || t.startTime);
  const next = cwaPeriodTimes(loc, ["天氣現象"])
    .filter(t => start(t) > selected)
    .sort((a, b) => start(a) - start(b))
    .find(t => cwaValue(loc, ["天氣現象"], t, "Weather") !== "暫無資料");
  if (!next) return "";
  const label = new Date(start(next) + 28800000).toISOString().slice(5, 16).replace("T", " ");
  return " · 下段 " + label + " 起";
}
function getCwaPeriod(location, spot, date, period, keys = null, allowedDurations = null) {
  const times = cwaPeriodTimes(location, keys, allowedDurations);
  const crossings = typeof period === "number" ? null : findDailyCrossing(spot.lat, spot.lon, date, getSunPosition, -0.833);
  const event =
    typeof period === "number" ? { min: period } : period === "dusk" ? crossings.set : crossings.rise;
  if (!event) return null;
  const eventMs = Date.parse(date + "T00:00:00+08:00") + event.min * 60000;
  return (
    times.find((t) => {
      const start = parseCwaTaiwanTime(t.startTime || t.StartTime || "");
      const end = parseCwaTaiwanTime(t.endTime || t.EndTime || "");
      return Number.isFinite(start) && Number.isFinite(end) && eventMs >= start && eventMs < end;
    }) || null
  );
}

function cwaValue(location, keys, slot, field, unit = "", min = -50, max = 60) {
  const el = getCwaElement(location, keys);
  const t = cwaForecastRows(el?.Time || el?.time).find((x) =>
    ["StartTime", "EndTime"].every((k) => {
      const alt = k[0].toLowerCase() + k.slice(1);
      return parseCwaTaiwanTime(x[k] || x[alt]) === parseCwaTaiwanTime(slot[k] || slot[alt]);
    }),
  );
  const values = t?.ElementValue || t?.elementValue;
  const first = Array.isArray(values) ? values[0] : values;
  const raw = first?.[field] ?? first?.value ?? first?.Value;
  const v = String(raw ?? "").trim();
  if (!v || ["-", "--", "-99", "-999", "-9999", "X"].includes(v)) return "暫無資料";
  if (!unit) return escapeHtmlStr(v);
  return /^[+-]?\d+(?:\.\d+)?$/.test(v) && Number.isFinite(+v) && +v >= min && +v <= max ? Number(v) + unit : "暫無資料";
}

function normalizeCwaKey(raw) {
  const s = (raw || "").trim();
  const m = s.match(/(CW[AB]-[A-Za-z0-9-]{20,})/i);
  return m ? m[1] : s;
}

function fetchCwaDataset(id) {
  const pending=cwaPending.get(id);
  // An intentional cancellation must never be joined by a newer county selection.
  // A timeout remains in flight until its failure/cooldown has been registered.
  if(pending&&(!pending.controller.signal.aborted||pending.controller.signal.reason==="timeout"))return pending.promise;
  const controller = new AbortController();
  const promise = requestCwa(id, controller).finally(() => {
    if (cwaPending.get(id)?.controller === controller) cwaPending.delete(id);
  });
  cwaPending.set(id, { controller, promise });
  return promise;
}
async function requestCwa(id, controller) {
  if (!isBrowserOnline) throw Error("離線，未發送 CWA 查詢");
  const key = privateMode ? "" : normalizeCwaKey(cwaApiKey);
  if (!privateMode && !key) throw Error("尚未設定 CWA 授權碼");
  if (Date.now() < cwaRetryAt) throw Error("HTTP 429 限流，請於 " + twStamp(cwaRetryAt) + " 後重試");
  const previous = cwaFailures.get(id);
  if (previous?.until > Date.now()) throw Error(previous.reason);
  const timeout = setTimeout(() => controller.abort("timeout"), 15000);
  try {
    const response = await fetch(
      privateMode ? "/api/cwa/" + encodeURIComponent(id) :
        "https://opendata.cwa.gov.tw/api/v1/rest/datastore/" + id +
        "?Authorization=" + encodeURIComponent(key) + "&format=JSON",
      { signal: controller.signal, cache: "no-store", referrerPolicy: "no-referrer",
        credentials: privateMode ? "same-origin" : "omit", redirect: privateMode ? "error" : "follow" },
    );
    controller.signal.throwIfAborted();
    if (response.status === 429) {
      cwaRetryAt = Math.max(cwaRetryAt, retryDeadline(response));
      throw Error("HTTP 429 限流至 " + twStamp(cwaRetryAt));
    }
    if (!response.ok) {
      // Private relay reports only fixed diagnostic codes, never the upstream body or key.
      const code = privateMode && response.status === 503 ? response.headers?.get("X-CWA-Error") : null;
      if (code === "upstream-auth") throw Error("CWA 上游授權被拒（401／403），請檢查 Worker 的授權碼或資料集權限");
      if (code === "key-config") throw Error("CWA Worker 授權碼未設定或格式不符");
      throw Error(
        "HTTP " + response.status + ([401, 403].includes(response.status) ?
          (privateMode ? " 登入或帳號授權失效，請重開私人網站" : " 授權被拒") :
          (privateMode ? " 私人服務暫無法取得資料" : " 服務錯誤")),
      );
    }
    const json = await response.json();
    controller.signal.throwIfAborted();
    if (String(json?.success) === "false" ||
        [TIDE_DATASET,MARINE_DATASET].includes(id) && !(json?.success===true||json?.success==="true")) throw Error("CWA 拒絕查詢");
    const rec = json?.records,
      groups = rec?.Locations || rec?.locations;
    const list = id === TIDE_DATASET ? normalizeTideDataset(rec) : id===MARINE_DATASET ? normalizeMarineDataset(rec) : id.startsWith("O-")
      ? rec?.Station || rec?.station
      : Array.isArray(groups)
        ? cwaForecastRows(groups).flatMap((g) =>
            cwaForecastRows(g.Location || g.location).map((l) => ({
              ...l,
              county: twName(g.LocationsName || g.locationsName),
              locationName: twName(l.LocationName || l.locationName),
            })),
          )
        : null;
    if (!Array.isArray(list)) throw Error("CWA 格式不符");
    if (!list.length) throw Error("暫無資料");
    cwaFailures.delete(id);
    return list;
  } catch (err) {
    if (controller.signal.aborted && controller.signal.reason !== "timeout") throw Error("已取消");
    const reason = controller.signal.aborted
      ? "連線逾時"
      : err instanceof SyntaxError
        ? "JSON 解析失敗"
        : err instanceof TypeError
          ? "網路或跨域連線失敗"
          : err.message;
    cwaFailures.set(id, { reason, until: Date.now() + 30000 });
    throw Error(reason);
  } finally {
    clearTimeout(timeout);
  }
}

const CWA_OBSERVATION_DATASETS = ["O-A0001-001", "O-A0003-001"];

// REST observation values may be strings or numbers, not arbitrary
// parseFloat-compatible text. Never interpret a missing sentinel as zero.
function cwaObservationNumber(value,min,max) {
  if(typeof value!=="number" && (typeof value!=="string" || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())))return null;
  const n=Number(value);
  return Number.isFinite(n)&&![-99,-999,-9999].includes(n)&&n>=min&&n<=max?n:null;
}
function normalizeCwaStationObservation(st,dataset,now=Date.now()) {
  if(!st||typeof st!=="object"||Array.isArray(st))return null;
  const geo=st.GeoInfo;
  const coords=geo?.Coordinates;
  if(!Array.isArray(coords))return null;
  const wgs=coords.find(c=>typeof c?.CoordinateName==="string"&&c.CoordinateName.trim().toUpperCase()==="WGS84");
  const lat=cwaObservationNumber(wgs?.StationLatitude,-90,90),lon=cwaObservationNumber(wgs?.StationLongitude,-180,180);
  if(lat===null||lon===null)return null;
  const name=typeof st.StationName==="string"?st.StationName.trim():typeof st.StationName?.Name==="string"?st.StationName.Name.trim():"";
  if(!name)return null;
  const rawId=st.StationId??st.StationID;
  const id=typeof rawId==="string"&&/^[A-Za-z0-9]{4,12}$/.test(rawId.trim())?rawId.trim():null;
  const rawTime=st.ObsTime?.DateTime??st.ObsTime?.dateTime;
  const parsed=typeof rawTime==="string"?parseCwaTaiwanTime(rawTime):NaN;
  const obsMs=Number.isFinite(parsed)&&parsed<=now?parsed:null;
  const dateTime=obsMs===null?null:new Date(obsMs+28800000).toISOString().slice(0,19)+"+08:00";
  const wx=st.WeatherElement||{};
  const rain=wx.Now?.Precipitation??wx.Precipitation;
  const rainToken=typeof rain==="string"?rain.trim().toUpperCase():rain;
  const rainValue=rainToken==="T"||rainToken==="-98"||rainToken===-98?rainToken:cwaObservationNumber(rain,0,2000);
  const text=v=>typeof v==="string"&&v.trim()?v.trim():null;
  return {
    StationName:name,StationId:id,
    GeoInfo:{StationAltitude:cwaObservationNumber(geo.StationAltitude,-100,5000),
      Coordinates:[{CoordinateName:"WGS84",StationLatitude:lat,StationLongitude:lon}]},
    ObsTime:{DateTime:dateTime},
    WeatherElement:{
      AirTemperature:cwaObservationNumber(wx.AirTemperature,-50,60),
      RelativeHumidity:cwaObservationNumber(wx.RelativeHumidity,0,100),
      WindSpeed:cwaObservationNumber(wx.WindSpeed,0,200),
      WindDirection:cwaObservationNumber(wx.WindDirection,0,360),
      Weather:text(wx.Weather),VisibilityDescription:text(wx.VisibilityDescription),
      Now:{Precipitation:rainValue}
    },
    _dataset:dataset,_obsMs:obsMs
  };
}

// Combine both reports without mixing values from different observation
// times. Keep the later observation; at equal timestamps prefer A0003
// (the synoptic dataset has additional weather/visibility fields).
function inspectCwaStationReports(results,now=Date.now()) {
  const unique=new Map(),sources=[];
  for(const [i,dataset] of CWA_OBSERVATION_DATASETS.entries()){
    const result=results?.[i], records=result?.status==="fulfilled"?result.value:null;
    const rows=Array.isArray(records)?records.map(raw=>normalizeCwaStationObservation(raw,dataset,now)).filter(Boolean):[];
    sources.push({dataset,count:rows.length,warning:rows.length?"":result?.status==="rejected"?
      String(result.reason?.message||"連線失敗"):"無有效測站格式"});
    for(const st of rows){
      const {StationLatitude:lat,StationLongitude:lon}=st.GeoInfo.Coordinates[0];
      const key=st.StationId?"id:"+st.StationId:"unverified:"+st.StationName+"@"+lat+","+lon;
      const previous=unique.get(key);
      if(!previous||(st._obsMs??-Infinity)>(previous._obsMs??-Infinity)||
         ((st._obsMs??-Infinity)===(previous._obsMs??-Infinity)&&dataset==="O-A0003-001"&&previous._dataset!==dataset))unique.set(key,st);
    }
  }
  return {stations:[...unique.values()],sources};
}
function combineCwaStationReports(results,now=Date.now()){
  return inspectCwaStationReports(results,now).stations;
}

function cwaObservationAgeText(st,now=Date.now()) {
  if(!Number.isFinite(st?._obsMs)||st._obsMs>now)return "觀測時間待確認";
  const age=(now-st._obsMs)/60000;
  return "距今 "+Math.floor(age)+" 分鐘"+(age>60?"（觀測過期）":age>30?"（觀測延遲）":"");
}

async function loadStationReports() {
  return Promise.allSettled(CWA_OBSERVATION_DATASETS.map(fetchCwaDataset));
}
