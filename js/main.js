import { TAIWAN_SPOTS } from "./config/constants.js";
import { getCompassDirName } from "./core/geo.js";
import { getSunPosition, getGalacticCenterPosition, findDailySunRiseSet } from "./core/astro.js";
import { triggerSmartLocate, isDesktopDevice } from "./services/locationService.js";
import { getState, setState, subscribe } from "./state/store.js";
import { initMapSearchBar } from "./ui/mapSearchBar.js";
import { initMap, renderMap, invalidateMapSize } from "./ui/mapView.js";

function showToast(msg) {
  const box = document.getElementById("toastBox");
  if (!box) return;
  box.textContent = msg;
  box.classList.add("show");
  clearTimeout(box._t);
  box._t = setTimeout(() => box.classList.remove("show"), 2600);
}

function setTodayAndNow() {
  const now = new Date();
  const tw = new Date(now.getTime() + now.getTimezoneOffset() * 60000 + 8 * 3600000);
  const yyyy = tw.getFullYear();
  const mm = String(tw.getMonth() + 1).padStart(2, "0");
  const dd = String(tw.getDate()).padStart(2, "0");
  document.getElementById("datePicker").value = `${yyyy}-${mm}-${dd}`;
  document.getElementById("minuteSlider").value = tw.getHours() * 60 + tw.getMinutes();
}

function populateSpotDropdown() {
  const sel = document.getElementById("spotSelect");
  sel.innerHTML = TAIWAN_SPOTS.map((s, idx) => `<option value="${idx}">${s.name} (${s.elev}m)</option>`).join("");
}

function syncFormInputs(state) {
  document.getElementById("camAzSlider").value = state.camera.az;
  document.getElementById("focalSelect").value = state.camera.focal;
  document.getElementById("manualLat").value = state.location.lat.toFixed(4);
  document.getElementById("manualLon").value = state.location.lon.toFixed(4);
  document.getElementById("manualElev").value = Math.round(state.location.elev);
}

function render(state) {
  const dateStr = document.getElementById("datePicker").value;
  const mins = parseInt(document.getElementById("minuteSlider").value, 10) || 0;
  const hh = String(Math.floor(mins / 60)).padStart(2, "0");
  const mm = String(mins % 60).padStart(2, "0");
  const utcDate = new Date(Date.parse(`${dateStr}T${hh}:${mm}:00+08:00`));

  document.getElementById("timeDisplay").textContent = `${hh}:${mm} (CST)`;
  document.getElementById("camAzLabel").textContent = `${state.camera.az}°`;
  document.getElementById("hudAzVal").textContent = `${state.camera.az}° (${getCompassDirName(state.camera.az)})`;

  document.getElementById("spotTitleLabel").textContent = state.location.name;
  document.getElementById("coordDisplay").textContent =
    `${state.location.lat.toFixed(4)}°N, ${state.location.lon.toFixed(4)}°E ｜ 海拔 ${state.location.elev}m`;

  const guardEl = document.getElementById("locationGuardBanner");
  guardEl.textContent = isDesktopDevice()
    ? `💻 電腦無原生 GPS（${state.locMessage}）`
    : state.locMessage;

  const modeBanner = document.getElementById("dataModeBanner");
  modeBanner.textContent = `來源：${state.location.source} ｜ 已自動記住上次狀態`;

  const sun = getSunPosition(state.location.lat, state.location.lon, utcDate);
  const gc = getGalacticCenterPosition(state.location.lat, state.location.lon, utcDate);
  const sunRS = findDailySunRiseSet(state.location.lat, state.location.lon, dateStr);

  document.getElementById("sunRiseSet").textContent =
    `${sunRS.rise ? sunRS.rise.time : "--:--"} / ${sunRS.set ? sunRS.set.time : "--:--"}`;
  document.getElementById("sunNowText").textContent = `方位 ${sun.az.toFixed(1)}° / 仰角 ${sun.alt.toFixed(1)}°`;
  document.getElementById("gcNowText").textContent = `方位 ${gc.az.toFixed(1)}° / 仰角 ${gc.alt.toFixed(1)}°`;
  document.getElementById("gcStatusText").textContent = gc.alt > 0 ? "✨ 銀心已升出地平線" : "🌑 銀心位於地平線下";

  renderMap(state, sun, sunRS);
}

function bindEvents(closeSearchDropdown) {
  document.getElementById("btnLocateTop").addEventListener("click", triggerSmartLocate);
  document.getElementById("btnFabLocate").addEventListener("click", triggerSmartLocate);

  document.getElementById("btnToggleRedNight").addEventListener("click", () => {
    document.body.classList.toggle("red-night");
  });

  document.getElementById("btnFabNav").addEventListener("click", () => {
    const { lat, lon } = getState().location;
    window.location.href = `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}`;
  });

  document.getElementById("btnApplyManual").addEventListener("click", () => {
    const lat = parseFloat(document.getElementById("manualLat").value);
    const lon = parseFloat(document.getElementById("manualLon").value);
    const elev = parseFloat(document.getElementById("manualElev").value) || 0;
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      showToast("⚠️ 請輸入有效的經緯度");
      return;
    }
    setState({
      location: {
        name: `手動座標 (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
        lat, lon, elev: Math.round(elev), source: "manual"
      },
      locMessage: "✅ 已套用手動座標並儲存。"
    });
    showToast("✅ 已套用手動座標");
  });

  document.getElementById("spotSelect").addEventListener("change", (e) => {
    const spot = TAIWAN_SPOTS[Number(e.target.value)];
    if (!spot) return;
    setState({
      location: { name: spot.name, lat: spot.lat, lon: spot.lon, elev: spot.elev, source: "spot" },
      camera: { az: spot.az, focal: spot.focal },
      locMessage: `🏔️ 已切換至「${spot.name}」`
    });
  });

  document.getElementById("camAzSlider").addEventListener("input", (e) => {
    setState({ camera: { ...getState().camera, az: parseInt(e.target.value, 10) } });
  });

  document.getElementById("focalSelect").addEventListener("change", (e) => {
    setState({ camera: { ...getState().camera, focal: e.target.value } });
  });

  document.querySelectorAll(".nudge-4 button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const delta = parseInt(btn.dataset.az, 10);
      const nextAz = (((getState().camera.az + delta) % 360) + 360) % 360;
      setState({ camera: { ...getState().camera, az: nextAz } });
    });
  });

  document.getElementById("btnClickCam").addEventListener("click", () => {
    setState({ mapClickMode: "camera" }, false);
    document.getElementById("btnClickCam").classList.add("active");
    document.getElementById("btnClickTarget").classList.remove("target-active");
    showToast("📍 點擊地圖可設定機位");
  });

  document.getElementById("btnClickTarget").addEventListener("click", () => {
    setState({ mapClickMode: "target" }, false);
    document.getElementById("btnClickTarget").classList.add("target-active");
    document.getElementById("btnClickCam").classList.remove("active");
    showToast("🎯 點擊地圖可設定目標物");
  });

  document.getElementById("datePicker").addEventListener("change", () => render(getState()));
  document.getElementById("minuteSlider").addEventListener("input", () => render(getState()));
  document.getElementById("btnNowTime").addEventListener("click", () => {
    setTodayAndNow();
    render(getState());
  });

  document.getElementById("tabBtnMap").addEventListener("click", () => {
    document.body.classList.remove("mobile-tab-data");
    document.body.classList.add("mobile-tab-map");
    document.getElementById("tabBtnMap").classList.add("active");
    document.getElementById("tabBtnData").classList.remove("active");
    invalidateMapSize();
  });

  document.getElementById("tabBtnData").addEventListener("click", () => {
    document.body.classList.remove("mobile-tab-map");
    document.body.classList.add("mobile-tab-data");
    document.getElementById("tabBtnData").classList.add("active");
    document.getElementById("tabBtnMap").classList.remove("active");
  });

  window.addEventListener("resize", invalidateMapSize);
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#mapSearchMount")) closeSearchDropdown();
  });
}

setTodayAndNow();
populateSpotDropdown();
const { closeDropdown } = initMapSearchBar("mapSearchMount", showToast);
initMap(closeDropdown);
bindEvents(closeDropdown);

subscribe((st) => {
  syncFormInputs(st);
  render(st);
});

const initial = getState();
syncFormInputs(initial);
render(initial);
