

let hasTarget = false;

let smokeWindState = null;
let targetLat = null;
let targetLon = null;
let targetElev = null;
let targetGeoMetrics = null;

let currentDemProfile = null;
let demDebounceTimer = null;
const demCache = new Map();
const demDirectionalInFlight = new Map();

let currentWxData = null;
let weatherRevision = 0;
let remoteWxData = null;
let remoteProbeKey = "";
let lastWxErrorMsg = "";

try {
  const savedDem = JSON.parse(localStorage.getItem(STORAGE_KEY_DEM_CACHE) || "{}");
  Object.entries(savedDem).forEach(([k, v]) => {
    if (Array.isArray(v)) demCache.set(k, v);
  });
} catch (e) {}

let dailyAstroCache = {
  key: "",
  sunRS: { rise: null, set: null },
  moonRS: { rise: null, set: null },
  sunCross: { rise: null, set: null },
  moonCross: { rise: null, set: null },
  effSunMap: new Map()
};

let lastSunRS = { rise: null, set: null };
let lastGcPos = { az: 180, alt: 0 };
let cachedTimelineDate = "";
let cachedTrackKey = "";
let cachedSunTrack = [];
let cachedGcTrack = [];

let rafPending = false;
function scheduleRender() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    updateAll(false);
  });
}

const RAD = Math.PI / 180.0;
const DEG = 180.0 / Math.PI;

function isValidNum(v, minVal = -90, maxVal = 999999) {
  return typeof v === "number" && !isNaN(v) && isFinite(v) && v !== -99 && v !== -999 && v >= minVal && v <= maxVal;
}

function calcAtmosphericRefractionDeg(altDeg) {
  if (altDeg < -2.0 || altDeg > 75.0) return 0.0;
  const h = Math.max(-1.0, altDeg);
  return (1.02 / Math.tan((h + 10.3 / (h + 5.11)) * RAD)) / 60.0;
}

function updateDataModeBanner() {
  const banner = document.getElementById("dataModeBanner");
  if (!banner) return;
  const targetHour=planner.date+"T"+planner.clock.slice(0,2)+":00";
  const fresh=freshForecast(currentWxData);
  const available=fresh&&hasForecastHour(currentWxData,targetHour);
  const status=forecastHourState(currentWxData,targetHour);
  const terrain=currentDemProfile?.isOnlineDem?"100 km DEM":"0° 地形基準";
  const network=isBrowserOnline?"線上":"離線快取";
  const warning=isBrowserOnline&&lastWxErrorMsg?
    (available?"更新未完整成功，保留有效機位資料 · ":"更新未完整成功 · "):"";
  banner.textContent=network+" · "+warning+status+" ｜ "+terrain;
  banner.style.color=available&&isBrowserOnline&&!warning?"#34d399":"#fbbf24";
}

let spotCompareRequestSerial = 0, compareTask;

function allCompareSpots() {
  return [
    ...TAIWAN_SPOTS.map((spot, i) => ({ ...spot, refVal: "builtin:" + i, isCustom: false })),
    ...customSpots.map((spot, i) => ({ ...spot, refVal: "custom:" + i, isCustom: true }))
  ].filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lon));
}

function initializeCompareDate() {
  const input = document.getElementById("compareDate");
  if (!input) return;
  const now = new Date();
  const local = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const date = local.toISOString().slice(0, 10);
  if(!input.value)input.value=date;
  input.min = date;
  const max = new Date(local.getTime() + 6 * 86400000).toISOString().slice(0, 10);
  input.max = max;
}

function compareCacheState(cached,now=Date.now()){
  if(!cached)return "尚未查詢";
  if(!cached.hourly||!Number.isFinite(cached.receivedAt)||cached.receivedAt!==cached.hourly._received||cached.receivedAt>now)return "未取得有效資料";
  return freshForecast(cached.hourly,now)?"已查詢":"快取過期";
}
function compareCachedEvaluation(spot,cached,date,period,now=Date.now()){
  const state=compareCacheState(cached,now);
  if(state!=="已查詢")return {fireScore:null,seaScore:null,summary:state,unavailableReason:state};
  const result=evaluateSpotCompare(spot,cached.hourly,date,period);
  const midnight=Date.parse(date+"T00:00:00+08:00");
  if(Number.isFinite(midnight)&&Number.isFinite(result.eventMin)&&midnight+(result.eventMin+60)*60000<=now){
    const reason="評估時段已過，不排名";
    return {...result,fireScore:null,seaScore:null,summary:reason+(result.summary?" · "+result.summary:""),unavailableReason:reason};
  }
  return result;
}
function renderTopSpotsList() { renderSpotComparePanel(); }
function runSpotFinderRadar(forceToast = false) { renderSpotComparePanel(); }
function jumpToRadarSpot(refVal) { inspectCompareSpot(refVal); }

function setRadarFilter(mode) {
  radarFilterMode = mode === "sea" ? "sea" : "fire";
  document.querySelectorAll("#radarFilterChips .filter-chip").forEach(btn => {
    btn.classList.toggle("active", btn.getAttribute("data-filter") === radarFilterMode);
  });
  renderSpotComparePanel();
}

function openTaiwanSpotCompare() {
  if (!map || !spotCompareMarkerGroup) return;
  const spots = allCompareSpots();
  spotCompareMarkerGroup.clearLayers();
  spotCompareMarkerByRef.clear();
  spotCompareMarkersVisible = true;
  const points = [];
  const compareDate = document.getElementById("compareDate")?.value || "";
  const comparePeriod = document.getElementById("comparePeriod")?.value || "dawn";
  const scoreKey = radarFilterMode === "sea" ? "seaScore" : "fireScore",now=Date.now();
  spots.forEach(spot => {
    const saved = spotWeekCache.get(compareSpotKey(spot));
    const ref = spot.refVal;
    const evaluation = compareDate?compareCachedEvaluation(spot,saved,compareDate,comparePeriod,now):null;
    const score = Number.isFinite(evaluation?.[scoreKey]) ? evaluation[scoreKey] : null;
    const fill = score === null ? "#334155" : score >= 75 ? "#059669" : score >= 45 ? "#d97706" : "#dc2626";
    const marker = L.circleMarker([spot.lat, spot.lon], {
      radius: 5, color: score === null ? "#cbd5e1" : fill, weight: 1.5,
      fillColor: fill, fillOpacity: 0.92
    });
    const scoreLabel = score === null ? (evaluation?.unavailableReason||(saved?"該時段缺值／不評分":"尚未查詢")) : (radarFilterMode === "sea" ? "雲海" : "火燒雲") + "條件分數 " + score + "/100";
    marker.bindTooltip(escapeHtmlStr(spot.name + " · " + scoreLabel), { direction: "top", opacity: 0.95 });
    marker.on("click", ev => {
      if (ev.originalEvent) L.DomEvent.stopPropagation(ev.originalEvent);
      inspectCompareSpot(ref);
    });
    marker.addTo(spotCompareMarkerGroup);
    spotCompareMarkerByRef.set(ref, marker);
    points.push([spot.lat, spot.lon]);
  });
  if (points.length) map.fitBounds(points, { padding: [34, 34], maxZoom: 8 });
  if (isMobileViewport()) switchMobileTab("map");
  requestAnimationFrame(invalidateVisibleMapSize);
  showToast("🗺️ 已顯示全台機位；點標記逐點查詢");
}

function refreshCompareMarkerStyles() {
  if (!spotCompareMarkerByRef.size) return;
  const date = document.getElementById("compareDate")?.value || "";
  const period = document.getElementById("comparePeriod")?.value || "dawn";
  const key = radarFilterMode === "sea" ? "seaScore" : "fireScore",now=Date.now();
  spotCompareMarkerByRef.forEach((marker, ref) => {
    const spot = compareSpotByRef(ref);
    const cached = spot ? spotWeekCache.get(compareSpotKey(spot)) : null;
    const evaluation = spot&&date?compareCachedEvaluation(spot,cached,date,period,now):null;
    const score = Number.isFinite(evaluation?.[key]) ? evaluation[key] : null;
    const fill = score === null ? "#334155" : score >= 75 ? "#059669" : score >= 45 ? "#d97706" : "#dc2626";
    marker.setStyle({ color: score === null ? "#cbd5e1" : fill, fillColor: fill });
    if (spot) marker.setTooltipContent(escapeHtmlStr(spot.name + " · " + (score === null ? (evaluation?.unavailableReason||(cached?"該時段缺值／不評分":"尚未查詢")) : (radarFilterMode === "sea" ? "雲海" : "火燒雲") + "條件分數 " + score + "/100")));
  });
}

function compareSpotByRef(refVal) {
  return allCompareSpots().find(s => s.refVal === refVal) || null;
}

function compareDistance(spot) {
  return computeGeodesicMetrics(planner.spot.lat,planner.spot.lon,null,spot.lat,spot.lon,null).distKm;
}
function comparisonScope(spots, nearby) {
  return spots.map(s => ({...s, distanceKm:compareDistance(s)}))
    .filter(s => !nearby || s.distanceKm <= 80)
    .sort((a,b) => a.distanceKm - b.distanceKm);
}
function renderSpotComparePanel() {
  initializeCompareDate();
  refreshCompareMarkerStyles();
  const list = document.getElementById("spotCompareSpotList");
  const results = document.getElementById("topSpotsListContainer");
  const meta = document.getElementById("spotCompareMeta");
  if (!list || !results || !meta) return;

  const query = (document.getElementById("spotCompareSearch")?.value || "").trim().toLowerCase();
  const nearby = document.getElementById("compareNearby").checked;
  const scope = comparisonScope(allCompareSpots(), nearby);
  const spots = scope.filter(s => !query || s.name.toLowerCase().includes(query)),now=Date.now();
  list.innerHTML = spots.map(s => {
    const cacheState=compareCacheState(spotWeekCache.get(compareSpotKey(s)),now),cached=cacheState==="已查詢";
    const status = spotCompareMessages.get(s.refVal);
    return '<button class="spot-compare-row" type="button" onclick="inspectCompareSpot(\'' + s.refVal + '\')"><span>' +
      (cached ? "✅" : "📍") + '</span><span style="min-width:0;flex:1">' + escapeHtmlStr(s.name) +
      '<small>直線 ' + s.distanceKm.toFixed(1) + ' km' + (Number.isFinite(s.elev) ? " · " + s.elev + "m" : "") +
      (status ? " · " + escapeHtmlStr(status) : " · "+(cacheState==="尚未查詢"?"點選載入":cacheState)) + '</small></span></button>';
  }).join("") || '<div class="spot-compare-legend">找不到符合的機位。</div>';

  const date = document.getElementById("compareDate")?.value || "";
  const period = document.getElementById("comparePeriod")?.value || "dawn";
  const periodName = period === "dusk" ? "日落夕光" : "日出晨光";
  const rows = [];
  scope.forEach(spot => {
    const cached = spotWeekCache.get(compareSpotKey(spot));
    if (!cached || !date) return;
    const evaluation=compareCachedEvaluation(spot,cached,date,period,now);
    rows.push({ spot, cached, evaluation });
  });
  const typeKey = radarFilterMode === "sea" ? "seaScore" : "fireScore";
  const scored = rows.filter(r => Number.isFinite(r.evaluation[typeKey]))
    .sort((a, b) => b.evaluation[typeKey] - a.evaluation[typeKey]);
  const displayRows = rows.slice().sort((a, b) =>
    (Number.isFinite(b.evaluation[typeKey]) ? b.evaluation[typeKey] : -1) -
    (Number.isFinite(a.evaluation[typeKey]) ? a.evaluation[typeKey] : -1));
  const metricName = radarFilterMode === "sea" ? "雲海條件分數" : "火燒雲條件分數";
  meta.textContent = (nearby ? '80 公里內 ' : '全台 ') + scope.length + ' 個機位 · 已逐點查詢 ' + rows.length +
    ' 個 · 可排名 ' + scored.length + ' 個 · ' + date + ' ' + periodName + ' · ECMWF IFS 模式資料';
  if (!rows.length) {
    results.innerHTML = '<div class="spot-compare-card"><p>這個範圍尚無查詢結果，請點選清單中的機位或切換範圍。</p></div>';
    return;
  }
  if (!scored.length) {
    results.innerHTML = '<div class="spot-compare-card"><h4>' + metricName + '</h4><p>目前沒有符合評分條件的機位。雲海評分需海拔至少 600 公尺，晨昏資料不完整時不排名。</p></div>' +
      renderComparedSpotCards(rows, date, period);
    return;
  }
  results.innerHTML = '<div class="spot-compare-legend"><b>' + metricName + '</b> · ' +
    (radarFilterMode === "sea" ? "海拔低於 600m 不計雲海分；露點差只作雲底高度代理。" : "以日出／日落附近雲層、降雨欄位計算。") +
    ' 這是規則型條件分數，不是機率，未經實拍回測。</div>' + renderComparedSpotCards(displayRows, date, period);
}

function renderComparedSpotCards(rows, date, period) {
  const metric = radarFilterMode === "sea" ? "seaScore" : "fireScore";
  return rows.map(({ spot, cached, evaluation }, index) => {
    const value = evaluation[metric];
    const score = Number.isFinite(value) ? '<span class="spot-compare-score">' + value + '/100 條件分數</span>' : '<span class="spot-compare-score">條件分數 — 不評分</span>';
    const cwaLine=renderCwaPeriodSummary(spot,date,period);
    return '<article class="spot-compare-card"><h4>'+escapeHtmlStr(spot.name)+'</h4><small>直線 '+compareDistance(spot).toFixed(1)+' km · '+spot.lat.toFixed(4)+', '+spot.lon.toFixed(4)+' · 海拔 '+(Number.isFinite(spot.elev)?spot.elev+' m':'暫無資料')+'</small><p>'+score+
      (Number.isFinite(evaluation.fireScore) && radarFilterMode === "sea" ? '<span class="spot-compare-score">火燒雲 ' + evaluation.fireScore + '</span>' : "") +
      '</p><p>' + escapeHtmlStr(evaluation.summary || "該時段無足夠資料") + '</p><p>' + cwaLine + '</p>' +
      '<p class="spot-compare-meta">Open‑Meteo ECMWF IFS · '+date+' · 逐時序列（遠期原生時距可能較長） · '+
      (Number.isFinite(cached.receivedAt)&&cached.receivedAt>0?'取得 '+twStamp(cached.receivedAt)+(compareCacheState(cached)==="已查詢"?"":" · "+compareCacheState(cached)):'暫無資料')+
      (Number.isFinite(cached.latitude)&&Number.isFinite(cached.longitude)?' · 模式格點 '+cached.latitude.toFixed(3)+', '+cached.longitude.toFixed(3):'')+'</p></article>';
  }).join("");
}

const spotCompareMessages = new Map();

async function inspectCompareSpot(refVal, force = false) {
  const spot = compareSpotByRef(refVal);
  if (!spot) return;
  const date = document.getElementById("compareDate")?.value;
  const period = document.getElementById("comparePeriod")?.value || "dawn";
  if (!date) { showToast("⚠️ 請先選擇預報日期"); return; }
  if(compareTask?.ref===refVal)return;
  if(compareTask){compareTask.controller.abort();spotCompareMessages.delete(compareTask.ref);}
  const controller=new AbortController();
  compareTask={ref:refVal,controller};
  const key=compareSpotKey(spot);
  const serial = ++spotCompareRequestSerial;
  try {
  if (isMobileViewport()) switchMobileTab("data");
  spotCompareMessages.set(spot.refVal, "載入中");
  renderSpotComparePanel();

  const crossings = findDailyCrossing(spot.lat, spot.lon, date, getSunPosition, -0.833);
  const event = period === "dusk" ? crossings.set : crossings.rise;
  if (event) {
    planner.selectTime(date, event.min);

    const spotSelect = document.getElementById("spotSelect");
    if (spotSelect) {
      spotSelect.value = refVal;
      document.getElementById("updateSpotBtn").disabled = !spot.isCustom;
      document.getElementById("deleteSpotBtn").disabled = !spot.isCustom;
    }
    setLocation(spot.lat, spot.lon, spot.elev, spot.az ?? 90, spot.name, true, true);
    updateAll(true);
  }
    const [om,cwa]=await Promise.allSettled([loadCompareOpenMeteo(spot,force,controller.signal),
      cwaAvailable()?loadCwaWeekForecast(spot,controller.signal):null]);
    if(serial!==spotCompareRequestSerial||controller.signal.aborted)return;
    spotWeekErrors.delete(key);
    if(cwa.status==='rejected')spotWeekErrors.set(key,cwa.reason.message);
    const weather=om.value;
    if(!weather){
      if(!spotWeekCache.has(key))spotWeekCache.set(key,{receivedAt:0});
      while(spotWeekCache.size>SPOT_WEEK_CACHE_LIMIT)spotWeekCache.delete(spotWeekCache.keys().next().value);
      spotCompareMessages.set(refVal,'ECMWF 暫無資料 · '+om.reason.message);
      renderSpotComparePanel();
      return;
    }
    if(event&&planner.spot.lat===spot.lat&&planner.spot.lon===spot.lon){
      currentWxData = weather.hourly;
      remoteWxData = null;
      renderHourlyWeather();
      updateAll(true);
    }
    spotCompareMessages.delete(refVal);

    if (cwaAvailable() && !cwa) showToast("⚠️ CWA 週預報暫時無法取得；Open‑Meteo 已分開顯示");
  } catch (err) {
    if (serial !== spotCompareRequestSerial) return;
    spotCompareMessages.set(refVal, "資料載入失敗：" + String(err?.message || err) + "。未使用其他機位資料替代。");
    renderSpotComparePanel();
  } finally {
    if(serial===spotCompareRequestSerial)compareTask=null;
  }
}

function computeGeodesicMetrics(lat1, lon1, elev1, lat2, lon2, elev2) {
  const R = 6371.0;
  const p1 = lat1 * RAD, p2 = lat2 * RAD;
  const dp = (lat2 - lat1) * RAD, dl = (lon2 - lon1) * RAD;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const distKm = R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  const distM = Math.max(1.0, distKm * 1000.0);
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  const az = (Math.atan2(y, x) * DEG + 360) % 360;
  if (!Number.isFinite(elev1) || !Number.isFinite(elev2)) {
    return { az, distKm, elevDiff: null, angleDeg: null, refractedDeg: null };
  }
  const curvatureDropM = (distM * distM) / (2.0 * 6371000.0 * (4.0 / 3.0));
  const elevDiff = elev2 - elev1;
  const angleDeg = Math.atan2(elevDiff - curvatureDropM, distM) * DEG;
  return { az, distKm, elevDiff, angleDeg, refractedDeg: angleDeg + calcAtmosphericRefractionDeg(angleDeg) };
}

function projectDestination(lat, lon, azDeg, distKm) {
  const R = 6371.0;
  const lat1 = lat * RAD, lon1 = lon * RAD, brng = (azDeg % 360) * RAD, dr = distKm / R;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(dr) + Math.cos(lat1) * Math.sin(dr) * Math.cos(brng));
  const lon2 = lon1 + Math.atan2(Math.sin(brng) * Math.sin(dr) * Math.cos(lat1), Math.cos(dr) - Math.sin(lat1) * Math.sin(lat2));
  return [lat2 * DEG, lon2 * DEG];
}

function fmtMinToHHMM(totalMin) {
  const m = ((totalMin % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

let lastManualCwaWeatherFlight=null;
function forceReloadWeather() {
  if(!isBrowserOnline){
    showToast("目前離線，保留尚有效的機位快取。連線後可手動更新。");
    updateDataModeBanner();renderHourlyWeather();return;
  }
  // Refresh the current point only; preserve other offline caches and do not
  // erase its displayed valid forecast until a replacement arrives.
  showToast("🔄 正在重新抓取機位與遠端光路氣象...");
  const flight=fetchWeatherForecast(planner.spot.lat, planner.spot.lon, true, true);
  if(cwaAvailable()&&lastManualCwaWeatherFlight!==flight) {
    lastManualCwaWeatherFlight=flight;
    updateTownNow(planner.date,planner.clock,true);
  }
  return flight;
}


function renderHourlyWeather(cacheOnly=false) {
  updateDataModeBanner();
  showReading(cacheOnly);
  renderMapWind();
  const titleEl = document.getElementById("photoConditionTitle");
  const ringEl = document.getElementById("atmosScoreRing");
  const numEl = document.getElementById("atmosScoreNum");
  const tagEl = document.getElementById("atmosSceneTag");
  const fallbackEl = document.getElementById("fallbackSpotBanner");

  const mornStr = lastSunRS.rise ? `${fmtMinToHHMM(lastSunRS.rise.min - 18)}~${fmtMinToHHMM(lastSunRS.rise.min - 5)}` : "--:--";
  const eveStr = lastSunRS.set ? `${fmtMinToHHMM(lastSunRS.set.min + 3)}~${fmtMinToHHMM(lastSunRS.set.min + 20)}` : "--:--";
  document.getElementById("afterglowWindowText").textContent = `晨 ${mornStr} ｜ 晚 ${eveStr}`;

  const at=currentWxData?.time?.indexOf(planner.date+'T'+planner.clock.slice(0,2)+':00')??-1;
  const complete=freshForecast(currentWxData)&&at>=0&&photoWeatherKeys().every(k=>validPhotoWeatherValue(k,currentWxData[k]?.[at]));
  rd('wxDetailBox').hidden=!complete;
  rd('remoteProbeValue').textContent='—';
  const probe=getRemoteProbePoint(planner.spot.lat,planner.spot.lon,planner.date,planner.minutes);
  const probeLabel=rd("remoteProbeLabel");
  probeLabel.textContent=probe ? "🔭 "+(probe.phase==="rise"?"日出":"日落")+"方向 50 km · "+probe.az.toFixed(0)+"°：" : "🔭 遠端光路方向未取得：";
  // This read is cache-only: scrubbing the timeline never starts API requests.
  remoteWxData=getRemoteProbeForecast(probe);
  if(!complete){
    if(numEl)numEl.textContent='—';
    if(ringEl)ringEl.style.setProperty('--score',0);
    if(tagEl)tagEl.textContent='暫不評分';
    if(titleEl)titleEl.textContent='該時段氣象資料不足，請查看天氣頁。';
    if(fallbackEl)fallbackEl.style.display='none';
    return;
  }

  const dateStr = planner.date;
  const mins = planner.minutes;
  const hh = String(Math.floor(mins / 60)).padStart(2, "0");
  const mm = String(mins % 60).padStart(2, "0");
  const utcDate = new Date(Date.parse(`${dateStr}T${hh}:${mm}:00+08:00`));

  const idx = findHourlyIndex(currentWxData, dateStr, hh);
  if (idx === -1) return;

  const safeNum = (arr, i, fb = null) => (arr && typeof arr[i] === "number" && !isNaN(arr[i]) ? arr[i] : fb);
  const temp = safeNum(currentWxData.temperature_2m, idx);
  const rh = safeNum(currentWxData.relative_humidity_2m, idx);
  const dew = safeNum(currentWxData.dew_point_2m, idx);
  const pop = safeNum(currentWxData.precipitation_probability, idx);
  const cLow = safeNum(currentWxData.cloud_cover_low, idx);
  const cMid = safeNum(currentWxData.cloud_cover_mid, idx);
  const cHigh = safeNum(currentWxData.cloud_cover_high, idx);
  const visText = visibilityKmText(currentWxData.visibility?.[idx]);
  const windSpd = currentWxData.wind_speed_10m?.[idx];
  const windDir = currentWxData.wind_direction_10m?.[idx];

  // Missing values stay unknown (null), never 0.
  const spread = temp === null || dew === null ? null : Math.max(0, temp - dew);
  const lclAbove = spread === null ? null : Math.round(spread * 125);
  const cloudBaseEl = document.getElementById("cloudBaseEstText");
  cloudBaseEl.textContent = lclAbove === null ? "雲底估計：資料不足" : `相對起始高度約 ${lclAbove} m（非實測雲底／雲頂）`;
  cloudBaseEl.style.color = lclAbove !== null && lclAbove <= 150 ? "#fb923c" : "#f1f5f9";

  let remLow = null;
  const probeValue=rd("remoteProbeValue");
  probeValue.style.color="#94a3b8";
  if (freshForecast(remoteWxData)) {
    const rIdx = findHourlyIndex(remoteWxData, dateStr, hh);
    const low=remoteWxData.cloud_cover_low?.[rIdx],high=remoteWxData.cloud_cover_high?.[rIdx];
    if(validPhotoWeatherValue("cloud_cover_low",low))remLow=low;
    const remHigh=validPhotoWeatherValue("cloud_cover_high",high)?high:null;
    if(rIdx!==-1){
      probeValue.textContent = CloudVerdict.layers(CloudVerdict.atTime(remoteWxData,dateStr+"T"+hh+":00"));
      if(probeValue.textContent.includes("–%"))probeValue.textContent+="（缺資料）";
      const remoteMid=remoteWxData.cloud_cover_mid?.[rIdx];
      if(remLow!==null&&validPhotoWeatherValue("cloud_cover_mid",remoteMid))
        probeValue.style.color = remLow>=80||remoteMid>=80?"#f87171":remLow<20&&remoteMid<30?"#34d399":"#fbbf24";
    }else probeValue.textContent="所選時段缺資料";
  }else if(probe)probeValue.textContent="此方向無有效快取，可手動重抓";

  const sun = getSunPosition(planner.spot.lat, planner.spot.lon, utcDate);
  const moon = getMoonPosition(planner.spot.lat, planner.spot.lon, utcDate);
  const gc = getGalacticCenterPosition(planner.spot.lat, planner.spot.lon, utcDate);
  const rawScore = computePhotographyScore(currentWxData, dateStr, hh, planner.spot.elev, remLow, sun.alt, moon.illum, moon.alt, gc.alt);
  const evalObj = CloudVerdict.liveScore(rawScore,compactCloudVerdict(currentWxData,dateStr,planner.clock,remoteWxData),astroThemeMode==="night",sun.alt);

  if (ringEl) {
    ringEl.style.setProperty("--score", Number.isFinite(evalObj.score) ? evalObj.score : 0);
    ringEl.style.setProperty("--ring-color", evalObj.color);
  }
  if (numEl) numEl.textContent = Number.isFinite(evalObj.score) ? evalObj.score : "—";
  if (tagEl) {
    tagEl.textContent = evalObj.tag;
    tagEl.style.color = evalObj.color;
  }
  if (titleEl) titleEl.textContent = evalObj.verdict;

  fallbackEl.style.display=Number.isFinite(evalObj.score)&&evalObj.score<45&&astroThemeMode!=="night"?"block":"none";
  if(fallbackEl.style.display==="block"){
    const alternatives=document.createElement("button");
    alternatives.className="readerBtn";
    alternatives.textContent="查看全台晨昏備案與風險";
    alternatives.onclick=()=>document.querySelector(".outlook-open").click();
    fallbackEl.replaceChildren(alternatives);
  }

  const dewSpread = temp === null || dew === null ? "–" : (temp - dew).toFixed(1);
  const dewEl = document.getElementById("dewSpreadText");
  dewEl.textContent = `${dewSpread}°C ${evalObj.isFog ? "(⚠️易結露)" : "(露點差較大)"}`;
  dewEl.style.color = evalObj.isFog ? "#fb923c" : "#34d399";

  document.getElementById("wxTempHum").textContent = `${temp===null?"–":temp}°C / ${rh===null?"–":rh}%`;
  const windEl = document.getElementById("wxWindText");
  windEl.textContent = `${validWindSpeed(windSpd) ? windSpd+" km/h" : "風速無資料"} · ${windDirectionText(windDir,windSpd)}${windSpd >= 25 ? " ⚠️強風" : ""}`;
  windEl.style.color = windSpd >= 25 ? "#fb923c" : "#f1f5f9";
  document.getElementById("wxVisRain").textContent = `${visText} / ${pop===null?"–":pop}%`;

  const cloudBar=(v,bar,label)=>{document.getElementById(bar).style.width=v===null?"0%":`${v}%`;document.getElementById(label).textContent=v===null?"–%":`${v}%`};
  cloudBar(cHigh,"barHighCloud","valHighCloud");
  cloudBar(cMid,"barMidCloud","valMidCloud");
  cloudBar(cLow,"barLowCloud","valLowCloud");
}

let demProfileRevision=0;
async function computeTerrainHorizon(lat, lon, observerElev, azDeg) {
  const revision=++demProfileRevision;
  const active=()=>revision===demProfileRevision&&lat===planner.spot.lat&&lon===planner.spot.lon&&observerElev===planner.spot.elev;
  currentDemProfile=null;
  const statusTag = document.getElementById("demStatusTag");
  for(const id of ["ridgeAngleText","effectiveSunText","clearanceDeltaText","heroRidgeClear"])
    document.getElementById(id).textContent="—";
  document.getElementById("demProfileSvg").replaceChildren();
  updateDataModeBanner();
  if (!Number.isFinite(observerElev)) {
    statusTag.textContent = "機位海拔未取得";
    return;
  }
  const bucketAz = ((Math.round(azDeg) % 360) + 360) % 360;
  const cacheKey = `100km1_${lat.toFixed(3)}_${lon.toFixed(3)}_${bucketAz}`;

  const distancesKm = [];
  for (let d = 1; d <= 20; d += 1) distancesKm.push(d);
  for (let d = 25; d <= 100; d += 5) distancesKm.push(d);

  const sampleCoords = distancesKm.map(d => projectDestination(lat, lon, azDeg, d));
  let elevations = null;
  let isOnlineDem = false;

  const validDem=arr=>Array.isArray(arr)&&arr.length===distancesKm.length&&arr.every(Number.isFinite);
  if (validDem(demCache.get(cacheKey))) {
    elevations = demCache.get(cacheKey);
    isOnlineDem = true;
    statusTag.textContent = "⚡ 100km DEM 快取";
  } else {
    statusTag.textContent = "⏳ 計算中...";
    try {
      const latsParam = sampleCoords.map(c => c[0].toFixed(4)).join(",");
      const lonsParam = sampleCoords.map(c => c[1].toFixed(4)).join(",");
      const json = await safeOpenMeteoFetch(`https://api.open-meteo.com/v1/elevation?latitude=${latsParam}&longitude=${lonsParam}`, 5500);
      if (validDem(json?.elevation)) {
        elevations = json.elevation;
        demCache.set(cacheKey, elevations);
        savePersistentCache(STORAGE_KEY_DEM_CACHE, demCache, 30);
        isOnlineDem = true;
        if(active())statusTag.textContent = "✅ 100km DEM 模型";
      }
    } catch (e) {
      if(active())statusTag.textContent = "DEM 無資料";
    }
  }

  if (!active()) return;
  if (!validDem(elevations)) {
    statusTag.textContent="DEM 暫無有效資料";
    for(const id of ["ridgeAngleText","effectiveSunText","clearanceDeltaText","heroRidgeClear"])document.getElementById(id).textContent="—";
    document.getElementById("demProfileSvg").replaceChildren();
    updateDataModeBanner();return;
  }
  const R_EFF_M = 6371000.0 * (4.0 / 3.0);
  const profilePoints = [{ distKm: 0, elev: observerElev, angleDeg: -90 }];
  let maxAngleDeg = -90.0, maxRidgePoint = null;

  for (let i = 0; i < distancesKm.length; i++) {
    const distKm = distancesKm[i];
    const distM = distKm * 1000.0;
    const curvatureDropM = (distM * distM) / (2.0 * R_EFF_M);
    const angleDeg = Math.atan2((elevations[i] - observerElev) - curvatureDropM, distM) * DEG;
    const pt = { distKm, elev: Math.round(elevations[i]), angleDeg };
    profilePoints.push(pt);
    if (angleDeg > maxAngleDeg) { maxAngleDeg = angleDeg; maxRidgePoint = pt; }
  }

  currentDemProfile = {
    azDeg, observerElev, points: profilePoints,
    maxAngleDeg: Math.max(0.0, maxAngleDeg), rawMaxAngleDeg: maxAngleDeg,
    ridgePoint: maxRidgePoint, isOnlineDem
  };
  updateDataModeBanner();
  renderDemAnalytics();
}

async function getTerrainHorizonForAz(lat, lon, observerElev, azDeg) {
  if (![lat, lon, observerElev, azDeg].every(Number.isFinite)) return null;
  const az = ((Math.round(azDeg) % 360) + 360) % 360;
  const cacheKey = `100km1_${lat.toFixed(3)}_${lon.toFixed(3)}_${az}`;
  const distancesKm = [];
  for (let d = 1; d <= 20; d += 1) distancesKm.push(d);
  for (let d = 25; d <= 100; d += 5) distancesKm.push(d);
  let elevations = demCache.get(cacheKey);
  if (!Array.isArray(elevations) || elevations.length !== distancesKm.length || !elevations.every(Number.isFinite)) {
    if (demDirectionalInFlight.has(cacheKey)) elevations=await demDirectionalInFlight.get(cacheKey); else {
    const task = (async () => {
      const coords = distancesKm.map(d => projectDestination(lat, lon, az, d));
      const lats = coords.map(c => c[0].toFixed(4)).join(",");
      const lons = coords.map(c => c[1].toFixed(4)).join(",");
      const json = await safeOpenMeteoFetch(`https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`, 6500);
      if (!Array.isArray(json?.elevation) || json.elevation.length !== distancesKm.length || !json.elevation.every(Number.isFinite)) return null;
      demCache.set(cacheKey, json.elevation);
      savePersistentCache(STORAGE_KEY_DEM_CACHE, demCache, 30);
      return json.elevation;
    })().finally(() => demDirectionalInFlight.delete(cacheKey));
    demDirectionalInFlight.set(cacheKey, task);
    elevations = await task; }
  }
  if (!Array.isArray(elevations)||elevations.length!==distancesKm.length||!elevations.every(Number.isFinite)) return null;
  const rEff = 6371000 * (4 / 3);
  let maxAngleDeg = -90;
  let ridgePoint = null;
  for (let i = 0; i < distancesKm.length; i++) {
    const distM = distancesKm[i] * 1000;
    const drop = distM * distM / (2 * rEff);
    const angle = Math.atan2((elevations[i] - observerElev) - drop, distM) * DEG;
    if (angle > maxAngleDeg) {
      maxAngleDeg = angle;
      ridgePoint = { distKm: distancesKm[i], elev: Math.round(elevations[i]), angleDeg: angle };
    }
  }
  return { azDeg: az, maxAngleDeg: Math.max(0, maxAngleDeg), rawMaxAngleDeg: maxAngleDeg, ridgePoint };
}

let directionalRevision=0;
async function updateDirectionalDemAnalytics(lat, lon, elev, utcDate, dateStr, currentSun, currentGc) {
  const request=++directionalRevision,profile=demProfileRevision;
  const current=()=>request===directionalRevision&&profile===demProfileRevision&&
    lat===planner.spot.lat&&lon===planner.spot.lon&&elev===planner.spot.elev&&
    dateStr===planner.date&&Date.parse(dateStr+"T00:00:00+08:00")+planner.minutes*60000===utcDate.getTime();
  const baseRiseSet = findDailyCrossing(lat, lon, dateStr, getSunPosition, -0.833);
  const riseAz = baseRiseSet.rise?.az ?? currentSun.az;
  const setAz = baseRiseSet.set?.az ?? currentSun.az;
  let profiles;
  try {
    profiles = await Promise.all([
      getTerrainHorizonForAz(lat, lon, elev, currentSun.az),
      getTerrainHorizonForAz(lat, lon, elev, currentGc.az),
      getTerrainHorizonForAz(lat, lon, elev, riseAz),
      getTerrainHorizonForAz(lat, lon, elev, setAz)
    ]);
  } catch (e) {
    if(!current())return;
    document.getElementById("effectiveSunText").textContent = "DEM 方向資料暫不可用";
    document.getElementById("clearanceDeltaText").textContent = "地形服務暫時無法回應；未以相機朝向代替太陽／銀心方位。";
    document.getElementById("heroRidgeClear").textContent = "—";
    return;
  }
  const [sunNowHorizon, gcHorizon, riseHorizon, setHorizon] = profiles;
  if(!current())return;
  if (!sunNowHorizon || !gcHorizon || !riseHorizon || !setHorizon) {
    document.getElementById("effectiveSunText").textContent = "DEM 方向資料暫不可用";
    document.getElementById("clearanceDeltaText").textContent = "太陽／銀心方向地形資料不完整，未以相機朝向代替。";
    document.getElementById("heroRidgeClear").textContent = "—";
    return;
  }
  const riseEvents = findDailyCrossing(lat, lon, dateStr, getSunPosition, riseHorizon.maxAngleDeg > 0.05 ? riseHorizon.maxAngleDeg : -0.833);
  const setEvents = findDailyCrossing(lat, lon, dateStr, getSunPosition, setHorizon.maxAngleDeg > 0.05 ? setHorizon.maxAngleDeg : -0.833);
  const riseTime = riseEvents.rise?.time ?? "--:--";
  const setTime = setEvents.set?.time ?? "--:--";
  document.getElementById("effectiveSunText").textContent = `${riseTime} / ${setTime}`;
  const sunClearance = currentSun.alt - sunNowHorizon.maxAngleDeg;
  const gcClearance = currentGc.alt - gcHorizon.maxAngleDeg;
  document.getElementById("clearanceDeltaText").innerHTML =
    `依各自方位 DEM：<strong style="color:${sunClearance >= 0 ? "#34d399" : "#fb923c"};">太陽 ${sunClearance >= 0 ? "+" : ""}${sunClearance.toFixed(1)}°</strong> ｜ <strong style="color:${gcClearance >= 0 ? "#c084fc" : "#94a3b8"};">銀心 ${gcClearance >= 0 ? "+" : ""}${gcClearance.toFixed(1)}°</strong>`;
  document.getElementById("heroRidgeClear").innerHTML =
    `${riseTime} (<span style="color:${sunClearance >= 0 ? "#34d399" : "#fb923c"};">${sunClearance >= 0 ? "+" : ""}${sunClearance.toFixed(1)}°</span>)`;
}

function renderDemAnalytics() {
  if (!currentDemProfile) return;
  const dateStr = planner.date;
  const mins = planner.minutes;
  const utcDate = new Date(Date.parse(`${dateStr}T${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}:00+08:00`));

  const sun = getSunPosition(planner.spot.lat, planner.spot.lon, utcDate);
  const gc = getGalacticCenterPosition(planner.spot.lat, planner.spot.lon, utcDate);
  const ridgeAngle = currentDemProfile.maxAngleDeg;
  const ridgePt = currentDemProfile.ridgePoint;

  document.getElementById("ridgeAngleText").textContent = (ridgePt && currentDemProfile.rawMaxAngleDeg > 0.05)
    ? `+${ridgeAngle.toFixed(2)}° (@${ridgePt.distKm.toFixed(0)}km)` : `0.00° (相機方向)`;
  document.getElementById("effectiveSunText").textContent = "計算日出／日落方位地形…";
  document.getElementById("clearanceDeltaText").textContent = "正在依太陽與銀心各自方位計算地形遮蔽…";
  document.getElementById("heroRidgeClear").textContent = "計算中…";
  updateDirectionalDemAnalytics(planner.spot.lat, planner.spot.lon, planner.spot.elev, utcDate, dateStr, sun, gc);

  const svg = document.getElementById("demProfileSvg");
  const pts = currentDemProfile.points;
  const W = 340, H = 100, padL = 6, padR = 6, padT = 12, padB = 15;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  let minE = currentDemProfile.observerElev, maxE = currentDemProfile.observerElev + 150;
  pts.forEach(p => { if (p.elev < minE) minE = p.elev; if (p.elev > maxE) maxE = p.elev; });
  minE = Math.max(0, minE - (maxE - minE) * 0.1);
  maxE = maxE + (maxE - minE) * 0.18;

  const toX = (d) => padL + (d / 100.0) * plotW;
  const toY = (e) => padT + plotH - ((e - minE) / (maxE - minE)) * plotH;
  let poly = `${toX(0).toFixed(1)},${(H - padB).toFixed(1)} `;
  pts.forEach(p => { poly += `${toX(p.distKm).toFixed(1)},${toY(p.elev).toFixed(1)} `; });
  poly += `${toX(100).toFixed(1)},${(H - padB).toFixed(1)}`;

  const x0 = toX(0), y0 = toY(currentDemProfile.observerElev);
  const yEnd = Math.max(padT, Math.min(H - padB, toY(currentDemProfile.observerElev + Math.tan(ridgeAngle * RAD) * 100000.0)));
  svg.innerHTML = `
    <rect x="0" y="0" width="${W}" height="${H}" fill="#060911" rx="4" />
    <polygon points="${poly}" fill="rgba(56, 189, 248, 0.22)" stroke="#38bdf8" stroke-width="1.6" />
    <line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${(W - padR).toFixed(1)}" y2="${yEnd.toFixed(1)}" stroke="#ef4444" stroke-width="1.4" stroke-dasharray="4,3" />
    <circle cx="${x0.toFixed(1)}" cy="${y0.toFixed(1)}" r="4" fill="#34d399" />
    <text x="${padL}" y="${H - 3}" fill="#94a3b8" font-size="9">0km</text>
    <text x="${toX(50)}" y="${H - 3}" fill="#94a3b8" font-size="9" text-anchor="middle">50km</text>
    <text x="${W - padR}" y="${H - 3}" fill="#94a3b8" font-size="9" text-anchor="end">100km</text>
  `;
}

let aimName='',aimOptions=[],aimSeq=0,aimVersion=0;
function cancelAimSearch(){
 aimSeq++;aimOptions=[];rd('aimResults').style.display='none';rd('aimStatus').textContent='';
}
async function findAim(){
 cancelAimSearch();
 const seq=aimSeq,q=rd('aimQuery').value.trim(),parsed=readMapSearchInput(q);
 if(parsed.point){applyAim({...parsed.point,title:parsed.title||q});return}
 if(!parsed.query){rd('aimStatus').textContent='請輸入地名或緯度,經度';return}
 rd('aimStatus').textContent='搜尋中…';
 const list=await searchTaiwanCandidates(parsed.query);
 if(seq!==aimSeq)return;
 aimOptions=list;
 rd('aimStatus').textContent=list.length?'點選一筆設為目標':'找不到目標，可改用地圖點選';
 renderCandidateDropdown('aimResults',list,'selectAim','cancelAimSearch')
}
function selectAim(i){if(aimOptions[i])applyAim(aimOptions[i])}

function clearTarget() {
  ++aimVersion;cancelAimSearch();rd("aimQuery").value="";
  ++mapPickRevision;
  hasTarget = false;
  targetLat = null;
  targetLon = null;
  targetElev = null;
  smokeWindState = null;
  targetMarker?.remove();
  targetMarker = null;
  onFocalOrTargetChanged();
  showToast("已清除目標");
}

async function onSmokeToggle() {
  const enabled = document.getElementById("showSmokeOverlay").checked;
  if (!hasTarget || !enabled || (smokeWindState && !smokeWindState.failed)) {
    onFocalOrTargetChanged();
    return;
  }

  const state = { hourly: null, failed: false };
  smokeWindState = state;
  onFocalOrTargetChanged();
  const query = new URLSearchParams({
    latitude: targetLat.toFixed(4),
    longitude: targetLon.toFixed(4),
    hourly: "wind_speed_10m,wind_direction_10m",
    models: "ecmwf_ifs",
    wind_speed_unit: "ms",
    forecast_days: "7",
    timezone: "Asia/Taipei"
  });
  try {
    const data = await safeOpenMeteoFetch(`https://api.open-meteo.com/v1/forecast?${query}`);
    if (!Array.isArray(data?.hourly?.time)) throw new Error("Missing hourly wind");
    state.hourly = data.hourly;
  } catch {
    state.failed = true;
  }
  if (smokeWindState === state) updateAll(true);
}

function renderSmokeForecast(hour) {
  smokeLayerGroup?.clearLayers();
  const summary = document.getElementById("smokeSummary");
  if (!hasTarget || !smokeWindState) {
    summary.textContent = "切換「設目標」，在地圖點選煙火施放點。";
    return;
  }
  if (!document.getElementById("showSmokeOverlay").checked) {
    summary.textContent = "飄煙圖層已關閉。";
    return;
  }
  if (smokeWindState.failed) {
    summary.textContent = "Open-Meteo 風況連線失敗。可重新勾選圖層或再點選施放點重試。";
    return;
  }
  const hourly = smokeWindState.hourly;
  if (!hourly) {
    summary.textContent = "正在讀取煙火點風況…";
    return;
  }

  const index = hourly.time.indexOf(hour);
  const speed = hourly.wind_speed_10m?.[index];
  const from = hourly.wind_direction_10m?.[index];
  const source = `Open-Meteo ${hour.replace("T", " ")}（台灣時間）`;
  if (!validWindSpeed(speed)) {
    summary.textContent = `${source}｜此時段缺少風速。`;
    return;
  }
  if (speed < 1.5) {
    summary.textContent = `${source}｜${isCalmWind(speed,"m/s") ? "近靜風" : "弱風"} ${speed.toFixed(1)} m/s，${windDirectionText(from,speed,"m/s")}，煙霧可能滯留施放點附近。`;
    return;
  }

  const downwind = windToDegrees(from);
  if (downwind === null) {
    summary.textContent = `${source}｜此時段缺少風向，無法推估飄煙方向。`;
    return;
  }
  const lengthKm = Math.min(6, 1 + speed * 0.6);
  const angle = 24;
  const camera = computeGeodesicMetrics(targetLat, targetLon, targetElev, planner.spot.lat, planner.spot.lon, planner.spot.elev);
  const offset = Math.abs(((camera.az - downwind + 540) % 360) - 180);
  const inSector = camera.distKm <= lengthKm && (camera.distKm < 0.001 || offset <= angle);
  const verdict = inSector ? "機位落在估計飄煙區" : "機位位於估計飄煙區外";
  summary.textContent = `${source}｜${speed.toFixed(1)} m/s，來向 ${windDirectionText(from,speed,"m/s")}；飄往 ${windBearingText(downwind)}｜${verdict}。`;
  if (!smokeLayerGroup) return;

  const points = [[targetLat, targetLon]];
  for (let az = downwind - angle; az <= downwind + angle; az += 4) {
    points.push(projectDestination(targetLat, targetLon, az, lengthKm));
  }
  L.polygon(points, {
    color: inSector ? "#f87171" : "#fbbf24",
    fillOpacity: 0.24, dashArray: "5,5", weight: 2, interactive: false
  }).addTo(smokeLayerGroup);
}

function renderColorTimelineBar(dateStr) {
  const barCanvas = document.getElementById("colorTimelineCanvas");
  if (!barCanvas) return;
  const rect = barCanvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const W = Math.max(300, Math.round(rect.width || 600));
  barCanvas.width = W * dpr;
  barCanvas.height = 7 * dpr;
  const bctx = barCanvas.getContext("2d");
  bctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const baseMs = Date.parse(`${dateStr}T00:00:00+08:00`);
  for (let m = 0; m < 1440; m += 6) {
    const dt = new Date(baseMs + m * 60000);
    const sun = getSunPosition(planner.spot.lat, planner.spot.lon, dt);
    const moon = getMoonPosition(planner.spot.lat, planner.spot.lon, dt);
    const gc = getGalacticCenterPosition(planner.spot.lat, planner.spot.lon, dt);
    let color = "#0f172a";
    if (sun.alt >= 6) color = "#1e293b";
    else if (sun.alt >= -4 && sun.alt < 6) color = "#f59e0b";
    else if (sun.alt >= -6 && sun.alt < -4) color = "#2563eb";
    else if (sun.alt >= -18 && sun.alt < -6) color = "#172554";
    else color = (gc.alt > 5 && moon.alt < 0) ? "#a855f7" : "#090d16";
    bctx.fillStyle = color;
    bctx.fillRect((m / 1440) * W, 0, Math.ceil((6 / 1440) * W), 7);
  }
}

const canvas = document.getElementById("radarCanvas");
const ctx = canvas.getContext("2d");

function drawRadarCanvas(sun, moon, gc, sunRS, moonRS, sunTrack, gcTrack) {
  if (visualMode !== "radar") return;
  const stage = document.getElementById("visualStage");
  const dpr = window.devicePixelRatio || 1;
  const rect = stage.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;

  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const W = rect.width, H = rect.height;
  const cx = W / 2, cy = H / 2 + 12;
  const R = Math.max(85, Math.min(W, H) * 0.40);
  ctx.clearRect(0, 0, W, H);

  [0, 30, 60].forEach(alt => {
    const r = R * (1 - alt / 90);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = alt === 0 ? "#334155" : "#1e293b";
    ctx.lineWidth = alt === 0 ? 2 : 1;
    ctx.stroke();
  });

  for (let deg = 0; deg < 360; deg += 30) {
    const rad = (deg - 90) * RAD;
    const tx = cx + Math.cos(rad) * (R + 16);
    const ty = cy + Math.sin(rad) * (R + 16);
    ctx.fillStyle = deg === 0 ? "#ef4444" : "#cbd5e1";
    ctx.font = deg % 90 === 0 ? "bold 14px sans-serif" : "12px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(deg === 0 ? "N" : deg === 90 ? "E" : deg === 180 ? "S" : deg === 270 ? "W" : `${deg}°`, tx, ty);
  }

  const camAz = parseInt(document.getElementById("camAzSlider").value, 10);
  const hfovDeg = cameraLens().horizontal;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, R, (camAz - hfovDeg / 2 - 90) * RAD, (camAz + hfovDeg / 2 - 90) * RAD);
  ctx.closePath();
  ctx.fillStyle = "rgba(34, 211, 238, 0.18)";
  ctx.fill();
  ctx.strokeStyle = "#22d3ee";
  ctx.lineWidth = 2;
  ctx.stroke();

  const polarToXY = (az, alt) => {
    const r = R * (1 - Math.max(-10, Math.min(90, alt)) / 90);
    const rad = (az - 90) * RAD;
    return [cx + Math.cos(rad) * r, cy + Math.sin(rad) * r];
  };

  const drawBody = (az, alt, color, radius, label) => {
    const [bx, by] = polarToXY(az, alt);
    ctx.beginPath();
    ctx.arc(bx, by, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(`${label} (${az.toFixed(0)}°/${alt.toFixed(0)}°)`, bx + radius + 5, by + 4);
  };

  const drawRay = (az, alt, color, dashed = false) => {
    const [x, y] = polarToXY(az, alt);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(x, y);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.7;
    if (dashed) ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.restore();
  };
  drawRay(camAz, 0, "#22d3ee", true);
  drawRay(gc.az, gc.alt, "#c084fc", true);
  drawRay(moon.az, moon.alt, "#38bdf8");
  drawRay(sun.az, sun.alt, "#fbbf24");
  if (layerPrefs.target && hasTargetBearing()) {
    drawRay(targetGeoMetrics.az, 0, "#34d399", true);
    drawBody(targetGeoMetrics.az, 0, "#34d399", 4, "目標方位");
  }

  drawBody(gc.az, gc.alt, "#c084fc", 7, "🌌銀心");
  drawBody(moon.az, moon.alt, "#38bdf8", 7.5, `🌙月${moon.illum.toFixed(0)}%`);
  drawBody(sun.az, sun.alt, "#fbbf24", 9, "☀️太陽");
}

function nudgeAzimuth(delta) {
  const slider = document.getElementById("camAzSlider");
  slider.value = (parseInt(slider.value, 10) + delta + 360) % 360;
  onAzimuthInput();
}

function onAzimuthInput() {
  scheduleRender();
  clearTimeout(demDebounceTimer);
  demDebounceTimer = setTimeout(() => {
    computeTerrainHorizon(planner.spot.lat, planner.spot.lon, planner.spot.elev, parseInt(document.getElementById("camAzSlider").value, 10));
  }, 450);
}

function onAzimuthCommit() {
  clearTimeout(demDebounceTimer);
  computeTerrainHorizon(planner.spot.lat, planner.spot.lon, planner.spot.elev, parseInt(document.getElementById("camAzSlider").value, 10));
}

function onFocalOrTargetChanged() {
  dailyAstroCache.key = "";
  updateAll(true);
}

function snapAzimuthTo(target) {
  let az = 90;
  if (target === "sunrise" && lastSunRS.rise) az = Math.round(lastSunRS.rise.az);
  else if (target === "sunset" && lastSunRS.set) az = Math.round(lastSunRS.set.az);
  else if (target === "gc") az = Math.round(lastGcPos.az);
  document.getElementById("camAzSlider").value = (az + 360) % 360;
  updateAll(true);
  computeTerrainHorizon(planner.spot.lat, planner.spot.lon, planner.spot.elev, (az + 360) % 360);
}

function formatSpotElevation(elev) {
  return Number.isFinite(elev) ? `海拔 ${elev}m` : "海拔未取得";
}

function updateAll(forceAllPanels = false) {
  invalidateWeatherPopup();
  const dateStr = planner.date;
  const mins = planner.minutes;
  const hh = String(Math.floor(mins / 60)).padStart(2, "0");
  const mm = String(mins % 60).padStart(2, "0");
  document.getElementById("timeDisplay").textContent = `${hh}:${mm}`;

  const camAz = parseInt(document.getElementById("camAzSlider").value, 10);
  document.getElementById("camAzLabel").textContent = `${camAz}°`;
  document.getElementById("hudAzVal").textContent = `${camAz}° (${getCompassDirName(camAz)})`;

  const utcDate = new Date(Date.parse(`${dateStr}T${hh}:${mm}:00+08:00`));
  const sun = getSunPosition(planner.spot.lat, planner.spot.lon, utcDate);
  const moon = getMoonPosition(planner.spot.lat, planner.spot.lon, utcDate);
  const gc = getGalacticCenterPosition(planner.spot.lat, planner.spot.lon, utcDate);
  lastGcPos = gc;
  updateAstroLegend(sun, moon, gc);

  const astroData = ensureDailyAstroCache(dateStr);
  lastSunRS = astroData.sunRS;
  renderMapWind();
  syncRegionalWind();
  renderFireCloudPanel();
  renderSmokeForecast(`${dateStr}T${hh}:00`);
  updateTdxStatus();

  if (cachedTimelineDate !== dateStr) {
    renderColorTimelineBar(dateStr);
    cachedTimelineDate = dateStr;
  }

  const mobile = isMobileViewport();
  const isMapTabActive = !!document.body.dataset.view || !mobile || document.body.classList.contains("mobile-tab-map");
  const isDataTabActive = !!document.body.dataset.view || !mobile || document.body.classList.contains("mobile-tab-data");

  if (forceAllPanels || isDataTabActive) {
    updateTargetMetrics(sun, astroData);
    const rsStr = `${astroData.sunRS.rise ? astroData.sunRS.rise.time : "--:--"} / ${astroData.sunRS.set ? astroData.sunRS.set.time : "--:--"}`;
    document.getElementById("sunRiseSet").textContent = rsStr;
    document.getElementById("heroSunRS").textContent = rsStr;
    document.getElementById("sunNowText").textContent = `方位 ${sun.az.toFixed(1)}° / 仰角 ${sun.alt.toFixed(1)}°`;
    document.getElementById("moonRiseSet").textContent = `${astroData.moonRS.rise ? astroData.moonRS.rise.time : "--:--"} / ${astroData.moonRS.set ? astroData.moonRS.set.time : "--:--"}`;
    document.getElementById("moonNowText").textContent = `照明 ${moon.illum.toFixed(0)}% / 仰角 ${moon.alt.toFixed(1)}°`;
    document.getElementById("gcNowText").textContent = `方位 ${gc.az.toFixed(1)}° / 仰角 ${gc.alt.toFixed(1)}°`;
    document.getElementById("heroGcPos").textContent = `${gc.az.toFixed(0)}° / ${gc.alt.toFixed(1)}°`;
    document.getElementById("gcStatusText").textContent = gc.alt > 0 ? "✨ 銀心已升出地平線" : "🌑 銀心位於地平線下";

    const activeShower = activeMeteorShower(dateStr, METEOR_SHOWERS);
    if (activeShower) {
      const radPos = raDecToAltAz(activeShower.ra, activeShower.dec, planner.spot.lat, planner.spot.lon, toJulianDate(utcDate));
      document.getElementById("meteorNameText").textContent = `${activeShower.name} (ZHR ${activeShower.zhr})`;
      document.getElementById("meteorPosText").textContent = `方位 ${radPos.az.toFixed(1)}° / 仰角 ${radPos.alt.toFixed(1)}°`;
    } else {
      document.getElementById("meteorNameText").textContent = "無主要極大期";
      document.getElementById("meteorPosText").textContent = "輻射點: --";
    }
    renderHourlyWeather();
    if (currentDemProfile) renderDemAnalytics();
  }

  if (isMapTabActive || (forceAllPanels && !document.body.dataset.view)) {
    if (visualMode === "map") updateMapOverlays(sun, moon, gc, astroData.sunRS);
    else {
      const { sunTrack, gcTrack } = getDailyTracksCached(dateStr);
      drawRadarCanvas(sun, moon, gc, astroData.sunRS, astroData.moonRS, sunTrack, gcTrack);
    }
  }
}

function toggleRedNight() {
  document.body.classList.toggle("red-night");
  updateAll(true);
}

function lockCameraToTarget() {
  if (!hasTargetBearing()) return;
  const az = Math.round(targetGeoMetrics.az) % 360;
  document.getElementById("camAzSlider").value = az;
  updateAll(true);
  computeTerrainHorizon(planner.spot.lat, planner.spot.lon, planner.spot.elev, az);
  showToast(`鏡頭已對準目標 (${az}°)`);
}

async function fetchPointElevation(lat, lon, fallback = 0) {
  try {
    const j = await safeOpenMeteoFetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}`, 5000);
    if (Array.isArray(j?.elevation) && isValidNum(j.elevation[0], -100, 6000)) return Math.round(j.elevation[0]);
  } catch (e) {}
  return fallback;
}

function toggleCwaRadarLayer() {
  const chk = document.getElementById("chkCwaRadar");
  const note = document.getElementById("radarStatusNote");
  if (!map) return;
  if (!chk.checked) {
    if (cwaRadarOverlay && map.hasLayer(cwaRadarOverlay)) map.removeLayer(cwaRadarOverlay);
    if (note) note.textContent = "";
    return;
  }
  const radarUrl = `https://www.cwa.gov.tw/Data/radar/CV1_3600.png?t=${Date.now()}`;
  if (cwaRadarOverlay && map.hasLayer(cwaRadarOverlay)) map.removeLayer(cwaRadarOverlay);
  cwaRadarOverlay = L.imageOverlay(radarUrl, [[19.5, 117.5], [27.0, 125.0]], { opacity: 0.9, className: "cwa-radar-layer", zIndex: 250 });
  cwaRadarOverlay.on("load", () => { if (note) note.innerHTML = `<span style="color:#34d399;">✅ 雷達已覆蓋</span>`; });
  cwaRadarOverlay.on("error", () => { if (note) note.innerHTML = `<span style="color:#fb923c;">⚠️ 雷達載入失敗</span>`; });
  cwaRadarOverlay.addTo(map);
}

function escapeHtmlStr(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

let lastPlaceCandidates = [], lastSettingsCandidates = [], lastSaveModalCandidates = [];

async function searchTaiwanCandidates(query) {
  const q = (query || "").trim();
  if (!q) return [];
  const coordMatch = q.match(/(-?\d+\.\d+)\s*[,，\s]\s*(-?\d+\.\d+)/);
  if (coordMatch) {
    const lat = parseFloat(coordMatch[1]), lon = parseFloat(coordMatch[2]);
    const elev = await fetchPointElevation(lat, lon);
    return [{ sourceTag: "座標", title: `自訂座標 (${lat.toFixed(4)}, ${lon.toFixed(4)})`, detail: `海拔約 ${elev}m`, lat, lon, elev, az: null }];
  }
  const results = [], qLower = q.toLowerCase();
  customSpots.forEach(s => {
    if ((s.name || "").toLowerCase().includes(qLower)) results.push({ sourceTag: "⭐ 收藏", title: s.name, detail: `${s.lat.toFixed(4)}°N, ${s.lon.toFixed(4)}°E ｜ ${formatSpotElevation(s.elev)}`, lat: s.lat, lon: s.lon, elev: s.elev, az: s.az ?? null });
  });
  TAIWAN_SPOTS.forEach(s => {
    if ((s.name || "").toLowerCase().includes(qLower)) results.push({ sourceTag: "🏔️ 內建", title: s.name, detail: `${s.lat.toFixed(4)}°N, ${s.lon.toFixed(4)}°E ｜ ${formatSpotElevation(s.elev)}`, lat: s.lat, lon: s.lon, elev: s.elev, az: s.az ?? null });
  });
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=8&countrycodes=tw&q=${encodeURIComponent(q)}`, { headers: { "Accept-Language": "zh-TW" } });
    const arr = await res.json();
    if (Array.isArray(arr)) {
      arr.forEach(item => {
        const lat = parseFloat(item.lat), lon = parseFloat(item.lon);
        if (!isValidNum(lat, -90, 90) || !isValidNum(lon, -180, 180)) return;
        const rawParts = (item.display_name || "").split(",").map(p => p.trim()).filter(Boolean);
        const filtered = rawParts.filter(p => p !== "臺灣" && p !== "台灣" && !/^\d{3,6}$/.test(p));
        results.push({ sourceTag: "🗺️ 地標", title: item.name || rawParts[0] || q, detail: `${filtered.reverse().join(" › ")} (${lat.toFixed(4)}, ${lon.toFixed(4)})`, lat, lon, elev: null, az: null });
      });
    }
  } catch (e) {}
  return results;
}

function renderCandidateDropdown(containerId, list, onSelectFnName, onCloseFnName) {
  const box = document.getElementById(containerId);
  if (!box) return;
  if (!list || list.length === 0) { box.style.display = "none"; return; }
  box.innerHTML = `<div class="search-results-head"><span>找到 ${list.length} 筆結果：</span><button type="button" onclick="${onCloseFnName}()" style="background:transparent;border:none;color:#94a3b8;cursor:pointer;">✕</button></div>` +
    list.map((item, idx) => `<div class="search-result-item" onclick="${onSelectFnName}(${idx})"><div class="search-result-title"><span style="color:#38bdf8;font-size:11.5px;margin-right:4px;">[${escapeHtmlStr(item.sourceTag)}]</span>${escapeHtmlStr(item.title)}</div><div class="search-result-sub">${escapeHtmlStr(item.detail)}</div></div>`).join("");
  box.style.display = "block";
}

let mapSearchSequence = 0;
let lastMapCandidates = [];

function mapSearchCoordinates(value) {
  const match = value.trim().match(/^([+-]?\d+(?:\.\d+)?)\s*(?:[,，]\s*|\s+)([+-]?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

function readMapSearchInput(value) {
  const point = mapSearchCoordinates(value);
  if (point) return { point };
  if (!/^https?:\/\//i.test(value)) return { query: value };
  let url;
  try {
    url = new URL(value);
  } catch {
    return {};
  }
  const host = url.hostname;
  if (host === "maps.app.goo.gl" || (host === "goo.gl" && url.pathname.startsWith("/maps/")) ||
      (host === "g.co" && url.pathname.startsWith("/kgs/"))) return { url };
  if (!/^(?:(?:www|maps)\.)?google\.(?:com|com\.tw)$/.test(host) ||
      !(host.startsWith("maps.") || /^\/maps(?:\/|$)/.test(url.pathname))) return {};

  const path = url.pathname.split("/");
  const locationIndex = path.findIndex(part => part === "place" || part === "search");
  let pathName = path[locationIndex + 1] || "";
  try { pathName = decodeURIComponent(pathName.replace(/\+/g, " ")); } catch {}
  if (locationIndex < 0 || pathName.startsWith("@") || pathName.startsWith("data=")) pathName = "";
  const urlQuery = url.searchParams.get("query") || url.searchParams.get("q") || "";
  const pin = url.href.match(/!3d([+-]?\d+(?:\.\d+)?)!4d([+-]?\d+(?:\.\d+)?)/);
  const pinPoint = pin && mapSearchCoordinates(`${pin[1]},${pin[2]}`);
  const coordinates = pinPoint || mapSearchCoordinates(urlQuery || pathName);
  if (coordinates) return { point: coordinates, title: pathName && !mapSearchCoordinates(pathName) ? pathName : "", url };
  return { query: urlQuery || pathName, url };
}

// Local suggestions are available without a network request or opening the keyboard.
function previewMapSpots() {
  const input = document.getElementById("mapSearchInput");
  const query = input.value.trim().toLocaleLowerCase();
  const status = document.getElementById("mapSearchStatus");
  const groups = [["收藏", customSpots], ["台灣機位", TAIWAN_SPOTS]];
  lastMapCandidates = groups.flatMap(([sourceTag, spots]) => spots
    .filter(s => (s.name || "").toLocaleLowerCase().includes(query))
    .map(s => ({ sourceTag, title: s.name, detail: formatSpotElevation(s.elev),
      lat: s.lat, lon: s.lon, elev: s.elev, az: s.az ?? null })));
  status.textContent = query ? "" : "選擇機位，或輸入地名搜尋";
  renderCandidateDropdown("mapSearchResults", lastMapCandidates, "selectMapSearchCandidate", "closeMapSearchDropdown");
}

function closeMapSearchDropdown() {
  document.getElementById("mapSearchResults").style.display = "none";
}

async function placeMapSearchResult(item, mode, openCard = true) {
  closeMapPanels();
  const revision = ++mapPickRevision;
  if (mode === "inspect") {
    map.setView([item.lat, item.lon], Math.max(map.getZoom(), 12), { animate: false });
    return showWeatherPointPopup(item.lat, item.lon, revision);
  }
  const elev = item.elev ?? null;
  if (mode === "target") {
    setMapTarget(item.lat, item.lon, elev,item.title);
    viewAim();
    showToast(`已設定目標：${item.title}`);
  } else {
    setLocation(item.lat, item.lon, elev, item.az, item.title, true);
    if (map && mode === "camera" && openCard) {
      showWeatherPointPopup(item.lat, item.lon, mapPickRevision, false, true);
    } else {
      showToast(`已設定機位：${item.title}`);
    }
    if (!Number.isFinite(elev)) {
      // Only a new spot (even at the same coordinates) supersedes elevation, not a tool switch.
      const selected = planner.spot;
      fetchPointElevation(item.lat, item.lon, null).then(height => {
        if (!Number.isFinite(height) || planner.spot !== selected) return;
        planner.selectSpot(item.lat, item.lon, height, planner.spot.label);
        rd("coordDisplay").textContent = `${item.lat.toFixed(4)}°N, ${item.lon.toFixed(4)}°E ｜ ${formatSpotElevation(height)}`;
        computeTerrainHorizon(item.lat, item.lon, height, parseInt(rd("camAzSlider").value, 10));
        updateAll(true);
      }).catch(() => {});
    }
  }
}

async function selectMapSearchCandidate(index) {
  const item = lastMapCandidates[index];
  if (!item) return;
  closeMapSearchDropdown();
  const isSpot = ["收藏", "台灣機位", "⭐ 收藏", "🏔️ 內建"].includes(item.sourceTag);
  await placeMapSearchResult(item, isSpot && mapClickMode !== "inspect" ? "spot" : mapClickMode);
}

async function submitMapSearch(event) {
  event.preventDefault();
  const input = document.getElementById("mapSearchInput");
  const value = input.value.trim();
  const status = document.getElementById("mapSearchStatus");
  if (!value) {
    input.focus();
    return;
  }
  const sequence = ++mapSearchSequence;
  lastMapCandidates = [];
  closeMapSearchDropdown();
  const parsed = readMapSearchInput(value);
  if (parsed.point) {
    const { lat, lon } = parsed.point;
    status.textContent = "";
    input.blur();
    await placeMapSearchResult({ lat, lon, title: parsed.title || `${lat.toFixed(4)}, ${lon.toFixed(4)}` }, mapClickMode);
    return;
  }
  if (!parsed.query) {
    if (parsed.url) {
      const link = document.createElement("a");
      link.textContent = "開啟原地圖連結";
      link.href = parsed.url.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.style.color = "#7dd3fc";
      status.replaceChildren(link, "，再複製圖釘座標貼回。");
    } else {
      status.textContent = "請輸入地名、經緯度或 Google Maps 連結。";
    }
    return;
  }
  status.textContent = "搜尋中…";
  input.blur();
  const results = await searchTaiwanCandidates(parsed.query);
  if (sequence !== mapSearchSequence || input.value.trim() !== value) return;
  lastMapCandidates = results;
  status.textContent = results.length ? "" : "找不到地點，可貼上經緯度或含座標的地圖網址。";
  renderCandidateDropdown("mapSearchResults", results, "selectMapSearchCandidate", "closeMapSearchDropdown");
}

function closePlaceSearchDropdown() { document.getElementById("placeSearchResults").style.display = "none"; }
async function selectPlaceCandidate(idx) {
  const item = lastPlaceCandidates[idx];
  if (!item) return;
  closePlaceSearchDropdown();
  const elev = item.elev ?? await fetchPointElevation(item.lat, item.lon, null);
  setLocation(item.lat, item.lon, elev, item.az, item.title, true);
  showToast(`✅ 已定位：${item.title}（${formatSpotElevation(elev)}）`);
}
async function searchPlaceOrCoords() {
  const q = document.getElementById("placeSearchInput").value.trim();
  if (!q) return;
  const list = await searchTaiwanCandidates(q);
  if (list.length === 0) { closePlaceSearchDropdown(); showToast("⚠️ 找不到該地點"); return; }
  lastPlaceCandidates = list;
  renderCandidateDropdown("placeSearchResults", list, "selectPlaceCandidate", "closePlaceSearchDropdown");
}

function closeSettingsSearchDropdown() { document.getElementById("settingsSearchResults").style.display = "none"; }
async function selectSettingsCandidate(idx) {
  const item = lastSettingsCandidates[idx];
  if (!item) return;
  closeSettingsSearchDropdown();
  const elev = item.elev ?? await fetchPointElevation(item.lat, item.lon, null);
  document.getElementById("inputPlaceName").value = item.title;
  document.getElementById("inputLat").value = item.lat.toFixed(4);
  document.getElementById("inputLon").value = item.lon.toFixed(4);
  document.getElementById("inputElev").value = elev ?? "";
}
async function lookupPlaceInSettings() {
  const q = document.getElementById("inputPlaceName").value.trim();
  if (!q) return;
  lastSettingsCandidates = await searchTaiwanCandidates(q);
  renderCandidateDropdown("settingsSearchResults", lastSettingsCandidates, "selectSettingsCandidate", "closeSettingsSearchDropdown");
}

function closeSaveModalSearchDropdown() { document.getElementById("saveModalSearchResults").style.display = "none"; }
async function selectSaveModalCandidate(idx) {
  const item = lastSaveModalCandidates[idx];
  if (!item) return;
  closeSaveModalSearchDropdown();
  const elev = item.elev ?? await fetchPointElevation(item.lat, item.lon, null);
  saveDraft = {lat:item.lat, lon:item.lon, elev};
  document.getElementById("saveSpotNameInput").value = item.title;
  document.getElementById("saveSpotCoordPreview").textContent = `座標：${item.lat.toFixed(4)}°N, ${item.lon.toFixed(4)}°E ｜ 海拔 ${elev}m`;
}
async function lookupPlaceInSaveModal() {
  const q = document.getElementById("saveSpotNameInput").value.trim();
  if (!q) return;
  lastSaveModalCandidates = await searchTaiwanCandidates(q);
  renderCandidateDropdown("saveModalSearchResults", lastSaveModalCandidates, "selectSaveModalCandidate", "closeSaveModalSearchDropdown");
}

function rebuildSpotSelect(selectedVal) {
  const sel = document.getElementById("spotSelect");
  let htmlOpt = `<optgroup label="⭐ 我的收藏機位 (${customSpots.length})">`;
  customSpots.forEach((s, idx) => { htmlOpt += `<option value="custom:${idx}">${escapeHtmlStr(s.name)}（${formatSpotElevation(s.elev)}）</option>`; });
  htmlOpt += `</optgroup><optgroup label="🏔️ 台灣經典攝影機位 (${TAIWAN_SPOTS.length})">`;
  TAIWAN_SPOTS.forEach((s, idx) => { htmlOpt += `<option value="builtin:${idx}">${escapeHtmlStr(s.name)}</option>`; });
  htmlOpt += `</optgroup>`;
  sel.innerHTML = htmlOpt;
  if (selectedVal) sel.value = selectedVal;
  document.getElementById("customSpotCountTag").textContent = `已收藏 ${customSpots.length} 處`;
}

function openSpotPicker() {
  rd("spotPickerSearch").value="";
  renderSpotPicker();
  rd("spotPickerDialog").showModal();
}
function renderSpotPicker() {
  const query=rd("spotPickerSearch").value.trim().toLocaleLowerCase();
  const list=rd("spotPickerList");
  list.replaceChildren();
  for (const [title,prefix,spots] of [["我的收藏","custom",customSpots],["台灣機位","builtin",TAIWAN_SPOTS]]) {
    const matches=spots.map((spot,index)=>({spot,index})).filter(({spot})=>spot.name.toLocaleLowerCase().includes(query));
    if (!matches.length) continue;
    const heading=document.createElement("div");heading.className="spot-picker-group";heading.textContent=title;list.append(heading);
    for (const {spot,index} of matches) {
      const button=document.createElement("button");button.type="button";
      button.textContent=spot.name;
      button.addEventListener("click",()=>{
        rd("spotSelect").value=prefix+":"+index;
        rd("spotPickerDialog").close();
        selectSpotFromDropdown();
      });
      const row=document.createElement("div");
      row.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px";
      const nav=document.createElement("a");
      nav.textContent="導航";
      nav.setAttribute("aria-label","導航到 "+spot.name);
      nav.href="https://www.google.com/maps/dir/?api=1&destination="+encodeURIComponent(spot.lat+","+spot.lon);
      nav.style.cssText="display:flex;align-items:center;justify-content:center;min-height:44px;padding:0 12px;border:1px solid #36516a;border-radius:8px;background:#164e63;color:#fff;text-decoration:none";
      row.append(button,nav);
      list.append(row);
    }
  }
  if (!list.children.length) list.textContent="沒有符合的機位";
}

async function selectSpotFromDropdown() {
  const select = document.getElementById("spotSelect");
  const value = select.value;
  if(value==="current"){smartLocateUser();return;}
  const isCustom = value.startsWith("custom:");
  document.getElementById("updateSpotBtn").disabled = !isCustom;
  document.getElementById("deleteSpotBtn").disabled = !isCustom;
  const index = Number.parseInt(value.split(":")[1], 10);
  const spot = isCustom ? customSpots[index] : TAIWAN_SPOTS[index];
  if (!spot || !Number.isFinite(spot.lat) || !Number.isFinite(spot.lon)) return;

  const revision = ++mapPickRevision;
  const focal=supportedSpotFocal(spot.focal);
  if (focal) document.getElementById("focalSelect").value = focal;
  setLocation(spot.lat, spot.lon, spot.elev, spot.az ?? (isCustom ? 90 : null), spot.name, true);

  if (Number.isFinite(spot.elev)) return;
  const elevation = await fetchPointElevation(spot.lat, spot.lon, null);
  if (revision+1 !== mapPickRevision || select.value !== value || !Number.isFinite(elevation)) return;
  if (planner.spot.lat !== spot.lat || planner.spot.lon !== spot.lon) return;
  setLocation(spot.lat, spot.lon, elevation, null, spot.name, false);
}

let saveDraft;
function openSaveSpotModal() {
  const error=rd("saveSpotError");error.hidden=true;error.textContent="";
  saveDraft=planner.spot;
  document.getElementById("saveSpotNameInput").value = planner.spot.label.replace(/^📍\s*/, "");
  document.getElementById("saveSpotCoordPreview").textContent = `座標：${planner.spot.lat.toFixed(4)}°N, ${planner.spot.lon.toFixed(4)}°E ｜ ${formatSpotElevation(planner.spot.elev)}`;
  openModal("saveModal");
  const input=rd("saveSpotNameInput");
  input.focus();input.select();
}

function currentCustomSpotParams(spot,name){
  return normalizeCustomSpot({name,lat:spot?.lat,lon:spot?.lon,elev:spot?.elev,
    az:rd("camAzSlider").valueAsNumber,focal:supportedSpotFocal(rd("focalSelect").value)});
}
function selectedCustomIndex(){
  const value=rd("spotSelect").value;
  if(!/^custom:\d+$/.test(value))return -1;
  const index=Number(value.slice(7));return Number.isSafeInteger(index)&&index<customSpots.length?index:-1;
}
function spotStorageFailure(e){showToast("⚠️ "+(e?.message||"無法儲存收藏"));renderSpotImportPanel()}
function confirmSaveCustomSpot(){
  const name=rd("saveSpotNameInput").value.trim()||"自訂機位 "+(customSpots.length+1);
  try{
    const row=currentCustomSpotParams(saveDraft,name);
    commitCustomSpots([row,...customSpots]);
    rebuildSpotSelect("custom:0");selectSpotFromDropdown();closeModal("saveModal");showToast("⭐ 已收藏「"+row.name+"」");
  }catch(e){
    const error=rd("saveSpotError");
    error.textContent="無法儲存："+(e?.message||"請重試")+"。輸入內容已保留。";
    error.hidden=false;
  }
}
function updateSelectedCustomSpot(){
  const index=selectedCustomIndex();if(index<0)return;
  try{
    const next=customSpots.slice();next[index]=currentCustomSpotParams(planner.spot,next[index].name);
    commitCustomSpots(next);rebuildSpotSelect("custom:"+index);showToast("💾 已更新目前收藏機位參數");
  }catch(e){spotStorageFailure(e)}
}
let deleteSpotDraft=null;
function openDeleteSpotModal(){
  const index=selectedCustomIndex();if(index<0)return;
  deleteSpotDraft={index,row:customSpots[index]};
  rd("deleteModalDesc").textContent="確定要刪除「"+deleteSpotDraft.row.name+"」嗎？";openModal("deleteModal");
}
function confirmDeleteCustomSpot(){
  const draft=deleteSpotDraft;deleteSpotDraft=null;
  if(!draft||selectedCustomIndex()!==draft.index||customSpots[draft.index]!==draft.row){closeModal("deleteModal");showToast("收藏已變動，請重新選擇");return}
  try{
    commitCustomSpots(customSpots.filter((_,i)=>i!==draft.index));
    rebuildSpotSelect(customSpots.length?"custom:0":"builtin:0");selectSpotFromDropdown();closeModal("deleteModal");showToast("🗑️ 已刪除自訂機位");
  }catch(e){closeModal("deleteModal");spotStorageFailure(e)}
}
function applyManualCoords(alsoSave){
  try{
    const spot={lat:rd("inputLat").valueAsNumber,lon:rd("inputLon").valueAsNumber,
      elev:rd("inputElev").value===""?null:rd("inputElev").valueAsNumber};
    const row=currentCustomSpotParams(spot,rd("inputPlaceName").value.trim()||"自訂機位");
    if(alsoSave)commitCustomSpots([row,...customSpots]);
    setLocation(row.lat,row.lon,row.elev,null,row.name,true);
    if(alsoSave){rebuildSpotSelect("custom:0");showToast("⭐ 已收藏「"+row.name+"」")}
    closeModal("settingsModal");
  }catch(e){spotStorageFailure(e)}
}
function downloadSpotJson(text,name){
  const a=document.createElement("a"),url=URL.createObjectURL(new Blob([text],{type:"application/json"}));
  a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
function exportCustomSpotsJson(){downloadSpotJson(JSON.stringify(customSpots,null,2),"tw-sunsurveyor-spots.json")}
let spotImportSerial=0,pendingSpotImport=null,spotRecoveryExported=false,spotImportReading=false;
function renderSpotImportPanel(){
  const panel=rd("spotRecoveryPanel");if(!panel)return;
  panel.hidden=customSpotsRecoveryRaw===null;
  rd("spotRecoveryStatus").textContent=customSpotsRecoveryRaw===null?"":"收藏原檔未變更，已讀出 "+customSpots.length+" 筆有效機位；"+customSpotsRecoveryIssue+"。請先下載原始檔再修復。";
  rd("spotRepair").disabled=!spotRecoveryExported;
  rd("spotImportConfirm").disabled=!pendingSpotImport||customSpotsRecoveryRaw!==null;
  rd("spotImportCancel").disabled=!pendingSpotImport&&!spotImportReading;
}
function exportOriginalSpotJson(){
  if(customSpotsRecoveryRaw===null)return;
  downloadSpotJson(customSpotsRecoveryRaw,"tw-sunsurveyor-spots-original.json");
  spotRecoveryExported=true;renderSpotImportPanel();
}
function repairCustomSpotStorage(){
  if(customSpotsRecoveryRaw===null||!spotRecoveryExported)return;
  if(!window.confirm("僅保留目前可驗證的 "+customSpots.length+" 筆機位？請確認已下載原始備份。"))return;
  try{
    commitCustomSpots(customSpots,{repair:true});spotRecoveryExported=false;
    rebuildSpotSelect(rd("spotSelect").value);rd("spotImportStatus").textContent="原始備份已保留於你的下載檔；本機收藏已修復。";renderSpotImportPanel();
  }catch(e){rd("spotImportStatus").textContent=e.message;renderSpotImportPanel()}
}
function triggerImportSpotsJson(){rd("importJsonInput").click()}
function cancelSpotImport(){
  ++spotImportSerial;pendingSpotImport=null;spotImportReading=false;rd("spotImportStatus").textContent="";renderSpotImportPanel();
}
async function handleImportSpotsJson(ev){
  const file=ev.target.files?.[0];ev.target.value="";
  if(!file)return;
  const serial=++spotImportSerial;pendingSpotImport=null;spotImportReading=true;
  rd("spotImportStatus").textContent="檢查機位檔案…";renderSpotImportPanel();
  try{
    if(file.size>MAX_SPOT_JSON_BYTES)throw Error("機位檔案最多 512 KB");
    const rows=parseSpotFile(await file.text());if(serial!==spotImportSerial)return;
    const plan=planSpotImport(customSpots,rows);
    pendingSpotImport=plan.added?rows:null;
    rd("spotImportStatus").textContent="檔案 "+rows.length+" 筆；將新增 "+plan.added+" 筆、略過 "+plan.duplicate+" 筆完全相同機位。原有收藏不刪除。"+(plan.added?" 請確認合併。":" 無需變更。");
  }catch(e){if(serial===spotImportSerial)rd("spotImportStatus").textContent="匯入失敗："+(e?.message||"無法讀取檔案")+"；原收藏不變。"}
  if(serial===spotImportSerial){spotImportReading=false;renderSpotImportPanel()}
}
function confirmSpotImport(){
  if(!pendingSpotImport)return;
  try{
    const plan=planSpotImport(customSpots,pendingSpotImport);
    if(plan.added)commitCustomSpots(plan.rows);
    pendingSpotImport=null;rebuildSpotSelect(rd("spotSelect").value);
    rd("spotImportStatus").textContent="合併完成：新增 "+plan.added+" 筆、略過 "+plan.duplicate+" 筆，原收藏保留。";renderSpotImportPanel();
  }catch(e){rd("spotImportStatus").textContent="無法合併："+e.message;renderSpotImportPanel()}
}

function refreshNetworkState(){
  isBrowserOnline=navigator.onLine;
  updateDataModeBanner();renderHourlyWeather(true);renderCwaNearestStations();
  renderTidePanel();renderMarinePanel();renderAdvancedWeatherPanel();renderPrivateStatusButton();
  renderCwaTownCache();
}
window.addEventListener("online",refreshNetworkState);
window.addEventListener("offline",refreshNetworkState);

window.addEventListener("resize", () => {
  syncSpotMapLayout();
  cachedTimelineDate = "";
  updateAll(true);
});


try{readSize(localStorage.getItem('tw_read_size'))}catch{readSize('18')}
initLeafletMap();
syncLayerCheckboxesUI();
const mobileStart=isMobileViewport() || window.matchMedia("(pointer: coarse)").matches;
rebuildSpotSelect(!mobileStart && customSpots.length > 0 ? "custom:0" : "builtin:0");
if(mobileStart){
  const first=TAIWAN_SPOTS[0];
  planner.selectSpot(first.lat,first.lon,first.elev,"預設機位 · "+first.name);
  const picker=rd("spotSelect");
  picker.add(new Option("尚未指定機位","",true,true),0);
  picker.options[0].disabled=true;
}
setNowTime();
if(!mobileStart)selectSpotFromDropdown();
readTab("weather");
if(mobileStart){showReading();smartLocateUser();}
installPhotoBrief(privateMode ? new URL("/api/brief",location.origin).href : "https://tw-sunsurveyor-ai.funwei-yu.workers.dev/brief");
