// 機位與光路的模式預報、限流與備援。
// 氣膠（CAMS 模式，Open-Meteo 空氣品質 API）為可選欄位：取得失敗時不影響主預報。
const AEROSOL_API = "https://air-quality-api.open-meteo.com/v1/air-quality";
// Pure: copies AOD and PM2.5 onto the forecast time axis; missing hours stay null.
function alignAerosolToHourly(hourly, json) {
  const times = json?.hourly?.time, aod = json?.hourly?.aerosol_optical_depth, pm = json?.hourly?.pm2_5;
  if (!Array.isArray(hourly?.time) || !Array.isArray(times)) return false;
  const index = new Map(times.map((t, i) => [t, i]));
  const pick = (values) => hourly.time.map(t => {
    const i = index.get(t);
    return i === undefined || !Number.isFinite(values?.[i]) ? null : values[i];
  });
  hourly.aerosol_optical_depth = pick(aod);
  hourly.pm2_5 = pick(pm);
  return true;
}
// Best effort: never throws, never touches the Open-Meteo cooldown used by the main forecast.
async function attachAerosolToHourly(hourly, lat, lon) {
  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 5000);
    const url = `${AEROSOL_API}?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&hourly=aerosol_optical_depth,pm2_5&forecast_days=7&timezone=Asia%2FTaipei`;
    const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
    clearTimeout(tid);
    if (!response.ok) return false;
    return alignAerosolToHourly(hourly, await response.json());
  } catch {
    return false;
  }
}
async function loadCompareOpenMeteo(spot, force = false, signal) {
  const key = compareSpotKey(spot);
  const cached = spotWeekCache.get(key);
  if (!force && cached && freshForecast(cached.hourly) && cached.receivedAt===cached.hourly._received) return cached;
  const vars =
    "temperature_2m,relative_humidity_2m,dew_point_2m,precipitation_probability,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,wind_speed_10m,wind_direction_10m,weather_code,wind_gusts_10m,precipitation";
  const url =
    "https://api.open-meteo.com/v1/forecast?latitude=" +
    spot.lat.toFixed(4) +
    "&longitude=" +
    spot.lon.toFixed(4) +
    "&hourly=" +
    vars +
    "&forecast_days=7&timezone=Asia%2FTaipei&models=ecmwf_ifs&temperature_unit=celsius&wind_speed_unit=kmh&precipitation_unit=mm";
  const json = await safeOpenMeteoFetch(url, 10000, signal);
  signal?.throwIfAborted();
  const hourly=normalizeOpenMeteo(json,spot.lat,spot.lon);
  // Aerosol is optional and must not delay the forecast; refresh the view when it arrives.
  attachAerosolToHourly(hourly,spot.lat,spot.lon).then(ok=>{if(ok&&typeof updateAll==="function")updateAll(false)});
  const result = {hourly,receivedAt:hourly._received,latitude:json.latitude,longitude:json.longitude,timezone:json.timezone};
  spotWeekCache.delete(key);
  spotWeekCache.set(key, result);
  while (spotWeekCache.size > SPOT_WEEK_CACHE_LIMIT)
    spotWeekCache.delete(spotWeekCache.keys().next().value);
  return result;
}

// Store only the deadline. Reloading or opening a second tab must not reset Retry-After.
const OPEN_METEO_RETRY_KEY = "tw-sunsurveyor:open-meteo:retry-until";
const MET_NORWAY_RETRY_KEY = "tw-sunsurveyor:met-norway:retry-until";
let metNorwayCooldownUntil = 0;
const openMeteoPending = new Map();
function syncForecastCooldown(key, current, deadline = 0) {
  let saved = 0;
  try {
    const value = Number(localStorage.getItem(key));
    if (Number.isSafeInteger(value)) saved = value;
  } catch {}
  const until = Math.max(current, saved, deadline);
  if (deadline && until > saved) {
    try { localStorage.setItem(key, String(until)); } catch {}
  }
  return until;
}

function syncOpenMeteoCooldown(deadline = 0) {
  openMeteoCooldownUntil = syncForecastCooldown(OPEN_METEO_RETRY_KEY, openMeteoCooldownUntil, deadline);
  return openMeteoCooldownUntil;
}

async function safeOpenMeteoFetch(url, timeoutMs = 7000, signal) {
  if (!isBrowserOnline) throw Error("離線，未發送請求");
  if (Date.now() < syncOpenMeteoCooldown())
    throw Object.assign(Error("Open-Meteo 限流冷卻中"), {status: 429});
  // A caller with its own cancellation signal must not cancel someone else's request.
  if (signal) return requestOpenMeteo(url, timeoutMs, signal);
  // A rolling forecast started yesterday cannot supply today's new last day.
  const day = String(url).includes("forecast_days=")
    ? new Date(Date.now() + 28800000).toISOString().slice(0, 10) : "";
  const key = day + ":" + timeoutMs + ":" + url;
  if (openMeteoPending.has(key)) return openMeteoPending.get(key);
  const pending = requestOpenMeteo(url, timeoutMs);
  openMeteoPending.set(key, pending);
  try { return await pending; }
  finally { openMeteoPending.delete(key); }
}

async function requestOpenMeteo(url, timeoutMs, signal) {
  const controller = new AbortController();
  if (signal?.aborted) throw Error("已取消");
  const abort=()=>controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });

    if (res.status === 429) {
      syncOpenMeteoCooldown(retryDeadline(res));
      throw Object.assign(Error("HTTP 429 請求過頻"), {status: 429});
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(tid);
    signal?.removeEventListener("abort",abort);
  }
}

async function fetchMetNorwayHourly(lat, lon) {
  const url = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`;
  if (!isBrowserOnline) throw Error("離線，未發送請求");
  // A throttled fallback must not block the primary service from recovering.
  metNorwayCooldownUntil = syncForecastCooldown(MET_NORWAY_RETRY_KEY, metNorwayCooldownUntil);
  if (Date.now() < metNorwayCooldownUntil)
    throw Object.assign(Error("MET Norway 限流冷卻中"), {status: 429});
  // Fallback must also have a deadline; an unavailable model cannot hang the UI.
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),7500);
  let json;
  try {
    const res=await fetch(url,{signal:controller.signal});
    if (res.status === 429) {
      metNorwayCooldownUntil = syncForecastCooldown(MET_NORWAY_RETRY_KEY, metNorwayCooldownUntil, retryDeadline(res));
      throw Object.assign(Error("MET Norway HTTP 429"), {status: 429});
    }
    if(!res.ok)throw Error(`MET Norway HTTP ${res.status}`);
    json=await res.json();
  } catch(error) {
    if(controller.signal.aborted)throw Error("MET Norway 連線逾時");
    throw error;
  } finally {clearTimeout(timer)}
  const ts=json?.properties?.timeseries;
  if(!Array.isArray(ts)||!ts.length||ts.length>240)throw Error("MET Norway 暫無資料");
  const out = {
    _source: "MET Norway",
    _model: "MET Norway",
    time: [],
    temperature_2m: [],
    relative_humidity_2m: [],
    dew_point_2m: [],
    precipitation_probability: [],
    cloud_cover: [],
    cloud_cover_low: [],
    cloud_cover_mid: [],
    cloud_cover_high: [],
    visibility: [],
    wind_speed_10m: [],
    wind_direction_10m: [],
  };
  for (const item of ts) {
    const stamp=Date.parse(item?.time);
    if(!Number.isFinite(stamp)||typeof item.time!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:00:00Z$/.test(item.time)||new Date(stamp).toISOString().slice(0,19)!==item.time.slice(0,19))continue;
    const tw = new Date(stamp + 8 * 3600000);
    const iso = `${tw.getUTCFullYear()}-${String(tw.getUTCMonth() + 1).padStart(2, "0")}-${String(tw.getUTCDate()).padStart(2, "0")}T${String(tw.getUTCHours()).padStart(2, "0")}:00`;
    const inst = item.data?.instant?.details || {};
    const next1 = item.data?.next_1_hours?.details || {};
    const t = forecastValue("temperature_2m",inst.air_temperature);
    const rh = forecastValue("relative_humidity_2m",inst.relative_humidity);
    const cc = forecastValue("cloud_cover",inst.cloud_area_fraction);
    out.time.push(iso);
    out.temperature_2m.push(t);
    out.relative_humidity_2m.push(rh);
    out.dew_point_2m.push(
      Number.isFinite(t) && Number.isFinite(rh) ? Number((t - (100 - rh) / 5.0).toFixed(1)) : null,
    );
    out.precipitation_probability.push(
      Number.isFinite(next1.probability_of_precipitation) ? next1.probability_of_precipitation : null,
    );
    out.cloud_cover.push(cc);
    // MET Norway compact response does not provide reliable low/mid/high cloud layers here.
    out.cloud_cover_low.push(null);
    out.cloud_cover_mid.push(null);
    out.cloud_cover_high.push(null);
    out.visibility.push(null);
    out.wind_speed_10m.push(
      Number.isFinite(inst.wind_speed) ? Number((inst.wind_speed * 3.6).toFixed(1)) : null,
    );
    out.wind_direction_10m.push(
      Number.isFinite(inst.wind_from_direction) ? inst.wind_from_direction : null,
    );
  }
  if(!out.time.length)throw Error("MET Norway 暫無有效預報");
  // Bound the sample array; preserve sparse long-range values without interpolation.
  const fields=forecastSeries(Object.fromEntries(Object.entries(out).map(([k,v])=>[k,Array.isArray(v)?v.slice(0,168):v])),null,false);
  const received=Date.now();
  if(!hasRecentMetForecast(fields.time,received))throw Error("MET Norway 未包含近期預報");
  return {...fields,_source:"MET Norway",_model:"MET Norway",_received:received,_forecastSchema:1,_requestLat:lat,_requestLon:lon,_daily:null};
}

// A fresh receipt does not guarantee the selected hour exists (particularly
// in sparse MET Norway forecasts). Only exact validated samples count.
function hasForecastHour(w, targetHour) {
  const i=w?.time?.indexOf(targetHour)??-1;
  return i>=0&&Object.keys(FORECAST_FIELDS).some(k=>forecastValue(k,w[k]?.[i])!==null);
}
const missingHourAttempts=new Map();
function canRetryMissingHour(key,w,targetHour,now=Date.now()) {
  if(!w||!targetHour||hasForecastHour(w,targetHour)||!isBrowserOnline||now<openMeteoCooldownUntil)return false;
  const target=weatherLocalStamp(targetHour);
  const today=Date.parse(new Date(now+28800000).toISOString().slice(0,10)+"T00:00Z");
  // Do not query for dates outside the seven-day forecast, or repeatedly
  // query when a model genuinely does not publish that hour.
  return target!==null&&target>=today&&target<today+7*86400000&&
    (!missingHourAttempts.has(key)||now-missingHourAttempts.get(key)>=SPOT_WEEK_CACHE_TTL);
}
async function fetchHourlyWithFallback(lat, lon, {force=false,targetHour=null}={}) {
  const cacheKey = weatherPointKey(lat, lon);
  const cached=wxCache.get(cacheKey);
  if (!isBrowserOnline&&cached) return cached;
  if (!isBrowserOnline) throw Error("離線，沒有有效快取");
  if (wxInFlight.has(cacheKey)) return wxInFlight.get(cacheKey);
  const retryMissing=!force&&canRetryMissingHour(cacheKey,cached,targetHour);
  if (!force&&cached&&!retryMissing) return cached;
  if (retryMissing) {
    missingHourAttempts.delete(cacheKey);
    missingHourAttempts.set(cacheKey,Date.now());
    while(missingHourAttempts.size>100)missingHourAttempts.delete(missingHourAttempts.keys().next().value);
  }
  const reqPromise = (async () => {
    try {
      try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&hourly=temperature_2m,relative_humidity_2m,dew_point_2m,precipitation_probability,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,wind_speed_10m,wind_direction_10m,weather_code,wind_gusts_10m,precipitation&daily=weather_code&forecast_days=7&timezone=Asia%2FTaipei&models=ecmwf_ifs&temperature_unit=celsius&wind_speed_unit=kmh&precipitation_unit=mm`;
        const json = await safeOpenMeteoFetch(url, 7500);
        const hourly=normalizeOpenMeteo(json,lat,lon);
        // Optional and non-blocking: the forecast is cached now; aerosol fills in when it arrives.
        attachAerosolToHourly(hourly,lat,lon).then(ok=>{if(ok&&typeof updateAll==="function")updateAll(false)});
        wxCache.set(cacheKey,hourly);
        savePersistentCache(STORAGE_KEY_WX_CACHE,wxCache,25);
        return hourly;
      } catch (error) {
        // A failed refresh must not replace a still-valid IFS forecast with
        // MET compact data that lacks the cloud layers and visibility needed
        // for photography. Keep the original receipt time and report failure.
        const previous = wxCache.get(cacheKey);
        if (retryMissing) throw Error("指定整點補查失敗，保留原有效預報");
        if (previous?._source === "Open-Meteo")
          throw Error("Open-Meteo 更新失敗，保留原有效預報");
      }
      const metHourly = await fetchMetNorwayHourly(lat, lon);
      wxCache.set(cacheKey, metHourly);
      savePersistentCache(STORAGE_KEY_WX_CACHE, wxCache, 25);
      return metHourly;
    } finally {
      wxInFlight.delete(cacheKey);
    }
  })();
  wxInFlight.set(cacheKey, reqPromise);
  return reqPromise;
}

// Cache the actual sunrise/sunset bearings by location AND date, independently
// of the map's target and its daily astronomy state. No guessed east/west azimuth.
let remoteProbeSunCache=null;
function getRemoteProbePoint(lat,lon,dateStr,mins) {
  if (![lat,lon,mins].every(Number.isFinite)||!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)||mins<0||mins>=1440) return null;
  const key=lat+","+lon+","+dateStr;
  if(remoteProbeSunCache?.key!==key){
    remoteProbeSunCache={key,sunRS:findDailyCrossing(lat,lon,dateStr,getSunPosition,-0.833)};
  }
  const phase=mins<720?"rise":"set";
  const az=remoteProbeSunCache.sunRS?.[phase]?.az;
  if(!Number.isFinite(az)||az<0||az>360)return null;
  const [probeLat,probeLon]=projectDestination(lat,lon,az,50);
  if(![probeLat,probeLon].every(Number.isFinite))return null;
  return {phase,az,lat:probeLat,lon:probeLon,key:weatherPointKey(probeLat,probeLon)};
}
// Exact-coordinate cache only: changing time, date or spot cannot use a
// previous bearing's forecast, even if its timestamp is still fresh.
function getRemoteProbeForecast(probe){
  return probe?wxCache.get(probe.key)??null:null;
}
