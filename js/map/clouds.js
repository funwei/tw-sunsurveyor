function weatherPointContent(html, lat, lon, isCamera = false) {
  const container = document.createElement("div");
  container.innerHTML = html;
  if (isCamera) return container;
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "設為自選機位";
  button.style.cssText = "display:block;width:100%;min-height:44px;margin-top:10px;font-size:16px;font-weight:600;cursor:pointer";
  button.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    selectMapCameraPoint(lat, lon, false);
  });
  container.appendChild(button);
  return container;
}

// 預報格點、圖例切換、單點查詢與火燒雲光路。
let activeWeatherPopup = null;
function invalidateWeatherPopup(force = false) {
  if (!activeWeatherPopup) return;
  const { popup, stamp } = activeWeatherPopup;
  if (!force && stamp === windFieldHour()) return;
  activeWeatherPopup = null;
  if (map?.hasLayer(popup)) map.closePopup(popup);
}
const WEATHER_POINT_FIELDS = [
  "cloud_cover",
  "cloud_cover_low",
  "cloud_cover_mid",
  "cloud_cover_high",
  "temperature_2m",
  "relative_humidity_2m",
  "visibility",
  "precipitation",
  "precipitation_probability",
  "wind_speed_10m",
  "wind_direction_10m",
];

function weatherIndexForStamp(hourly, stamp) {
  const times = hourly?.time;
  if (!Array.isArray(times) || !times.length) return -1;
  // Do not choose between conflicting rows for the same forecast hour.
  const index = times.indexOf(stamp);
  return index >= 0 && times.lastIndexOf(stamp) === index ? index : -1;
}

async function loadWeatherPointData(lat, lon, stamp, isCurrent = () => true) {
  // Query the exact clicked coordinates. The response also returns the model grid-cell
  // coordinates; never interpolate a few regional samples and present them as this point.
  const gridLat = Number(lat);
  const gridLon = Number(lon);
  // The seven-day window changes at Taiwan midnight, even inside the cache TTL.
  const today = new Date(Date.now() + 28800000).toISOString().slice(0, 10);
  const cacheKey = `${today}:${gridLat.toFixed(5)},${gridLon.toFixed(5)}`;
  const cached = weatherPointCache.get(cacheKey);
  let data = cached && Date.now() - cached.received < WIND_FIELD_TTL ? cached.data : null;
  if (!data) {
    let pending = weatherPointRequests.get(cacheKey);
    if (!pending) {
      const params = new URLSearchParams({
        latitude: gridLat.toFixed(5),
        longitude: gridLon.toFixed(5),
        hourly: WEATHER_POINT_FIELDS.join(","),
        forecast_days: "7",
        timezone: "Asia/Taipei",
        models: "ecmwf_ifs",
      });
      pending = safeOpenMeteoFetch(`https://api.open-meteo.com/v1/forecast?${params}`, 10000)
        .then((result) => {
          weatherPointCache.set(cacheKey, { data: result, received: Date.now() });
          return result;
        })
        .finally(() => weatherPointRequests.delete(cacheKey));
      weatherPointRequests.set(cacheKey, pending);
    }
    try {
      data = await pending;
    } catch (error) {
      // A shared request may outlive this tap. Only a live card needs a backup.
      if (error?.status !== 429 || !isCurrent()) throw error;
      // Reuse the spot cache or its in-flight fallback, without changing the camera.
      try {
        const w = await fetchHourlyWithFallback(lat, lon, {targetHour: stamp});
        const point = forecastWeatherPoint(w, lat, lon, stamp);
        if (!Object.values(point.values).some(Number.isFinite)) throw error;
        point.model = w._source === "MET Norway" ? "備援（Open‑Meteo 限流）" : "ECMWF IFS 快取";
        point.primaryLimited = true;
        point.retryAt = typeof openMeteoCooldownUntil === "number" ? openMeteoCooldownUntil : null;
        return point;
      } catch {
        // Keep the existing single retry for an unavailable or missing forecast hour.
        throw error;
      }
    }
  }
  const hourly = data?.hourly;
  const index = weatherIndexForStamp(hourly, stamp);
  if (index < 0) throw Error("所選時段暫無資料");
  const values = Object.fromEntries(
    WEATHER_POINT_FIELDS.map((key) => {
      const raw = hourly?.[key]?.[index];
      return [key, Number.isFinite(raw) ? raw : null];
    }),
  );
  return {
    values,
    stamp,
    source: "Open‑Meteo ECMWF IFS 單點 API",
    model: "ECMWF IFS HRES 約 9 km",
    retrievedAt: weatherPointCache.get(cacheKey)?.received || Date.now(),
    gridLatitude: data?.latitude,
    gridLongitude: data?.longitude,
    gridInterpolated: false,
  };
}

async function cameraWeatherPoint(lat, lon, stamp) {
  await activeWeatherRequest?.localReady;
  return forecastWeatherPoint(currentWxData, lat, lon, stamp);
}

function forecastWeatherPoint(w, lat, lon, stamp) {
  if (!w || !freshForecast(w) || w._requestLat !== lat || w._requestLon !== lon)
    throw Error("機位預報未取得，請稍後再試");
  const i = weatherIndexForStamp(w, stamp);
  if (i < 0) throw Error("所選時段暫無資料");
  const values = Object.fromEntries(WEATHER_POINT_FIELDS.map(key => {
    const value = w[key]?.[i];
    return [key, Number.isFinite(value) ? value : null];
  }));
  const met = w._source === "MET Norway";
  return {
    values, stamp, source: met ? "MET Norway" : "Open‑Meteo",
    model: met ? "機位預報" : "ECMWF IFS", retrievedAt: w._received,
    gridLatitude: w._gridLatitude, gridLongitude: w._gridLongitude,
  };
}

async function mapTownForecast(spot, stamp, signal) {
  const entry = await loadCwaWeekForecast(spot, signal, false, {keepOtherCounties: true});
  if (!entry || signal.aborted || Date.now() >= entry.expires) return "";
  const d = districts.get(compareSpotKey(spot));
  const loc = entry.list.find(l => l.county === d?.county && l.locationName === d?.town);
  if (!loc) return "";
  const date = stamp.slice(0, 10), minute = Number(stamp.slice(11, 13)) * 60;
  const slot = getCwaPeriod(loc, spot, date, minute);
  const time = raw => new Date(parseCwaTaiwanTime(raw) + 28800000).toISOString().slice(5, 16).replace("T", " ");
  if (!slot) return {gap: "氣象署鄉鎮預報此時段無資料" + cwaNextWeatherHint(loc, date, minute)};
  const range = t => time(t.StartTime || t.startTime) + " 至 " + time(t.EndTime || t.endTime);
  const wind = cwaValue(loc, ["風速"], slot, "WindSpeed", " m/s", 0, 150);
  const entries = [
    ["天氣", cwaValue(loc, ["天氣現象"], slot, "Weather")],
    ["平均溫度", cwaValue(loc, ["平均溫度", "溫度"], slot, "Temperature", "°C")],
    ["平均濕度", cwaValue(loc, ["平均相對濕度", "相對濕度"], slot, "RelativeHumidity", "%", 0, 100)],
    ["風向", cwaValue(loc, ["風向"], slot, "WindDirection")],
    wind !== "暫無資料" ? ["風速", wind]
      : ["最大風速", cwaValue(loc, ["最大風速"], slot, "WindSpeed", " m/s", 0, 150)],
  ];
  const popSlot = getCwaPeriod(loc, spot, date, minute, CWA_POP12_KEYS, CWA_POP12_DURATIONS);
  if (popSlot) {
    const period = range(popSlot);
    entries.push([period === range(slot) ? "時段雨率" : period + " 雨率",
      cwaValue(loc, CWA_POP12_KEYS, popSlot, "ProbabilityOfPrecipitation", "%", 0, 100)]);
  }
  const valid = entries.filter(([, value]) => value !== "暫無資料");
  if (!valid.length) return "";
  return `<div class="weather-point-card"><strong>中央氣象署｜${escapeHtmlStr(d.county + d.town)}</strong>
    <div class="weather-point-time">鄉鎮預報 · ${range(slot)}</div>
    <div>${valid.map(([name, value]) => name + " " + value).join(" · ")}</div></div>`;
}

function openMeteoLimitLabel(deadline, now = Date.now()) {
  const localDay = value => new Date(value + 28800000).toISOString().slice(0,10);
  const time = Number.isFinite(deadline) && deadline > now
    ? new Date(deadline).toLocaleTimeString("zh-TW", {timeZone:"Asia/Taipei",hour:"2-digit",minute:"2-digit",hour12:false})
    : "";
  const day = time && localDay(deadline) !== localDay(now) ? localDay(deadline) + " " : "";
  return "Open-Meteo 已限流（HTTP 429）" + (time ? "，預計 " + day + time + " 後可重試" : "");
}

async function showWeatherPointPopup(lat, lon, revision, retryAfterCooldown = true, isCamera = false) {
  const pointContent = html => weatherPointContent(html, lat, lon, isCamera);
  const stage = document.getElementById("visualStage");
  const size = map.getSize();
  const popup = L.popup({
    maxWidth: Math.max(100, Math.min(300, size.x - 70)),
    maxHeight: Math.max(50, size.y - 76),
    closeButton: true,
    autoPan: true,
    className: "forecast-popup",
  })
    .setLatLng([lat, lon])
    .setContent(pointContent(`<div class="weather-point-card"><strong>📍 ${lat.toFixed(4)}°, ${lon.toFixed(4)}°</strong><div>正在查詢天氣…</div></div>`))
    .openOn(map);
  stage.classList.add("inspect-point");
  const controller = new AbortController();
  let retryTimer = null;
  popup.once("remove", () => {
    if (retryTimer !== null) clearTimeout(retryTimer);
    controller.abort();
    if (activeWeatherPopup?.popup === popup) activeWeatherPopup = null;
    stage.classList.remove("inspect-point");
  });
  const requestedStamp = windFieldHour();
  activeWeatherPopup = { popup, stamp: requestedStamp };
  const isCurrent = () =>
    revision === mapPickRevision && requestedStamp === windFieldHour() && map.hasLayer(popup);
  let town = "", gap = "", modelHtml = "";
  const render = () => {
    if (isCurrent()) popup.setContent(pointContent(gap + town + modelHtml));
  };
  const showModel = html => {
    modelHtml = html;
    render();
  };
  // A cloud-layer tap requests the exact model hour. A town summary cannot
  // supply cloud layers or visibility and must not delay or replace this card.
  const cloudTap = forecastCloudOverlayActive || (selectedWeatherLayer === "clouds" && mapContentMode === "weather");
  if (!cloudTap && typeof cwaAvailable === "function" && cwaAvailable()) {
    const townRequest = mapTownForecast({lat, lon}, requestedStamp, controller.signal)
      .then(result => {
        if (!result || !isCurrent()) return;
        // A coverage notice must not suppress hourly fallback or its retry.
        if (result.gap) gap = '<div class="weather-point-time">' + escapeHtmlStr(result.gap) + '</div>';
        else {
          town = result;
          if (retryTimer !== null) {
            clearTimeout(retryTimer);
            retryTimer = null;
            modelHtml = `<div class="weather-point-time">${lat.toFixed(4)}°, ${lon.toFixed(4)}° · Open‑Meteo 逐時預報限流中</div>`;
          }
        }
        if (modelHtml) render();
      }).catch(() => {}); // The point model remains available outside CWA coverage.
    // Camera forecasts already run for the shooting scores. For inspection,
    // skip an automatic second provider when the town product is ready.
    if (!isCamera) {
      let timer;
      await Promise.race([townRequest, new Promise(resolve => { timer = setTimeout(resolve, 1500); })]);
      clearTimeout(timer);
      if (!isCurrent()) return;
      if (town) {
        const card = pointContent(town + `<div class="weather-point-time">${lat.toFixed(4)}°, ${lon.toFixed(4)}°</div>`);
        const more = document.createElement("button");
        more.type = "button";
        more.style.cssText = "width:100%;min-height:44px;margin-top:8px";
        more.textContent = "查逐時雲層與能見度";
        more.addEventListener("click", event => {
          // Replacing the card detaches this button before Leaflet handles the click.
          // Keep it from reaching the map as another point selection.
          event.preventDefault();
          event.stopPropagation();
          if (!isCurrent()) return;
          showModel('<div class="weather-point-time">正在查詢逐時預報…</div>');
          loadModel();
        }, {once: true});
        card.appendChild(more);
        popup.setContent(card);
        return;
      }
    }
    modelHtml = '<div class="weather-point-time">正在查詢逐時預報…</div>';
    if (town || gap) render();
  }
  return loadModel();

  async function loadModel() {
    try {
      const point = isCamera
        ? await cameraWeatherPoint(lat, lon, requestedStamp)
        : await loadWeatherPointData(lat, lon, requestedStamp, isCurrent);
      if (!isCurrent()) return;
      const value = (key) => point.values[key];
      const fmt = (number, unit, digits = 0) =>
        Number.isFinite(number) ? `${number.toFixed(digits)}${unit}` : "無資料";
      const stamp = point.stamp.replace("T", " ");
      const rows = [
        ["總雲量", fmt(value("cloud_cover"), "%")],
        [
          "低雲 / 中雲 / 高雲",
          `${fmt(value("cloud_cover_low"), "%")} / ${fmt(value("cloud_cover_mid"), "%")} / ${fmt(value("cloud_cover_high"), "%")}`,
        ],
        [
          "溫度 / 濕度",
          `${fmt(value("temperature_2m"), "°C", 1)} / ${fmt(value("relative_humidity_2m"), "%")}`,
        ],
        [
          "能見度",
          visibilityKmText(value("visibility")),
        ],
        [
          "降雨量 / 機率",
          `${fmt(value("precipitation"), " mm", 1)} / ${fmt(value("precipitation_probability"), "%")}`,
        ],
        [
          "風速 / 風向（來向）",
          `${validWindSpeed(value("wind_speed_10m")) ? fmt(value("wind_speed_10m"), " km/h", 1) : "無資料"} / ${windDirectionText(value("wind_direction_10m"), value("wind_speed_10m"))}`,
        ],
      ];
      const sampledAt = Number.isFinite(point.retrievedAt)
        ? new Date(point.retrievedAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false })
        : "取得時間缺值";
      const gridLabel =
        Number.isFinite(point.gridLatitude) && Number.isFinite(point.gridLongitude)
          ? `｜模式格點 ${point.gridLatitude.toFixed(3)}, ${point.gridLongitude.toFixed(3)}`
          : "";
      const content = `<div class="weather-point-card"><strong>📍 點選位置 ${lat.toFixed(4)}°, ${lon.toFixed(4)}°</strong><div class="weather-point-time">${stamp}（預報有效時間）｜${point.source}｜${point.model || "ECMWF IFS"}${gridLabel}<br>取得於 ${sampledAt}</div><div class="weather-point-rows">${rows.map(([label, result]) => `<div><span>${label}</span><b>${result}</b></div>`).join("")}</div></div>`;
      const limitNotice = point.primaryLimited
        ? `<div class="weather-point-time">${openMeteoLimitLabel(point.retryAt)} · 目前顯示${point.source}</div>`
        : "";
      showModel(limitNotice + content);
    } catch (error) {
      if (!isCurrent()) return;
      const detail = String(error?.message || "");
      if (!town && retryAfterCooldown && (detail.includes("限流冷卻") || detail.includes("HTTP 429"))) {
        const waitMs = Math.max(1000, openMeteoCooldownUntil - Date.now() + 300);
        showModel(`<div class="weather-point-card"><strong>📍 ${lat.toFixed(4)}°, ${lon.toFixed(4)}°</strong><div>Open‑Meteo 正在限流，已排定冷卻結束後重試。</div><small>約 ${Math.ceil(waitMs / 1000)} 秒後自動更新；保持此視窗開啟即可。</small></div>`);
        retryTimer = setTimeout(() => {
          if (isCurrent() && !town)
            showWeatherPointPopup(lat, lon, revision, false, isCamera);
        }, waitMs);
        return;
      }
      const message = String(error?.message || "連線失敗").replace(/[<>&"']/g, "");
      showModel(`<div class="weather-point-card"><strong>📍 ${lat.toFixed(4)}°, ${lon.toFixed(4)}°</strong><div>該點預報暫時無法取得：${message}</div><small>目前不以鄰近點或估算值冒充該點資料。</small></div>`);
    }
  }
}

const FIRE_DISTANCES = [0, 30, 80, 150];
let fireRoute = null;

let selectedWeatherLayer = "";
let forecastCloudOverlayActive = false;
let selectedCloudField = "cloud_cover";
const weatherPointCache = new Map();
const weatherPointRequests = new Map();
const weatherGridCanvas = document.getElementById("weatherGridCanvas");
const weatherGridCtx = weatherGridCanvas.getContext("2d");
let weatherGridKey = "";

function toggleForecastCloudOverlay() {
  if (mapContentMode !== "spot" || visualMode !== "map") return;
  invalidateWeatherPopup(true);
  forecastCloudOverlayActive = !forecastCloudOverlayActive;
  syncMapActions();
  const button = document.getElementById("btnForecastCloudOverlay");
  button.classList.toggle("active", forecastCloudOverlayActive);
  button.setAttribute("aria-pressed", String(forecastCloudOverlayActive));
  document.getElementById("spotCloudFieldControl").hidden = !forecastCloudOverlayActive;
  document.getElementById("mapClickModeGroup").style.display = forecastCloudOverlayActive
    ? "none"
    : "inline-flex";
  document.getElementById("mapAzPill").style.display = forecastCloudOverlayActive
    ? "none"
    : "inline-flex";
  if (forecastCloudOverlayActive) {
    selectedWeatherLayer = "clouds";
    selectedCloudField = document.getElementById("spotCloudFieldSelect").value || "cloud_cover";
    syncCloudFieldControls();
  } else {
    selectedWeatherLayer = "";
    clearWeatherGrid();
    clearRegionalWind();
  }
  syncRegionalWind();
  updateAll(true);
}

function changeForecastCloudField(field) {
  if (!["cloud_cover", "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high"].includes(field)) return;
  selectedCloudField = field;
  syncCloudFieldControls();
  clearWeatherGrid();
  clearRegionalWind();
  syncRegionalWind();
}

function setWeatherLayer(layer) {
  const supported = ["wind", "rain", "clouds", "visibility", "tempHumidity"];
  if (!supported.includes(layer)) return;
  selectedWeatherLayer = layer;
  const buttons = [
    ["btnWindGrid", "wind"],
    ["btnRainGrid", "rain"],
    ["btnCloudGrid", "clouds"],
    ["btnVisibilityGrid", "visibility"],
    ["btnTempHumidityGrid", "tempHumidity"],
  ];
  for (const [id, key] of buttons) {
    const button = document.getElementById(id);
    const active = selectedWeatherLayer === key;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  document.getElementById("cloudFieldControl").hidden = layer !== "clouds";
  if (layer === "wind") clearWeatherGrid();
  clearRegionalWind();
  syncRegionalWind();
}

function changeCloudField(field) {
  if (!["cloud_cover", "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high"].includes(field)) return;
  selectedCloudField = field;
  clearWeatherGrid();
  clearRegionalWind();
  syncRegionalWind();
}

function syncCloudFieldControls() {
  const descriptions = {
    cloud_cover: ["總雲量", "整個天空被雲遮住的比例。各層可能重疊，不能相加。"],
    cloud_cover_low: ["低雲", "靠近地面的雲層。低雲多時，可能遮住山景或日出日落方向。"],
    cloud_cover_mid: ["中雲", "中層雲的覆蓋比例。中雲可能遮擋陽光，仍需看雲的厚度與位置。"],
    cloud_cover_high: ["高雲", "高層雲的覆蓋比例。日出日落時可能受光呈現霞色。"],
  };
  const [label, description] = descriptions[selectedCloudField] || descriptions.cloud_cover;
  for (const id of ["spotCloudFieldSelect", "cloudFieldSelect"]) {
    const select = document.getElementById(id);
    if (select) select.value = selectedCloudField;
  }
  document.querySelectorAll("[data-cloud-field]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.cloudField === selectedCloudField));
  });
  const title = document.getElementById("cloudMapTitle");
  const detail = document.getElementById("cloudMapDescription");
  if (title) title.textContent = "雲量圖層｜" + label;
  if (detail) detail.textContent = description;
}

function clearWeatherGrid() {
  if (weatherGridKey) weatherGridCtx.clearRect(0, 0, weatherGridCanvas.width, weatherGridCanvas.height);
  weatherGridKey = "";
}

function renderWeatherGrid(field, stamp) {
  const cloudOverlayOnSpotMap =
    forecastCloudOverlayActive && mapContentMode === "spot" && selectedWeatherLayer === "clouds";
  if (
    !["rain", "clouds", "visibility", "tempHumidity"].includes(selectedWeatherLayer) ||
    (mapContentMode !== "weather" && !cloudOverlayOnSpotMap)
  ) {
    clearWeatherGrid();
    return;
  }
  const size = map.getSize();
  const center = map.getCenter();
  const key = `${selectedWeatherLayer}:${selectedCloudField}:${field.received}:${stamp}:${size.x}:${size.y}:${map.getZoom()}:${center.lat.toFixed(6)}:${center.lng.toFixed(6)}`;
  if (key === weatherGridKey) return;
  clearWeatherGrid();
  if (selectedWeatherLayer === "clouds") {
    return renderCloudCoverageGrid(field, stamp, size, key);
  }
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  weatherGridCanvas.width = Math.round(size.x * ratio);
  weatherGridCanvas.height = Math.round(size.y * ratio);
  weatherGridCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
  for (let row = 0; row < WIND_GRID_SIZE; row++) {
    for (let col = 0; col < WIND_GRID_SIZE; col++) {
      const index = row * WIND_GRID_SIZE + col;
      const hourly = field.hourly[index];
      const timeIndex = weatherIndexForStamp(hourly, stamp);
      const rain = hourly?.precipitation_probability?.[timeIndex];
      const amount = hourly?.precipitation?.[timeIndex];
      const clouds = hourly?.cloud_cover?.[timeIndex];
      const visibility = hourly?.visibility?.[timeIndex];
      const temperature = hourly?.temperature_2m?.[timeIndex];
      const humidity = hourly?.relative_humidity_2m?.[timeIndex];
      const valid =
        selectedWeatherLayer === "rain"
          ? [rain, amount, clouds].some(Number.isFinite)
          : selectedWeatherLayer === "visibility"
            ? validVisibilityMeters(visibility)
            : Number.isFinite(temperature) || Number.isFinite(humidity);
      if (!valid) continue;
      const lat =
        field.region.north - ((field.region.north - field.region.south) * row) / (WIND_GRID_SIZE - 1);
      const lon =
        field.region.west + ((field.region.east - field.region.west) * col) / (WIND_GRID_SIZE - 1);
      const point = map.latLngToContainerPoint([lat, lon]);
      const radius = Math.max(38, Math.min(135, size.x / 7));
      let color, signal, label;
      if (selectedWeatherLayer === "rain") {
        signal = Math.max(rain || 0, Math.min(100, (amount || 0) * 35));
        color =
          signal >= 60
            ? [239, 68, 68]
            : signal >= 30
              ? [245, 158, 11]
              : clouds >= 70
                ? [148, 163, 184]
                : [34, 211, 238];
        label = `${Number.isFinite(amount) ? `${amount.toFixed(1)}mm` : "—mm"}｜雨${rain ?? "—"}%｜雲${clouds ?? "—"}%`;
      } else if (selectedWeatherLayer === "visibility") {
        const km = visibility / 1000;
        signal = Math.max(0, Math.min(100, (20 - km) * 5));
        color =
          km < 1 ? [239, 68, 68] : km < 5 ? [245, 158, 11] : km < 10 ? [148, 163, 184] : [34, 211, 238];
        label = `${visibilityKmText(visibility)} 能見`;
      } else {
        signal = Math.max(0, Math.min(100, ((temperature - 10) / 25) * 100));
        color =
          temperature < 10
            ? [59, 130, 246]
            : temperature < 18
              ? [34, 211, 238]
              : temperature < 26
                ? [34, 197, 94]
                : temperature < 32
                  ? [245, 158, 11]
                  : [239, 68, 68];
        label = `${Number.isFinite(temperature) ? `${temperature.toFixed(1)}°C` : "—°C"}｜RH ${humidity ?? "—"}%`;
      }
      const alpha = 0.13 + (Math.max(signal || 0, clouds || 0) / 100) * 0.22;
      const gradient = weatherGridCtx.createRadialGradient(
        point.x,
        point.y,
        3,
        point.x,
        point.y,
        radius,
      );
      gradient.addColorStop(0, `rgba(${color.join(",")},${alpha.toFixed(2)})`);
      gradient.addColorStop(1, `rgba(${color.join(",")},0)`);
      weatherGridCtx.fillStyle = gradient;
      weatherGridCtx.beginPath();
      weatherGridCtx.arc(point.x, point.y, radius, 0, Math.PI * 2);
      weatherGridCtx.fill();
      weatherGridCtx.font = "bold 11px sans-serif";
      weatherGridCtx.textAlign = "center";
      const labelWidth = weatherGridCtx.measureText(label).width + 10;
      weatherGridCtx.fillStyle = "rgba(5, 11, 20, 0.88)";
      weatherGridCtx.fillRect(point.x - labelWidth / 2, point.y - 9, labelWidth, 18);
      weatherGridCtx.fillStyle = "#f8fafc";
      weatherGridCtx.fillText(label, point.x, point.y + 4);
    }
  }
  weatherGridKey = key;
}

function renderCloudCoverageGrid(field, stamp, size, key) {
  const points = field.modelPoints || [];
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  weatherGridCanvas.width = Math.round(size.x * ratio);
  weatherGridCanvas.height = Math.round(size.y * ratio);
  weatherGridCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
  let drawn = 0;
  for (let i = 0; i < field.hourly.length; i++) {
    const hourly = field.hourly[i];
    const index = weatherIndexForStamp(hourly, stamp);
    const cloud = hourly?.[selectedCloudField]?.[index];
    const point = points[i];
    if (
      !Number.isFinite(cloud) ||
      cloud < 0 ||
      cloud > 100 ||
      !Number.isFinite(point?.lat) ||
      !Number.isFinite(point?.lon)
    )
      continue;
    const pixel = map.latLngToContainerPoint([point.lat, point.lon]);
    if (pixel.x < -24 || pixel.x > size.x + 24 || pixel.y < -24 || pixel.y > size.y + 24) continue;
    const color = cloud < 25 ? "#38bdf8" : cloud < 50 ? "#22d3ee" : cloud < 75 ? "#fbbf24" : "#f8fafc";
    const radius = 17;
    weatherGridCtx.beginPath();
    weatherGridCtx.fillStyle = "rgba(8,18,36,.88)";
    weatherGridCtx.strokeStyle = color;
    weatherGridCtx.lineWidth = 2;
    weatherGridCtx.arc(pixel.x, pixel.y, radius, 0, Math.PI * 2);
    weatherGridCtx.fill();
    weatherGridCtx.stroke();
    weatherGridCtx.fillStyle = "#fff";
    weatherGridCtx.font = "700 11px system-ui,sans-serif";
    weatherGridCtx.textAlign = "center";
    weatherGridCtx.textBaseline = "middle";
    weatherGridCtx.fillText(Math.round(cloud) + "%", pixel.x, pixel.y);
    drawn++;
  }
  weatherGridKey = key;
  return drawn;
}
function syncWeatherGrid() {
  if (!regionalWindView?.field) return;
  renderWeatherGrid(regionalWindView.field, regionalWindView.stamp);
}

function fireCloudSample(hourly, stamp) {
  const index = weatherIndexForStamp(hourly, stamp);
  return ["low", "mid", "high"].map((level) => {
    const series = hourly?.[`cloud_cover_${level}`];
    // A missing row can shift later readings across midnight. Keep aligned layers only.
    if (index < 0 || !Array.isArray(series) || series.length !== hourly.time.length) return null;
    const percent = series[index];
    return Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent : null;
  });
}

function fireCloudVerdict(samples) {
  const valid=v=>Number.isFinite(v)&&v>=0&&v<=100;
  const low=FIRE_DISTANCES.map((_,i)=>samples?.[i]?.[0]);
  const mid=FIRE_DISTANCES.map((_,i)=>samples?.[i]?.[1]);
  const high=FIRE_DISTANCES.slice(1).map((_,i)=>samples?.[i+1]?.[2]);
  const [localLow,nearLow,midLow,farLow]=low;
  // A known obstruction is worth flagging even when other points are missing;
  // never issue a favourable verdict on an incomplete path.
  if(low.slice(0,3).some((v,i)=>valid(v)&&v>=[65,70,75][i]))
    return "火燒雲潛勢偏低｜機位、30 或 80 km 低雲偏多";
  if(valid(farLow)&&farLow>=75)
    return "150 km 遠端低雲偏多｜可能影響光路，請複核衛星雲圖";
  if(mid.some(v=>valid(v)&&v>=80))return "火燒雲潛勢偏低｜多點取樣中雲偏多，實際遮蔽待確認";
  if(!low.every(valid)||!mid.every(valid)||!high.every(valid))return "近遠端雲量樣本不足，暫不判讀";
  if (localLow<=40&&nearLow<=45&&midLow<=55&&farLow<=60&&
      high.some(v=>v>=25&&v<=85)) {
    return "條件較有利｜多點取樣低雲較少、有適量高雲（非 50 km 初篩）";
  }
  if (high.every(v=>v<20)) return "火燒雲潛勢偏低｜太陽方向高雲少";
  return "條件混合｜可搭配衛星雲圖判讀";
}

function renderFireCloudPanel() {
  const panel = document.getElementById("mapFirePanel");
  if (!panel.open || document.body.dataset.view !== "photo") return;
  const heading = document.getElementById("mapFireHeading");
  const status = document.getElementById("mapFireStatus");
  const table = document.getElementById("mapFireRows");
  const date = planner.date;
  const now = Date.now();
  const day = rd("fireDay");
  const today = new Date(now + 28800000).toISOString().slice(0,10);
  if (day.dataset.today !== today) {
    day.dataset.today = today;
    day.replaceChildren(...Array.from({length:7}, (_,i) => {
      const d = new Date(now + 28800000 + i * 86400000).toISOString().slice(0,10);
      return new Option((["今天 ","明天 "][i] || "") + d.slice(5).replace("-","/"), d);
    }));
  }
  day.value = date;
  const departure = rd("fireDeparture");
  departure.textContent = "";
  if (!day.value) {
    heading.textContent = "請選擇今天起七天內的預報日期";
    status.textContent = "";
    table.replaceChildren();
    return;
  }
  const phase = rd("mapFirePhase").value;
  const event = lastSunRS[phase];
  if (!event) {
    heading.textContent = "此日無所選日出／日落時段";
    status.textContent = "";
    table.replaceChildren();
    return;
  }
  const dayStart = Date.parse(`${date}T00:00:00+08:00`);
  const rounded = dayStart + Math.round(event.min / 60) * 3600000;
  if (!Number.isFinite(rounded)) return;
  const stamp = new Date(rounded + 8 * 3600000).toISOString().slice(0, 16);
  const eventName = phase === "rise" ? "日出" : "日落";
  const window = phase === "rise" ? [event.min - 18, event.min - 5] : [event.min + 3, event.min + 20];
  const arrival = dayStart + (event.min - 30) * 60000;
  const travel = rd("fireTravel");
  const clock = ms => new Date(ms + 28800000).toISOString().slice(5,16).replace("T"," ");
  const leave = arrival - travel.valueAsNumber * 60000;
  const plan = travel.value === "" ? "" : !travel.validity.valid ? "｜請填 0–1440 的整數" :
    `｜最晚 ${clock(leave)} 出發${leave < now ? "（已過）" : ""}`;
  departure.textContent = `預留 30 分鐘架機，${clock(arrival)} 前抵達${plan}`;
  heading.textContent = `${planner.spot.label}｜${date} ${eventName} ${event.time}｜霞光參考 ${window.map(fmtMinToHHMM).join("–")}｜方位 ${event.az.toFixed(0)}°`;
  if (dayStart + window[1] * 60000 < now) {
    status.textContent = "此時段已過，請改選下一個日出或日落";
    departure.textContent = "";
    table.replaceChildren();
    return;
  }
  const points = FIRE_DISTANCES.map((distance) =>
    projectDestination(planner.spot.lat, planner.spot.lon, event.az, distance),
  );
  // forecast_days=7 rolls forward at Taiwan midnight even for identical sample points.
  const key = today + ":" + points.map((point) => point.map((value) => value.toFixed(3)).join(",")).join(";");
  if (fireRoute?.key !== key || (fireRoute.received && Date.now() - fireRoute.received >= 30 * 60000)) {
    const route = { key, samples: null, failed: false, received: 0 };
    fireRoute = route;
    const query = new URLSearchParams({
      latitude: points.map((point) => point[0].toFixed(3)).join(","),
      longitude: points.map((point) => point[1].toFixed(3)).join(","),
      hourly: "cloud_cover_low,cloud_cover_mid,cloud_cover_high",
      models: "ecmwf_ifs",
      forecast_days: "7",
      timezone: "Asia/Taipei",
    });
    safeOpenMeteoFetch(`https://api.open-meteo.com/v1/forecast?${query}`)
      .then((data) => {
        if (!Array.isArray(data) || data.length !== points.length)
          throw new Error("雲量預報回傳格式不符");
        route.samples = data.map((item) => item?.hourly);
        route.received = Date.now();
      })
      .catch(() => {
        route.failed = true;
      })
      .finally(() => {
        if (fireRoute === route) renderFireCloudPanel();
      });
  }
  const samples = FIRE_DISTANCES.map((_, index) => fireCloudSample(fireRoute.samples?.[index], stamp));
  const observed = fireRoute.samples?.some((sample) => Array.isArray(sample?.time) && sample.time.includes(stamp));
  const verdict = fireRoute.failed
    ? "Open-Meteo 雲量連線失敗，可重新讀取"
    : !fireRoute.samples
      ? "載入四個取樣點的雲量…"
      : !observed
        ? "此時段超出可用預報範圍"
        : fireCloudVerdict(samples);
  status.textContent = `${verdict}｜ECMWF 預報 ${stamp.slice(11)}（臺灣時間）`;
  table.replaceChildren(
    ...samples.map((sample, index) => {
      const row = document.createElement("tr");
      const label = FIRE_DISTANCES[index] ? `${FIRE_DISTANCES[index]} km` : "機位";
      for (const value of [
        label,
        ...sample.map((percent) => (percent === null ? "—" : `${percent}%`)),
      ]) {
        row.insertCell().textContent = value;
      }
      return row;
    }),
  );

}

function onFirePanelToggle() {
  const panel = document.getElementById("mapFirePanel");
  if (panel.open) {
    const phase = document.getElementById("mapFirePhase");
    if (!phase.dataset.selected) {
      const start = Date.parse(planner.date + "T00:00:00+08:00");
      const minutes = (Date.now() - start) / 60000;
      phase.value = planner.minutes < 720 ? "rise" : "set";
      if (minutes >= 0 && minutes < 1440 && lastSunRS.set && lastSunRS.rise) {
        if (minutes >= lastSunRS.set.min - 30) {
          phase.value = "rise";
          chooseDay(new Date(start + 86400000 + 28800000).toISOString().slice(0,10));
        } else if (minutes >= lastSunRS.rise.min - 30) phase.value = "set";
      }
    }
  }
  renderFireCloudPanel();
}

function reloadFireCloudPanel() {
  fireRoute = null;
  renderFireCloudPanel();
}
