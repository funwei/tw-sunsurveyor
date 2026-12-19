// 機位與光路的模式預報、限流與備援。
async function loadCompareOpenMeteo(spot, force = false, signal) {
  const key = compareSpotKey(spot);
  const cached = spotWeekCache.get(key);
  if (!force && cached && Date.now() - cached.receivedAt < SPOT_WEEK_CACHE_TTL) return cached;
  const vars =
    "temperature_2m,relative_humidity_2m,dew_point_2m,precipitation_probability,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,wind_speed_10m,wind_direction_10m,weather_code,wind_gusts_10m,precipitation";
  const url =
    "https://api.open-meteo.com/v1/forecast?latitude=" +
    spot.lat.toFixed(4) +
    "&longitude=" +
    spot.lon.toFixed(4) +
    "&hourly=" +
    vars +
    "&forecast_days=7&timezone=Asia%2FTaipei&models=ecmwf_ifs";
  const json = await safeOpenMeteoFetch(url, 10000, signal);
  signal?.throwIfAborted();
  if (!json?.hourly || !Array.isArray(json.hourly.time)) throw new Error("Open‑Meteo 回應缺少逐時預報");
  const result = {
    hourly: json.hourly,
    receivedAt: Date.now(),
    latitude: json.latitude,
    longitude: json.longitude,
    timezone: json.timezone,
  };
  result.hourly._source = "Open-Meteo";
  result.hourly._model = "ECMWF IFS";
  result.hourly._received = result.receivedAt;
  result.hourly._gridLatitude = json.latitude;
  result.hourly._gridLongitude = json.longitude;
  spotWeekCache.delete(key);
  spotWeekCache.set(key, result);
  while (spotWeekCache.size > SPOT_WEEK_CACHE_LIMIT)
    spotWeekCache.delete(spotWeekCache.keys().next().value);
  return result;
}

async function safeOpenMeteoFetch(url, timeoutMs = 7000, signal) {
  if (!isBrowserOnline) throw Error("離線，未發送請求");
  if (Date.now() < openMeteoCooldownUntil) throw new Error("Open-Meteo 限流冷卻中");
  const controller = new AbortController();
  if (signal?.aborted) throw Error("已取消");
  const abort=()=>controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });

    if (res.status === 429) {
      openMeteoCooldownUntil = retryDeadline(res);
      throw new Error("HTTP 429 請求過頻");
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
  // Fallback must also have a deadline; an unavailable model cannot hang the UI.
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),7500);
  let json;
  try {
    const res=await fetch(url,{signal:controller.signal});
    if(!res.ok)throw Error(`MET Norway HTTP ${res.status}`);
    json=await res.json();
  } catch(error) {
    if(controller.signal.aborted)throw Error("MET Norway 連線逾時");
    throw error;
  } finally {clearTimeout(timer)}
  const ts=json?.properties?.timeseries;
  if(!Array.isArray(ts)||!ts.length)throw Error("MET Norway 暫無資料");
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
    if(!Number.isFinite(stamp))continue;
    const tw = new Date(stamp + 8 * 3600000);
    const iso = `${tw.getUTCFullYear()}-${String(tw.getUTCMonth() + 1).padStart(2, "0")}-${String(tw.getUTCDate()).padStart(2, "0")}T${String(tw.getUTCHours()).padStart(2, "0")}:00`;
    const inst = item.data?.instant?.details || {};
    const next1 = item.data?.next_1_hours?.details || {};
    const t = Number.isFinite(inst.air_temperature) ? inst.air_temperature : null;
    const rh = Number.isFinite(inst.relative_humidity) ? inst.relative_humidity : null;
    const cc = Number.isFinite(inst.cloud_area_fraction) ? inst.cloud_area_fraction : null;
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
  return out;
}

async function fetchHourlyWithFallback(lat, lon) {
  const cacheKey = weatherPointKey(lat, lon);
  if (wxCache.has(cacheKey)) return wxCache.get(cacheKey);
  if (!isBrowserOnline) throw Error("離線，沒有有效快取");
  if (wxInFlight.has(cacheKey)) return wxInFlight.get(cacheKey);

  const reqPromise = (async () => {
    try {
      try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&hourly=temperature_2m,relative_humidity_2m,dew_point_2m,precipitation_probability,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,wind_speed_10m,wind_direction_10m,weather_code,wind_gusts_10m,precipitation&daily=weather_code&forecast_days=7&timezone=Asia%2FTaipei&models=ecmwf_ifs`;
        const json = await safeOpenMeteoFetch(url, 7500);
        if (json?.hourly?.time?.length > 0) {
          json.hourly._source = "Open-Meteo";
          json.hourly._model = "ECMWF IFS";
          json.hourly._gridLatitude = json.latitude;
          json.hourly._gridLongitude = json.longitude;
          json.hourly._daily = json.daily;
          wxCache.set(cacheKey, json.hourly);
          savePersistentCache(STORAGE_KEY_WX_CACHE, wxCache, 25);
          return json.hourly;
        }
      } catch (e) {}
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
