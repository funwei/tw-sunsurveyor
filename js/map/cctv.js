let roadState = "idle", roadCameras = [];
function tdxLocalKeyAllowed(){return typeof privateMode === "undefined" || !privateMode}
function hasTdxCredentials() {
  return tdxLocalKeyAllowed() && Boolean(tdxCredentials.id && tdxCredentials.secret);
}
function visibleRoadCameras(bounds, center) {
  const unique = new Map();
  for (const cam of [ ...tdxCameras, ...roadCameras ]) {
    if (!bounds.contains([cam.lat, cam.lon])) continue;
    const key = cam.imgUrl || cam.pageUrl;
    if (!unique.has(key)) unique.set(key, cam);
  }
  return Array.from(unique.values(), cam => ({cam, distance: map.distance(center,[cam.lat,cam.lon])}))
    .sort((a,b) => a.distance - b.distance).slice(0,40).map(item => item.cam);
}
async function loadOpenRoads() {
  roadState = "loading";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch("./data/thb-cameras.json", { signal: controller.signal, cache:"no-cache" });
    if (!response.ok) throw Error("catalog");
    const rows = await response.json();
    roadCameras = rows.filter(([lat,lon,url]) => Number.isFinite(lat) && Number.isFinite(lon)
      && /^https:\/\/[a-z0-9.-]+\.thb\.gov\.tw(:443)?\//i.test(url))
      .map(([lat,lon,pageUrl,name]) => ({lat,lon,pageUrl,imgUrl:pageUrl,name,source:"公路局"}));
    roadState = roadCameras.length ? "ready" : "failed";
  } catch { roadState = "failed"; }
  finally { clearTimeout(timer); renderCctvMarkers(); }
}

function renderCctvMarkers() {
  if (!cctvLayerGroup) return;
  cctvLayerGroup.clearLayers();
  const status = document.getElementById("cctvMapStatus");
  if (!layerPrefs.cctv) {
    status.hidden = true;
    return;
  }

  const bounds = map.getBounds().pad(0.2);
  const mapCenter = map.getCenter();
  const member = hasTdxCredentials();
  if (member && tdxState !== "failed" && tdxState !== "loading") {
    const wantedCities = getNearbyTdxCities().map(city => city.code);
    if (tdxState === "idle" || wantedCities.some(code => !tdxLoadedCityCodes.has(code)) || !tdxGlobalAttempted) loadTdxCctv();
  }
  if (roadState === "idle") loadOpenRoads();
  const cameras = visibleRoadCameras(bounds, mapCenter);
  const unchecked = cam => !cctvAvailability.has(cctvSourceKey(cam));
  const batch = [8,16,40].find(n => cameras.slice(0,n).some(unchecked));
  if (batch) checkCctvSources(cameras.slice(0,batch));
  const available = cameras.filter(cam => cctvAvailability.get(cctvSourceKey(cam)) === "ready");
  const pending = roadState === "loading" || tdxState === "loading" || cameras.some(cam => !cctvAvailability.has(cctvSourceKey(cam))
    || cctvAvailability.get(cctvSourceKey(cam)) === "checking");
  status.hidden = false;
  const retryTdx = member && (tdxState === "failed" || Boolean(tdxMessage));
  status.disabled = pending || (available.length > 0 && !retryTdx);
  status.style.color = available.length ? "#99f6e4" : "#fbbf24";
  const source = [...new Set(available.map(cam => cam.source))].join("＋");
  const suffix = tdxState === "loading" ? "TDX 載入中" : retryTdx && !pending ? "TDX 異常，點此重試" : "點圖示預覽";
  status.textContent = available.length ? `📹 ${source} ${available.length} 支｜${suffix}`
    : pending ? (tdxState === "loading" ? "📹 TDX 載入中，同步檢查公路局…" : "📹 正在確認附近影像…")
    : retryTdx ? "📹 TDX 查詢異常｜點此重試"
    : roadState === "failed" && !cameras.length ? "📹 清單載入失敗｜點此重試"
    : cameras.length ? "📹 附近影像暫時無法播放｜點此重試"
    : "📹 此範圍無鏡頭｜請縮小地圖";
  available.forEach(cam => {
    const m = L.marker([cam.lat, cam.lon], {
      icon: L.divIcon({
        className: "",
        html: `<div style="background:#1e3a8a;border:2px solid #93c5fd;color:#fff;border-radius:50%;width:28px;height:28px;display:flex;align-items:center;justify-content:center;font-size:14px;box-shadow:0 2px 8px rgba(0,0,0,0.8);transform:translate(-14px,-14px);">📹</div>`,
        iconSize: [0, 0]
      })
    }).addTo(cctvLayerGroup);
    const label = document.createElement("span");
    label.textContent = `📹 ${cam.name}`;
    m.bindTooltip(label, { direction: "top" });
    m.on("click", event => {
      if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
      openCctvPreview(cam);
    });
  });
  updateTdxStatus();
}

const cctvAvailability = new Map();
// Briefly reuse successful image probes. Never cache streams or credentials on disk.
const recentCctvImages = new Map();
function keepCameraProbe(key,check){
  const expire=()=>{
    if(recentCctvImages.get(key)?.check!==check)return;
    recentCctvImages.delete(key);
    check.dispose();
  };
  recentCctvImages.set(key,{check,expire,at:Date.now()});
  setTimeout(expire,15000);
  if(recentCctvImages.size>8)recentCctvImages.values().next().value.expire();
}
let cctvChecksRunning = 0;
let cctvPreview = null;

function cctvSourceKey(cam) {
  return cam.imgUrl ? `image:${cam.imgUrl}` : `video:${cam.pageUrl}`;
}

function handleCctvMapStatusClick() {
  if (roadState === "failed") roadState = "idle";
  const bounds = map.getBounds().pad(0.2);
  for (const cam of [...tdxCameras, ...roadCameras]) {
    if (bounds.contains([cam.lat, cam.lon]) && cctvAvailability.get(cctvSourceKey(cam)) === "unavailable") {
      cctvAvailability.delete(cctvSourceKey(cam));
    }
  }
  tdxGlobalAttempted = false;
  tdxLoadedCityCodes.clear();
  if (tdxState === "failed") tdxState = "idle";
  renderCctvMarkers();
  showToast("正在重新檢查目前地圖範圍的 CCTV");
}

function loadCctvMedia(cam, preview = false) {
  const useVideo = !cam.imgUrl;
  const media = document.createElement(useVideo ? "video" : "img");
  const url = new URL(cam.imgUrl || cam.pageUrl);
  if (cam.source !== "TDX") url.searchParams.set("t", Date.now());
  media.style.cssText = "width:100%;height:100%;object-fit:contain;";
  if (useVideo) {
    media.muted = true;
    media.playsInline = true;
    media.preload = "auto";
    media.controls = preview;
    media.autoplay = preview;
  } else {
    media.alt = cam.name;
  }

  let finish;
  const ready = new Promise(resolve => { finish = resolve; });
  const readyEvent = useVideo ? "loadeddata" : "load";
  const onLoad = () => settle(useVideo ? media.videoWidth > 0 : media.naturalWidth > 0);
  const onError = () => settle(false);
  const timeout = setTimeout(onLoad, 6500);
  function settle(ok) {
    clearTimeout(timeout);
    media.removeEventListener(readyEvent, onLoad);
    media.removeEventListener("error", onError);
    finish(ok);
  }
  media.addEventListener(readyEvent, onLoad);
  media.addEventListener("error", onError);
  media.src = url.href;

  return {
    media, ready,
    dispose() {
      settle(false);
      media.removeAttribute("src");
      if (useVideo) media.load();
    }
  };
}

function checkCctvSources(cameras) {
  for (const cam of cameras) {
    if (cctvChecksRunning >= 4) break;
    const key = cctvSourceKey(cam);
    if (cctvAvailability.has(key)) continue;
    cctvAvailability.set(key, "checking");
    cctvChecksRunning++;
    const check = loadCctvMedia(cam);
    check.ready.then(ok => {
      if(ok&&cam.imgUrl)keepCameraProbe(key,check);else check.dispose();
      cctvChecksRunning--;
      cctvAvailability.set(key, ok ? "ready" : "unavailable");
      renderCctvMarkers();
    });
  }
}

async function openCctvPreview(cam) {
  const key = cctvSourceKey(cam);
  if (cctvAvailability.get(key) !== "ready") return;
  closeCctvModal();
  const cached=recentCctvImages.get(key);
  if(cached&&Date.now()-cached.at>=15000)cached.expire();
  const hit=recentCctvImages.get(key);
  recentCctvImages.delete(key);
  const preview=hit?.check??loadCctvMedia(cam,true);
  cctvPreview = preview;
  const ready = await preview.ready;
  if (cctvPreview !== preview) return;

  function hideUnavailableCamera() {
    if (cctvPreview !== preview) return;
    cctvAvailability.set(key, "unavailable");
    closeCctvModal();
    renderCctvMarkers();
    showToast("此監視器影像無法載入，已從地圖移除");
  }
  if (!ready) {
    hideUnavailableCamera();
    return;
  }

  preview.media.addEventListener("error", hideUnavailableCamera, { once: true });
  document.getElementById("cctvMedia").replaceChildren(preview.media);
  document.getElementById("cctvModalTitle").textContent = `📹 ${cam.name}`;
  document.getElementById("cctvModalSub").textContent = `座標：${cam.lat.toFixed(4)}°N, ${cam.lon.toFixed(4)}°E · ${hit?"最近 15 秒內取得":"剛取得"}，影像拍攝時間待確認`;
  document.getElementById("cctvExtLink").href = cam.pageUrl;
  openModal("cctvPreviewModal");
}

function closeCctvModal() {
  const preview = cctvPreview;
  cctvPreview = null;
  preview?.dispose();
  closeModal("cctvPreviewModal");
  document.getElementById("cctvMedia").replaceChildren();
}

const TDX_ID_KEY = "tw_ss_tdx_id";
const TDX_SECRET_KEY = "tw_ss_tdx_secret";
const tdxCredentials = { id: "", secret: "" };
if(tdxLocalKeyAllowed())try {
  tdxCredentials.id = localStorage.getItem(TDX_ID_KEY) || "";
  tdxCredentials.secret = sessionStorage.getItem(TDX_SECRET_KEY) || "";
  // Remove any legacy persistent secret from local storage.
  localStorage.removeItem(TDX_SECRET_KEY);
} catch {}

let tdxCameras = [];
let tdxState = "idle";
let tdxMessage = "";
let tdxRequest = null;
let tdxGlobalAttempted = false;
const tdxLoadedCityCodes = new Set();

function resetTdxCctv() {
  tdxRequest?.abort();
  tdxRequest = null;
  tdxCameras = [];
  tdxGlobalAttempted = false;
  tdxLoadedCityCodes.clear();
  tdxState = "idle";
  tdxMessage = "";
}

function saveTdxSettings() {
  if(!tdxLocalKeyAllowed())return;
  const id = document.getElementById("tdxIdInput").value.trim();
  const secretInput = document.getElementById("tdxSecretInput");
  const secret = secretInput.value.trim() || (id === tdxCredentials.id ? tdxCredentials.secret : "");
  if (!id || !secret) {
    showToast("請輸入完整的 TDX Client ID 與 Client Secret");
    return;
  }
  tdxCredentials.id = id;
  tdxCredentials.secret = secret;
  secretInput.value = "";
  try {
    localStorage.setItem(TDX_ID_KEY, id);
    sessionStorage.setItem(TDX_SECRET_KEY, secret);
  } catch {
    showToast("瀏覽器無法儲存 TDX 金鑰，本次開啟仍可使用");
  }
  resetTdxCctv();
  enableAndLoadTdx();
}

function clearTdxSettings() {
  if(!tdxLocalKeyAllowed())return;
  tdxCredentials.id = "";
  tdxCredentials.secret = "";
  document.getElementById("tdxIdInput").value = "";
  document.getElementById("tdxSecretInput").value = "";
  try {
    localStorage.removeItem(TDX_ID_KEY);
    localStorage.removeItem(TDX_SECRET_KEY);
    sessionStorage.removeItem(TDX_SECRET_KEY);
  } catch {
    showToast("瀏覽器無法存取已儲存的 TDX 金鑰");
  }
  resetTdxCctv();
  updateAll(true);
}

function enableAndLoadTdx() {
  if(!tdxLocalKeyAllowed())return;
  if (!tdxCredentials.id || !tdxCredentials.secret) {
    showToast("請先儲存 TDX 金鑰");
    return;
  }
  layerPrefs.cctv = true;
  saveLayerPrefs();
  syncLayerCheckboxesUI();
  if (!tdxRequest) {
    tdxState = "idle";
    tdxGlobalAttempted = false;
    tdxLoadedCityCodes.clear();
    loadTdxCctv();
  }
  updateAll(true);
}

function usableCameraUrl(value) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value.trim());
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
  } catch {}
  return "";
}

function parseTdxCameras(payload, networkLabel = "道路") {
  const records = Array.isArray(payload) ? payload : payload?.CCTVs || payload?.cctvs;
  if (!Array.isArray(records)) throw new Error("TDX 回傳格式異常");
  const cameras = new Map();
  for (const row of records) {
    if (!row) continue;
    const lat = Number(row.PositionLat ?? row.Position?.PositionLat);
    const lon = Number(row.PositionLon ?? row.Position?.PositionLon);
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) continue;
    const stream = usableCameraUrl(row.VideoStreamURL);
    const image = usableCameraUrl(row.VideoImageURL || row.ImageURL);
    const pageUrl = image || stream;
    if (!pageUrl) continue;
    const endpoint = new URL(image || stream);
    const imagePath = endpoint.pathname;
    const snapshot = endpoint.hostname.endsWith(".thb.gov.tw") && imagePath.endsWith("/snapshot");
    const imgUrl = image || (snapshot || /\.(?:jpe?g|png|gif|webp|mjpeg|mjpg)$/i.test(imagePath) ? stream : "");
    const roadName = String(row.RoadName || "").trim();
    let location = String(row.SurveillanceDescription || row.LocationDescription || row.CCTVID || "監視器").trim();
    if (roadName && location.startsWith(roadName)) location = location.slice(roadName.length).trim();
    const milepost = String(row.Milepost || "").trim();
    if (milepost && location.includes(milepost)) location = location.replace(milepost, "").trim();
    const name = `TDX ${networkLabel}｜${[roadName, milepost, location].filter(Boolean).join(" ")}`;
    cameras.set(`${networkLabel}:${row.CCTVID || pageUrl}`, { name, lat, lon, imgUrl, pageUrl, source: "TDX" });
  }
  return [...cameras.values()];
}

const TDX_CITIES = [
  ["Taipei", "臺北市", 25.04, 121.56], ["NewTaipei", "新北市", 25.01, 121.46],
  ["Keelung", "基隆市", 25.13, 121.74], ["Taoyuan", "桃園市", 24.99, 121.30],
  ["Hsinchu", "新竹市", 24.80, 120.97], ["HsinchuCounty", "新竹縣", 24.84, 121.01],
  ["MiaoliCounty", "苗栗縣", 24.56, 120.82], ["Taichung", "臺中市", 24.15, 120.67],
  ["ChanghuaCounty", "彰化縣", 24.06, 120.54], ["NantouCounty", "南投縣", 23.91, 120.69],
  ["YunlinCounty", "雲林縣", 23.71, 120.43], ["Chiayi", "嘉義市", 23.48, 120.45],
  ["ChiayiCounty", "嘉義縣", 23.46, 120.29], ["Tainan", "臺南市", 23.00, 120.20],
  ["Kaohsiung", "高雄市", 22.63, 120.30], ["PingtungCounty", "屏東縣", 22.68, 120.49],
  ["YilanCounty", "宜蘭縣", 24.70, 121.75], ["HualienCounty", "花蓮縣", 23.98, 121.60],
  ["TaitungCounty", "臺東縣", 22.76, 121.15], ["PenghuCounty", "澎湖縣", 23.57, 119.58],
  ["KinmenCounty", "金門縣", 24.45, 118.33], ["LienchiangCounty", "連江縣", 26.16, 119.95]
];

function getNearbyTdxCities() {
  const center = map?.getCenter?.() || { lat: planner.spot.lat, lng: planner.spot.lon };
  return TDX_CITIES.map(([code, name, lat, lon]) => ({ code, name,
    km: computeGeodesicMetrics(lat, lon, 0, center.lat, center.lng, 0).distKm
  })).sort((a, b) => a.km - b.km).slice(0, 4);
}

function getNearbyTdxCameras() {
  return tdxCameras.map(cam => ({
    ...cam, distKm: computeGeodesicMetrics(planner.spot.lat, planner.spot.lon, 0, cam.lat, cam.lon, 0).distKm
  })).filter(cam => cam.distKm <= 15)
    .sort((a, b) => a.distKm - b.distKm).slice(0, 30);
}

function updateTdxStatus() {
  const status = document.getElementById("tdxStatus");
  let message = tdxMessage || (tdxCredentials.id && tdxCredentials.secret
    ? "已設定 TDX 金鑰。開啟 CCTV 圖層即可載入。"
    : "公路局省道影像免金鑰，直接點地圖 📹。");
  if (tdxState === "loading") message = "TDX 正在查詢國道、省道及附近縣市道路…";
  if (tdxState === "ready" && !tdxMessage) {
    const states = getNearbyTdxCameras().map(cam => cctvAvailability.get(cctvSourceKey(cam)));
    const count = states.filter(state => state === "ready").length;
    if (!layerPrefs.cctv) message = "TDX｜CCTV 圖層已關閉。";
    else if (states.some(state => !state || state === "checking")) {
      message = `TDX｜正在檢查附近影像，已確認 ${count} 支可預覽。`;
    } else message = count ? `TDX｜目前機位 15 公里內顯示 ${count} 支可預覽的道路監視器。`
      : "TDX｜目前機位 15 公里內無可預覽的道路監視器。";
  }
  if (status.textContent !== message) status.textContent = message;
}

async function loadTdxCctv() {
  if (tdxRequest || !hasTdxCredentials()) return;
  const cities = getNearbyTdxCities().filter(city => !tdxLoadedCityCodes.has(city.code));
  const includeGlobal = !tdxGlobalAttempted;
  if (!includeGlobal && cities.length === 0) return;
  if (includeGlobal) tdxGlobalAttempted = true;
  cities.forEach(city => tdxLoadedCityCodes.add(city.code));
  const request = new AbortController();
  tdxRequest = request;
  tdxState = "loading";
  tdxMessage = "";
  updateTdxStatus();
  const timeout = setTimeout(() => request.abort(), 20000);
  try {
    const tokenResponse = await fetch("https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "client_credentials", client_id: tdxCredentials.id, client_secret: tdxCredentials.secret
      }),
      signal: request.signal
    });
    if (!tokenResponse.ok) throw new Error(`TDX 驗證失敗（HTTP ${tokenResponse.status}）`);
    const token = (await tokenResponse.json()).access_token;
    if (typeof token !== "string" || !token) throw new Error("TDX 未回傳存取權杖");

    const sources = [];
    if (includeGlobal) sources.push(
      { label: "國道", path: "Freeway" },
      { label: "省道", path: "Highway" }
    );
    for (const city of cities) sources.push({ label: city.name, path: `City/${encodeURIComponent(city.code)}`, cityCode: city.code });
    const results = await Promise.allSettled(sources.map(async source => {
      const url = `https://tdx.transportdata.tw/api/basic/v2/Road/Traffic/CCTV/${source.path}?$format=JSON`;
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        signal: request.signal
      });
      if (!response.ok) throw new Error(`${source.label} HTTP ${response.status}`);
      return { source, cameras: parseTdxCameras(await response.json(), source.label) };
    }));
    if (tdxRequest !== request) return;
    const failures = [];
    let successful = 0;
    for (const result of results) {
      if (result.status !== "fulfilled") {
        failures.push(result.reason?.message || "路網查詢失敗");
        continue;
      }
      const { source, cameras } = result.value;
      successful++;
      if (!source.cityCode) tdxGlobalAttempted = true;
      const byKey = new Map(tdxCameras.map(camera => [`${camera.name}:${camera.imgUrl || camera.pageUrl}`, camera]));
      for (const camera of cameras) byKey.set(`${camera.name}:${camera.imgUrl || camera.pageUrl}`, camera);
      tdxCameras = [...byKey.values()];
    }
    if (!successful) throw new Error(failures[0] || "TDX 路網資料全部查詢失敗");
    tdxState = "ready";
    tdxMessage = failures.length ? `部分路網查詢失敗：${failures.join("、")}` : "";
  } catch (error) {
    if (tdxRequest !== request) return;
    tdxState = tdxCameras.length ? "ready" : "failed";
    tdxMessage = request.signal.aborted ? "TDX 連線逾時，可重新載入。"
      : error.message.startsWith("TDX") ? error.message : `TDX 連線失敗：${error.message}`;
  } finally {
    clearTimeout(timeout);
    if (tdxRequest === request) {
      tdxRequest = null;
      updateAll(true);
    }
  }
}
