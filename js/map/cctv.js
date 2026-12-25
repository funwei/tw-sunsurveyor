let roadState = "idle", roadCameras = [], privateTdxEnabled=false;
function tdxLocalKeyAllowed(){return typeof privateMode === "undefined" || !privateMode}
function hasTdxCredentials() {
  return tdxLocalKeyAllowed()?Boolean(tdxCredentials.id && tdxCredentials.secret):privateTdxEnabled;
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
// Only coordinates in the Taiwan region and the published HTTPS highway
// authority endpoints are candidates. One corrupt row must not hide all others.
function taiwanCameraCoordinates(lat,lon) {
  const num=v=>typeof v==="number"?v:typeof v==="string"&&/^[-+]?\d+(?:\.\d+)?$/.test(v.trim())?Number(v):NaN;
  lat=num(lat);lon=num(lon);
  return Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=20&&lat<=28&&lon>=115&&lon<=125?{lat,lon}:null;
}
function parseRoadCameras(rows){
  if(!Array.isArray(rows))throw Error("catalog");
  return rows.flatMap(row=>{
    if(!Array.isArray(row))return [];
    const [lat,lon,raw,name]=row,coords=taiwanCameraCoordinates(lat,lon),pageUrl=usableCameraUrl(raw);
    if(!coords||!pageUrl)return [];
    const u=new URL(pageUrl);
    if(u.protocol!=="https:"||u.port||!u.hostname.endsWith(".thb.gov.tw"))return [];
    return [{...coords,pageUrl,imgUrl:pageUrl,name:typeof name==="string"&&name.trim()?name.trim().slice(0,160):"公路局監視器",source:"公路局"}];
  });
}
async function loadOpenRoads() {
  roadState = "loading";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch("./data/thb-cameras.json", { signal: controller.signal, cache:"no-cache" });
    if (!response.ok) throw Error("catalog");
    const rows = await response.json();
    roadCameras = parseRoadCameras(rows);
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
  if (tdxLocalKeyAllowed() && member && tdxState !== "failed" && tdxState !== "loading") {
    const wantedCities = getNearbyTdxCities().map(city => city.code);
    if (tdxState === "idle" || wantedCities.some(code => !tdxLoadedCityCodes.has(code)) || !tdxGlobalAttempted) loadTdxCctv();
  }
  if (roadState === "idle") loadOpenRoads();
  const cameras = visibleRoadCameras(bounds, mapCenter);
  // Listing a camera does not download image/video data. Preview only the
  // camera the person selects. Failed streams keep their external fallback.
  const pending = roadState === "loading" || member && tdxState === "loading";
  status.hidden = false;
  const retryTdx = member && (tdxState === "failed" || Boolean(tdxMessage));
  const retry = roadState === "failed" || retryTdx;
  status.disabled = pending || !retry;
  status.style.color = cameras.length ? "#99f6e4" : "#fbbf24";
  const source = [...new Set(cameras.map(cam => cam.source))].join("＋");
  status.textContent = cameras.length ? `📹 ${source} ${cameras.length} 處｜點選才預覽`+(retry&&!pending?"；部分清單異常，點此重試":"")
    : pending ? "📹 載入附近監視器清單…"
    : retry ? "📹 清單載入異常｜點此重試"
    : "📹 此範圍無鏡頭｜請縮小地圖";
  cameras.forEach(cam => {
    const state=cameraStatus(cam);
    const colors=state==="ready"?["#155e75","#67e8f9"]:state==="unavailable"||state==="external"?["#334155","#cbd5e1"]:["#1e3a8a","#93c5fd"];
    const m = L.marker([cam.lat, cam.lon], {
      icon: L.divIcon({
        className: "",
        html: `<div style="background:${colors[0]};border:2px solid ${colors[1]};color:#fff;border-radius:50%;width:28px;height:28px;display:flex;align-items:center;justify-content:center;font-size:14px;box-shadow:0 2px 8px rgba(0,0,0,0.8);transform:translate(-14px,-14px);">📹</div>`,
        iconSize: [0, 0]
      })
    }).addTo(cctvLayerGroup);
    const label = document.createElement("span");
    label.textContent = `📹 ${cam.name} · ${state==="ready"?"近期取得過畫面":state==="unavailable"?"預覽失敗，可開來源":state==="external"?"僅提供來源連結":"未檢查影像"}`;
    m.bindTooltip(label, { direction: "top" });
    m.on("click", event => {
      if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
      openCctvPreview(cam);
    });
  });
  updateTdxStatus();
}

const cctvAvailability = new Map();
let cctvPreview = null, selectedCctv = null;

function cctvSourceKey(cam) {
  return cam.imgUrl ? `image:${cam.imgUrl}` : `video:${cam.pageUrl}`;
}
function embeddedCameraUrl(cam){
  const value=usableCameraUrl(cam.imgUrl||cam.pageUrl);
  if(!value)return "";
  const url=new URL(value);
  // Never mixed-content upgrade or guess a different endpoint.
  return url.protocol==="https:"&&!url.port?value:"";
}
function cameraStatus(cam,now=Date.now()){
  if(!embeddedCameraUrl(cam))return "external";
  const key=cctvSourceKey(cam),entry=cctvAvailability.get(key);
  if(!entry||now<entry.at||now-entry.at>5*60*1000){cctvAvailability.delete(key);return "unknown"}
  return entry.state;
}
function rememberCameraStatus(cam,state){
  const key=cctvSourceKey(cam);cctvAvailability.delete(key);
  cctvAvailability.set(key,{state,at:Date.now()});
  if(cctvAvailability.size>400)cctvAvailability.delete(cctvAvailability.keys().next().value);
}
function handleCctvMapStatusClick() {
  if (roadState === "failed") roadState = "idle";
  if (hasTdxCredentials()&&(tdxState==="failed"||tdxMessage)) {
    if(!tdxLocalKeyAllowed()){requestPrivateTdxCctv();return}
    tdxGlobalAttempted=false;tdxLoadedCityCodes.clear();tdxState="idle";tdxMessage="";
  }
  renderCctvMarkers();
  showToast("正在重新載入監視器清單");
}

function loadCctvMedia(cam) {
  const value=embeddedCameraUrl(cam);
  if(!value)throw Error("Unsupported preview URL");
  const useVideo = !cam.imgUrl;
  const media = document.createElement(useVideo ? "video" : "img");
  const url = new URL(value);
  if (cam.source === "公路局") url.searchParams.set("t", Date.now());
  media.style.cssText = "width:100%;height:100%;object-fit:contain;";
  if (useVideo) {
    media.muted = true;media.playsInline = true;media.preload = "auto";
    media.controls = true;media.autoplay = true;
  } else {
    media.alt = cam.name;media.referrerPolicy = "no-referrer";
  }
  let finish,done=false;
  const ready = new Promise(resolve => { finish = resolve; });
  const readyEvent = useVideo ? "loadeddata" : "load";
  const onLoad = () => settle(useVideo ? media.videoWidth > 0 : media.naturalWidth > 0);
  const onError = () => settle(false);
  const timeout = setTimeout(onLoad, 6500);
  function settle(ok) {
    if(done)return;done=true;clearTimeout(timeout);
    media.removeEventListener(readyEvent, onLoad);
    media.removeEventListener("error", onError);
    finish(ok);
  }
  media.addEventListener(readyEvent, onLoad);
  media.addEventListener("error", onError);
  media.src = url.href;
  return {media,ready,dispose(){
    settle(false);
    if(useVideo)media.pause();
    media.removeAttribute("src");
    if(useVideo)media.load();
  }};
}

function cctvPreviewMessage(text){
  const msg=document.createElement("p");
  msg.className="cctv-message";msg.textContent=text;
  document.getElementById("cctvMedia").replaceChildren(msg);
  document.getElementById("cctvPreviewStatus").textContent=text;
}
async function openCctvPreview(cam) {
  closeCctvModal();
  selectedCctv=cam;
  const sub=document.getElementById("cctvModalSub"),link=document.getElementById("cctvExtLink"),retry=document.getElementById("cctvRetry");
  const source=usableCameraUrl(cam.pageUrl);
  document.getElementById("cctvModalTitle").textContent = `📹 ${cam.name}`;
  sub.textContent = `${cam.source}｜座標 ${cam.lat.toFixed(4)}°N, ${cam.lon.toFixed(4)}°E`;
  link.hidden=!source;
  if(source){link.href=source;link.textContent=new URL(source).protocol==="http:"?"另開來源（HTTP 未加密）":"另開來源連結"}
  else link.removeAttribute("href");
  retry.hidden=!embeddedCameraUrl(cam);retry.disabled=true;
  openModal("cctvPreviewModal");
  if(!embeddedCameraUrl(cam)){
    cctvPreviewMessage("此來源不支援安全的 HTTPS 內嵌預覽。可另開來源確認；未取得現場畫面。");
    return;
  }
  cctvPreviewMessage("正在載入選定監視器…");
  let preview;
  function unavailable(){
    if(selectedCctv!==cam||cctvPreview!==preview)return;
    rememberCameraStatus(cam,"unavailable");
    cctvPreview=null;preview?.dispose();
    cctvPreviewMessage("影像無法預覽（來源限制、格式或網路異常）。可重試或另開來源；不代表現場無霧或無雨。");
    retry.disabled=false;renderCctvMarkers();
  }
  try {preview=loadCctvMedia(cam);cctvPreview=preview}
  catch {cctvPreview=null;preview=null;unavailable();return}
  const ready=await preview.ready;
  if(cctvPreview!==preview||selectedCctv!==cam)return;
  if(!ready){unavailable();return}
  rememberCameraStatus(cam,"ready");
  preview.media.addEventListener("error",unavailable,{once:true});
  document.getElementById("cctvMedia").replaceChildren(preview.media);
  document.getElementById("cctvPreviewStatus").textContent="剛取得畫面；影像實際拍攝時間未驗證。";
  retry.disabled=false;
  renderCctvMarkers();
}
function retryCctvPreview(){if(selectedCctv)openCctvPreview(selectedCctv)}
function closeCctvModal() {
  const preview=cctvPreview;cctvPreview=null;selectedCctv=null;
  preview?.dispose();
  closeModal("cctvPreviewModal");
  document.getElementById("cctvMedia").replaceChildren();
  document.getElementById("cctvPreviewStatus").textContent="";
  document.getElementById("cctvExtLink").removeAttribute("href");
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

function requestPrivateTdxCctv(){
  if(tdxLocalKeyAllowed()||tdxRequest)return;
  privateTdxEnabled=true;resetTdxCctv();
  layerPrefs.cctv=true;saveLayerPrefs();syncLayerCheckboxesUI();
  loadTdxCctv();updateAll(true);
}
function disablePrivateTdxCctv(){
  if(tdxLocalKeyAllowed())return;
  privateTdxEnabled=false;resetTdxCctv();updateAll(true);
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
  if (typeof value !== "string" || value.length>2048) return "";
  try {
    const url = new URL(value.trim());
    if (["https:","http:"].includes(url.protocol)&&!url.username&&!url.password&&/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname)&&!url.hostname.endsWith(".local")) return url.href;
  } catch {}
  return "";
}

function parseTdxCameras(payload, networkLabel = "道路") {
  const records = Array.isArray(payload) ? payload : payload?.CCTVs || payload?.cctvs;
  if (!Array.isArray(records)) throw new Error("TDX 回傳格式異常");
  const cameras = new Map();
  for (const row of records) {
    if (!row) continue;
    const coords=taiwanCameraCoordinates(row.PositionLat ?? row.Position?.PositionLat,row.PositionLon ?? row.Position?.PositionLon);
    if(!coords)continue;
    const stream = usableCameraUrl(row.VideoStreamURL);
    const image = usableCameraUrl(row.VideoImageURL || row.ImageURL);
    const pageUrl = stream || image;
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
    cameras.set(`${networkLabel}:${row.CCTVID || pageUrl}`, { name:name.slice(0,200), ...coords, imgUrl, pageUrl, source: "TDX" });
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
  const status = document.getElementById(tdxLocalKeyAllowed()?"tdxStatus":"privateTdxStatus");
  if(!status)return;
  let message = tdxMessage || (!tdxLocalKeyAllowed()?(privateTdxEnabled?"TDX 已選用，按手動載入更新。":"TDX 預設關閉，公路局鏡頭仍可使用。"):tdxCredentials.id && tdxCredentials.secret
    ? "已設定 TDX 金鑰。開啟 CCTV 圖層即可載入。"
    : "公路局省道影像免金鑰，直接點地圖 📹。");
  if (tdxState === "loading") message = "TDX 正在查詢國道、省道及附近縣市道路…";
  if (tdxState === "ready" && !tdxMessage) {
    const count=getNearbyTdxCameras().length;
    if (!layerPrefs.cctv) message = "TDX｜CCTV 圖層已關閉。";
    else message = `TDX｜目前機位15公里內有 ${count} 處清單候選；點選才預覽，畫面可能失效。`;
  }
  if (status.textContent !== message) status.textContent = message;
}

async function loadTdxCctv() {
  if (tdxRequest || !hasTdxCredentials()) return;
  const relay=!tdxLocalKeyAllowed();
  const cities = getNearbyTdxCities().slice(0,relay?1:4).filter(city => !tdxLoadedCityCodes.has(city.code));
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
    let token="";
    if(!relay){
    const tokenResponse = await fetch("https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "client_credentials", client_id: tdxCredentials.id, client_secret: tdxCredentials.secret
      }),
      signal: request.signal
    });
    if (!tokenResponse.ok) throw new Error(`TDX 驗證失敗（HTTP ${tokenResponse.status}）`);
    token = (await tokenResponse.json()).access_token;
    if (typeof token !== "string" || !token) throw new Error("TDX 未回傳存取權杖");
    }

    const sources = [];
    if (includeGlobal) sources.push(
      { label: "國道", path: "Freeway" },
      { label: "省道", path: "Highway" }
    );
    for (const city of cities) sources.push({ label: city.name, path: `City/${encodeURIComponent(city.code)}`, cityCode: city.code });
    const results = await Promise.allSettled(sources.map(async source => {
      const url = relay?"/api/tdx/cctv/"+source.path:`https://tdx.transportdata.tw/api/basic/v2/Road/Traffic/CCTV/${source.path}?$format=JSON`;
      const response = await fetch(url, {
        headers: relay?{Accept:"application/json"}:{Authorization:`Bearer ${token}`,Accept:"application/json"},
        signal: request.signal,...(relay?{credentials:"same-origin",cache:"no-store"}:{})
      });
      if(relay&&response.status===429)throw Error("TDX 額度或速率已達上限");
      if(relay&&response.status===503)throw Error("TDX 私人後端尚未啟用或暫時不可用");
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
