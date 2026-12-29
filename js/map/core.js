// Leaflet 地圖、底圖、縮放與機位／目標操作。
let mapPickRevision = 0;

let visualMode = "map";
let compassOverlayOpen = false;
let mapContentMode = "spot";
let mapClickMode = "camera";

let smokeLayerGroup = null;
let map = null,
  activeBaseLayer = null,
  observerMarker = null,
  targetMarker = null,
  overlayGroup = null,
  spotsHeatGroup = null,
  cctvLayerGroup = null,
  cwaRadarOverlay = null;
let spotCompareMarkerGroup = null,
  spotCompareMarkersVisible = false;
const spotCompareMarkerByRef = new Map();
const STORAGE_KEY_BASEMAP = "tw_sunsurveyor_basemap_v1";

const BASE_TILE_LAYERS = {
  nlsc: () =>
    L.tileLayer("https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}", {
      maxZoom: 18,
      crossOrigin: true,
    }),
  googleHybrid: () =>
    L.tileLayer("https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}", {
      maxZoom: 20,
      crossOrigin: true,
    }),
  googleTerrain: () =>
    L.tileLayer("https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}", {
      maxZoom: 18,
      crossOrigin: true,
    }),
  esriSat: () =>
    L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 18,
        crossOrigin: true,
      },
    ),
  googleStreets: () =>
    L.tileLayer("https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}", {
      maxZoom: 20,
      crossOrigin: true,
    }),
  cartoDark: () =>
    L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
      subdomains: "abcd",
      maxZoom: 19,
      crossOrigin: true,
    }),
};

function switchBaseMap(key) {
  if (!map) return;
  const targetKey = BASE_TILE_LAYERS[key] ? key : "nlsc";
  if (activeBaseLayer && map.hasLayer(activeBaseLayer)) {
    map.removeLayer(activeBaseLayer);
  }
  activeBaseLayer = BASE_TILE_LAYERS[targetKey]().addTo(map);
  activeBaseKey = targetKey;
  const baseButton = document.getElementById("baseQuickToggle");
  if (baseButton) baseButton.textContent = targetKey === "esriSat" || targetKey === "googleHybrid" ? "街道" : "衛星";
  activeBaseLayer.bringToBack();
  try {
    localStorage.setItem(STORAGE_KEY_BASEMAP, targetKey);
  } catch (e) {}
  document.querySelectorAll('input[name="baseMapRadio"]').forEach((r) => {
    r.checked = r.value === targetKey;
  });
}

// Keep the geographic map visible while inspecting the sky compass.
function toggleCompassOverlay() {
  closeMapPanels();
  compassOverlayOpen = !compassOverlayOpen;
  const panel = document.getElementById("compassOverlay");
  panel.hidden = !compassOverlayOpen;
  const toggle = document.getElementById("btnModeRadar");
  toggle.setAttribute("aria-pressed", String(compassOverlayOpen));
  toggle.classList.toggle("active", compassOverlayOpen);
  if (compassOverlayOpen) updateAll(true);
}

function toggleStreetSatellite() {
  if (!map) return;
  switchBaseMap(activeBaseKey === "esriSat" || activeBaseKey === "googleHybrid" ? "nlsc" : "esriSat");
}

let activeBaseKey = "nlsc";
function initLeafletMap() {
  // The application's resize handler knows whether the shared map is visible.
  // Leaflet's independent window resize handler would also resize hidden maps.
  map = L.map("mapContainer", { zoomControl: true, attributionControl: false, trackResize: false }).setView(
    [planner.spot.lat, planner.spot.lon],
    11,
  );

  let savedBase = "nlsc";
  try {
    const rawBase = localStorage.getItem(STORAGE_KEY_BASEMAP);
    if (rawBase && BASE_TILE_LAYERS[rawBase]) savedBase = rawBase;
  } catch (e) {}
  switchBaseMap(savedBase);

  spotsHeatGroup = L.layerGroup().addTo(map);
  spotCompareMarkerGroup = L.layerGroup().addTo(map);
  cctvLayerGroup = L.layerGroup().addTo(map);
  overlayGroup = L.layerGroup().addTo(map);
  smokeLayerGroup = L.layerGroup().addTo(map);
  mapWindLayer = L.layerGroup().addTo(map);
  map.on("movestart", () => {
    regionalWindMoving = true;
    clearWeatherGrid();
    syncRegionalWind();
  });
  map.on("moveend", () => {
    regionalWindMoving = false;
    syncRegionalWind();
  });
  map.on("resize", () => {
    if (visualMode === "map") updateAll(true);
  });
  map.on("zoomend", () => {
    if (visualMode === "map") updateAll(true);
  });

  observerMarker = L.circleMarker([planner.spot.lat, planner.spot.lon], {
    radius: 8,
    color: "#ffffff",
    weight: 2.5,
    fillColor: "#ef4444",
    fillOpacity: 1,
  }).addTo(map);

  map.on("click", async (e) => {
    if(closeMapPanels())return;
    const { lat, lng } = e.latlng;
    const revision = ++mapPickRevision;
    if (mapContentMode === "weather" || forecastCloudOverlayActive) {
      showWeatherPointPopup(lat, lng, revision);
      return;
    }
    const mode = mapClickMode;
    const elev = mode === "target" ? null : await fetchPointElevation(lat, lng, null);
    if (revision !== mapPickRevision) return;
    if (mode === "camera") {
      setLocation(lat, lng, elev, null, `自選機位 (${lat.toFixed(4)}, ${lng.toFixed(4)})`, false);
      showToast(`📍 已更新機位 (${lat.toFixed(4)}, ${lng.toFixed(4)} / ${formatSpotElevation(elev)})`);
    } else {
      setMapTarget(lat, lng, elev);
      if (hasTargetBearing()) viewAim();
      showToast(`🎯 已設定目標物 (${lat.toFixed(4)}, ${lng.toFixed(4)} / ${formatSpotElevation(elev)})`);
    }
  });
}

function aimMap() {
  readTab("map");
  if (visualMode !== "map") switchVisualMode("map");
  setMapContentMode("spot");
  closeMapPanels();
}
function pickAimOnMap() {
  cancelAimSearch();
  aimMap();
  setMapClickMode("target");
}
function viewAim() {
  if (!hasTargetBearing()) return;
  layerPrefs.target = true;
  syncLayerCheckboxesUI();
  const targetAz = computeGeodesicMetrics(
    planner.spot.lat,
    planner.spot.lon,
    planner.spot.elev,
    targetLat,
    targetLon,
    targetElev,
  ).az;
  if (Number.isFinite(targetAz)) {
    rd("camAzSlider").value = String(Math.round(targetAz) % 360);
    onAzimuthInput();
  }
  aimMap();
  requestAnimationFrame(() => {
    if (!map || !hasTargetBearing() || document.body.dataset.view !== "map") return;
    invalidateVisibleMapSize();
    const y = Math.min(90, Math.floor(map.getSize().y * 0.22));
    map.fitBounds(
      [
        [planner.spot.lat, planner.spot.lon],
        [targetLat, targetLon],
      ],
      { paddingTopLeft: [48, y], paddingBottomRight: [72, y], maxZoom: 18, animate: false },
    );
    updateAll(true);
  });
}
function applyAim(item) {
  cancelAimSearch();
  ++mapPickRevision;
  rd("aimPanel").open = false;
  rd("aimQuery").value = "";
  setMapTarget(item.lat, item.lon, item.elev ?? null, item.title);
  if (hasTargetBearing()) viewAim();
  else showToast("目標與機位重合，請重新選擇");
}
function reportAim(sun, alt) {
  rd("aimCard").hidden = !hasTarget;
  rd("aimTitle").textContent = hasTarget ? "🎯 目標 · " + aimName + " ▾" : "🎯 指定拍攝目標 ▾";
  if (!hasTarget) return;
  const ok = hasTargetBearing();
  rd("aimLock").disabled = rd("aimView").disabled = !ok;
  if (!ok) {
    rd("aimReport").textContent = "機位與目標重合，請換一個位置。";
    return;
  }
  const { az, distKm } = targetGeoMetrics;
  const moon = getMoonPosition(
    planner.spot.lat,
    planner.spot.lon,
    new Date(planner.date + "T" + planner.clock + ":00+08:00"),
  );
  const deg = (n) => (n > 0 ? "+" : "") + n.toFixed(1) + "°";
  const offset = (b) =>
    "方位 " +
    deg(((b.az - az + 540) % 360) - 180) +
    (Number.isFinite(alt) ? "　仰角 " + deg(b.alt - alt) : "");
  rd("aimReport").textContent = [
    (distKm < 1 ? Math.round(distKm * 1000) + " m" : distKm.toFixed(2) + " km") +
      "　方位 " +
      az.toFixed(1) +
      "°",
    "地面仰角 " + (Number.isFinite(alt) ? deg(alt) : "待確認"),
    "太陽差　" + offset(sun),
    "月亮差　" + offset(moon),
  ].join("\n");
}
function setMapTarget(lat, lon, elev, name = "") {
  const ver = ++aimVersion;
  aimName = name || lat.toFixed(5) + ", " + lon.toFixed(5);
  layerPrefs.target = true;
  syncLayerCheckboxesUI();
  if (!Number.isFinite(elev))
    fetchPointElevation(lat, lon, null).then((v) => {
      if (ver === aimVersion && hasTarget && Number.isFinite(v)) {
        targetElev = v;
        onFocalOrTargetChanged();
      }
    });
  targetLat = lat;
  targetLon = lon;
  targetElev = elev;
  hasTarget = true;
  smokeWindState = null;
  onSmokeToggle();
}

const mapPanels = {
  search:["searchToggle","mapSearchDock"],
  tools:["stageHudToggle","stageHudControls"],
  quick:["quickToggle","quickTools"],
  info:["mapDetailsToggle","mapReadings"]
};

function closeMapPanels(){
  const active=rd("visualStage").dataset.panel;
  if(!active)return false;
  const [button,panel]=mapPanels[active];
  rd(button).setAttribute("aria-expanded","false");
  rd(panel).hidden=true;
  rd("layerPopover").classList.remove("open");
  delete rd("visualStage").dataset.panel;
  return true;
}

function toggleMapPanel(which){
  const same=rd("visualStage").dataset.panel===which;
  closeMapPanels();
  if(same)return;
  const [button,panel]=mapPanels[which];
  rd(button).setAttribute("aria-expanded","true");
  rd(panel).hidden=false;
  rd("visualStage").dataset.panel=which;
  if(which==="search")rd("mapSearchInput").focus();
}

function syncMapActions(){
  const radar=visualMode!=="map";
  rd("searchToggle").hidden=radar;
  rd("mapModeReturn").hidden=!radar&&mapContentMode==="spot"&&!forecastCloudOverlayActive;
  rd("spotAstro").hidden=!rd("mapModeReturn").hidden;
  rd("mapDetailsToggle").hidden=radar;
  rd("mapDetailsToggle").textContent=mapContentMode==="weather"||forecastCloudOverlayActive?"圖例・監視":"風向・監視";
}

function restoreSpotView(){
  closeMapPanels();
  if(visualMode!=="map")switchVisualMode("map");
  if(forecastCloudOverlayActive)toggleForecastCloudOverlay();
  setMapContentMode("spot");
}

document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&!document.querySelector("dialog[open]"))closeMapPanels();
});

function invalidateVisibleMapSize() {
  if (!map || visualMode !== "map") return;
  const el = map.getContainer();
  // A folded map has zero dimensions. Retain its last visible geometry so
  // reopening does not shift the geographical center or GPS marker.
  if (!el.clientWidth || !el.clientHeight) return;
  map.invalidateSize({ pan: true, animate: false });
}

function syncSpotMapLayout() {
  syncMapActions();
  const wide =
    visualMode === "map" &&
    mapContentMode === "spot" &&
    !(isMobileViewport() && document.body.classList.contains("mobile-tab-data"));
  document.body.classList.toggle("spot-map-wide", wide);
  if (map && visualMode === "map") requestAnimationFrame(invalidateVisibleMapSize);
}

function toggleSpotDashboard() {
  const open = document.body.classList.toggle("spot-dashboard-open");
  const button = document.getElementById("spotDashboardToggle");
  button.setAttribute("aria-expanded", String(open));
  button.textContent = open ? "✕ 收合戰情面板" : "☰ 展開戰情面板";
  syncSpotMapLayout();
}

function toggleSpotNudges() {
  const open = document.body.classList.toggle("spot-nudge-open");
  const button = document.getElementById("spotNudgeToggle");
  button.setAttribute("aria-expanded", String(open));
  button.textContent = open ? "收起微調" : "微調";
  syncSpotMapLayout();
}

function setMapContentMode(mode) {
  if (mode !== "spot" && compassOverlayOpen) toggleCompassOverlay();
  invalidateWeatherPopup(true);
  mapContentMode = mode;
  syncSpotMapLayout();
  const weather = mode === "weather";
  document.body.classList.remove("spot-dashboard-open");
  const dashboardButton = document.getElementById("spotDashboardToggle");
  dashboardButton.setAttribute("aria-expanded", "false");
  dashboardButton.textContent = "☰ 展開戰情面板";
  for (const [id, active] of [
    ["btnSpotContent", !weather],
    ["btnWeatherContent", weather],
  ]) {
    const button = document.getElementById(id);
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  document.getElementById("mapWeatherToggles").hidden = !weather;
  document.getElementById("mapWindStatus").hidden = weather;
  document.getElementById("mapClickModeGroup").style.display = weather
    ? "none"
    : visualMode === "map"
      ? "inline-flex"
      : "none";
  document.getElementById("mapAzPill").style.display = weather ? "none" : "inline-flex";
  document.getElementById("btnForecastCloudOverlay").hidden = weather;
  document.getElementById("spotCloudFieldControl").hidden = weather || !forecastCloudOverlayActive;
  if (weather) {
    forecastCloudOverlayActive = false;
    document.getElementById("btnForecastCloudOverlay").classList.remove("active");
    document.getElementById("btnForecastCloudOverlay").setAttribute("aria-pressed", "false");
    setWeatherLayer("wind");
  } else {
    selectedWeatherLayer = "";
    clearWeatherGrid();
    clearRegionalWind();
    document.getElementById("cloudFieldControl").hidden = true;
    for (const id of [
      "btnWindGrid",
      "btnRainGrid",
      "btnCloudGrid",
      "btnVisibilityGrid",
      "btnTempHumidityGrid",
    ]) {
      document.getElementById(id).classList.remove("active");
      document.getElementById(id).setAttribute("aria-pressed", "false");
    }
  }
  updateAll(true);
}

function switchVisualMode(mode) {
  invalidateWeatherPopup(true);
  visualMode = mode;
  if (mode === "radar" && compassOverlayOpen) toggleCompassOverlay();
  closeMapPanels();
  for (const id of [
    "mapContentModeGroup",
    "mapWeatherToggles",
    "mapWindStatus",
    "cctvMapStatus",
  ]) {
    document.getElementById(id).hidden = mode !== "map";
  }
  document.getElementById("btnModeMap").classList.toggle("active", mode === "map");
  document.getElementById("btnModeRadar").classList.toggle("active", mode === "radar");
  document.getElementById("mapContainer").style.display = mode === "map" ? "block" : "none";
  document.getElementById("radarCanvas").style.display = mode === "radar" ? "block" : "none";
  document.getElementById("mapClickModeGroup").style.display =
    mode === "map" && mapContentMode === "spot" ? "inline-flex" : "none";
  document.getElementById("mapFabStack").style.display = mode === "map" ? "flex" : "none";
  if(mode==="map")setMapContentMode(mapContentMode);
  syncSpotMapLayout();
  updateAll(true);
}

function setMapClickMode(mode) {
  closeMapPanels();
  if (mode !== mapClickMode) ++mapPickRevision;
  mapClickMode = mode;
  document.getElementById("btnClickCam").classList.toggle("active", mode === "camera");
  document.getElementById("btnClickTarget").classList.toggle("target-active", mode === "target");
  showToast(mode === "camera" ? "📍 點擊地圖可設定拍攝機位" : "🎯 點擊地圖可設定目標物（懸日/懸月）");
}
