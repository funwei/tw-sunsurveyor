// 主畫面與地圖讀取同一個台灣時間。比較清單的日期是獨立的篩選條件。
const planner = (() => {
  const date = document.getElementById("datePicker");
  const minute = document.getElementById("minuteSlider");
  let spot;
  function selectSpot(lat, lon, elev, label) {
    // JMA is an explicit query for the previous coordinates, not a background task.
    // The initial selection precedes the JMA script; only cancel on an actual change.
    if (spot && (lat !== spot.lat || lon !== spot.lon)) cancelJmaComparison();
    spot = Object.freeze({
      lat,
      lon,
      elev: Number.isFinite(elev) ? elev : null,
      label: label || spot?.label || "",
    });
  }
  function selectTime(day, minutes = minute.valueAsNumber) {
    if (!day || !Number.isFinite(minutes)) return;
    date.value = day;
    minute.valueAsNumber = Math.max(0, Math.min(1439, Math.round(minutes)));
  }
  function now() {
    const local = new Date(Date.now() + 8 * 3600000);
    selectTime(local.toISOString().slice(0, 10), local.getUTCHours() * 60 + local.getUTCMinutes());
  }
  const initial = TAIWAN_SPOTS[0];
  selectSpot(initial.lat, initial.lon, initial.elev, initial.name);
  return Object.freeze({
    get spot() {
      return spot;
    },
    get date() {
      return date.value;
    },
    get minutes() {
      return minute.valueAsNumber;
    },
    get clock() {
      return fmtMinToHHMM(minute.valueAsNumber);
    },
    selectSpot,
    selectTime,
    now,
  });
})();

function compareSpotKey(spot) {
  return spot.lat + "_" + spot.lon;
}

function nudgeMinutes(delta) {
  planner.selectTime(planner.date, planner.minutes + delta);

  scheduleRender();
}

// Remember the selected shooting spot locally. GPS is requested only by a user action.
function readLastSpot() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY_LAST_STATE) || "null");
    if (!s || !Number.isFinite(s.lat) || !Number.isFinite(s.lon) ||
        Math.abs(s.lat) > 90 || Math.abs(s.lon) > 180 ||
        typeof s.label !== "string" || !s.label.trim()) return null;
    return {lat:s.lat, lon:s.lon, elev:Number.isFinite(s.elev) ? s.elev : null,
      az:Number.isFinite(s.az) && s.az >= 0 && s.az <= 360 ? s.az : null,
      label:s.label.slice(0, 200)};
  } catch { return null; }
}

function rememberSpot(lat, lon, elev, az, label) {
  try {
    localStorage.setItem(STORAGE_KEY_LAST_STATE, JSON.stringify({lat, lon, elev, az, label}));
  } catch {}
}

function setLocation(lat, lon, elev, az, labelName, panMap, skipForecast = false) {
  if (!skipForecast && compareTask) {
    compareTask.controller.abort();
    spotCompareMessages.delete(compareTask.ref);
    compareTask = null;
    ++spotCompareRequestSerial;
  }
  if (lat !== planner.spot.lat || lon !== planner.spot.lon) {
    currentWxData = null;
    remoteWxData = null;
    ++weatherRevision;
    activeWeatherRequest?.controller.abort();
  }
  planner.selectSpot(lat, lon, elev, labelName);
  rememberSpot(lat, lon, elev, az, planner.spot.label);

  ++mapPickRevision;

  if (az !== null && az !== undefined) document.getElementById("camAzSlider").value = Math.round(az);

  document.getElementById("spotTitleLabel").textContent = `📍 ${planner.spot.label}`;
  document.getElementById("coordDisplay").textContent =
    `${planner.spot.lat.toFixed(4)}°N, ${planner.spot.lon.toFixed(4)}°E ｜ ${formatSpotElevation(planner.spot.elev)}`;

  if (map && panMap) map.setView([planner.spot.lat, planner.spot.lon], Math.max(map.getZoom(), 12));

  dailyAstroCache.key = "";
  cachedTimelineDate = "";
  cachedTrackKey = "";
  updateDataModeBanner();
  updateAll(true);
  computeTerrainHorizon(
    planner.spot.lat,
    planner.spot.lon,
    planner.spot.elev,
    parseInt(document.getElementById("camAzSlider").value, 10),
  );
  if (!skipForecast) {
    fetchWeatherForecast(planner.spot.lat, planner.spot.lon, true);
    refreshCwaObservations(false);
  } else {
    refreshCwaObservations(false);
    currentWxData = null;
    remoteWxData = null;
    renderCwaNearestStations();
  }
}

function setNowTime() {
  planner.now();

  dailyAstroCache.key = "";
  cachedTimelineDate = "";
  updateAll(true);
}

function onDateChanged() {
  if (forecastCloudOverlayActive) map?.closePopup();
  dailyAstroCache.key = "";
  cachedTimelineDate = "";
  cachedTrackKey = "";
  updateAll(true);
  fetchWeatherForecast(planner.spot.lat, planner.spot.lon, true);
  runSpotFinderRadar(false);
}

function chooseDay(s) {
  if (!s) return;
  planner.selectTime(s);
  onDateChanged();
  document.querySelector(".control-panel").scrollTop = 0;
}
function chooseHour(v) {
  if (!v) return;
  const [h, m] = v.split(":").map(Number);
  planner.selectTime(planner.date, h * 60 + m);
  updateAll(true);
  const {lat,lon}=planner.spot,key=weatherPointKey(lat,lon);
  if(canRetryMissingHour(key,wxCache.get(key),planner.date+"T"+planner.clock.slice(0,2)+":00"))
    fetchWeatherForecast(lat,lon);
}
