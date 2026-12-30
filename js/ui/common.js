// 顯示層統一十六方位；氣象風向是來向，箭頭表示吹往的方向。
// 1 m/s = 3.6 km/h；靜風時不畫出具誤導性的方向箭頭。
const WIND_CALM_KMH = 3.6;
const COMPASS_16 = ["正北 N", "北北東 NNE", "東北 NE", "東北東 ENE", "正東 E", "東南東 ESE", "東南 SE", "南南東 SSE", "正南 S", "南南西 SSW", "西南 SW", "西南西 WSW", "正西 W", "西北西 WNW", "西北 NW", "北北西 NNW"];

function getCompassDirName(az) {
  if (!Number.isFinite(az)) return "無資料";
  return COMPASS_16[Math.round((((az % 360) + 360) % 360) / 22.5) % 16];
}

function validWindDirection(from) {
  return Number.isFinite(from) && from >= 0 && from <= 360;
}

function windToDegrees(from) {
  return validWindDirection(from) ? (from + 180) % 360 : null;
}

function windBearingText(degrees) {
  return validWindDirection(degrees) ? getCompassDirName(degrees).split(" ")[0] + " " + Number(degrees.toFixed(1)) + "°" : "無資料";
}

function validWindSpeed(speed) {
  return Number.isFinite(speed) && speed >= 0;
}

// Open-Meteo visibility is stored in metres; convert only when displaying it.
function validVisibilityMeters(meters) {
  return Number.isFinite(meters) && meters >= 0 && meters <= 200000;
}
function visibilityKmText(meters) {
  if(!validVisibilityMeters(meters))return "—";
  if(meters>0 && meters<1)return "低於 0.001 km";
  return Number((meters/1000).toFixed(3))+" km";
}

function isCalmWind(speed, unit = "km/h") {
  return validWindSpeed(speed) && speed < (unit === "m/s" ? 1 : WIND_CALM_KMH);
}

function windDirectionText(from, speed, unit = "km/h") {
  if (isCalmWind(speed, unit)) return "近靜風（方向不定）";
  return validWindDirection(from) ? getCompassDirName(from).split(" ")[0] + "風 " + Number(from.toFixed(1)) + "°" : "無資料";
}

function showToast(msg) {
  const el = document.getElementById("toastBox");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove("show"), 2600);
}

function openModal(id) { document.getElementById(id).style.display = "flex"; }
function closeModal(id) { document.getElementById(id).style.display = "none"; }

let privateStatusLoading=false,privateStatusChecked=0;
function renderPrivateStatusButton(){
  const button=document.getElementById("privateStatusCheck");
  if(button){
    const cooldown=Date.now()-privateStatusChecked<30000;
    button.disabled=!privateMode||!isBrowserOnline||privateStatusLoading||cooldown;
    button.textContent=privateStatusLoading?"檢查中…":cooldown?"30 秒內免重複檢查":"檢查後端設定";
  }
}
async function checkPrivateStatus(){
  if(!privateMode||!isBrowserOnline||privateStatusLoading||Date.now()-privateStatusChecked<30000)return;
  const out=document.getElementById("privateStatusResult");
  if(!out)return;
  privateStatusLoading=true;privateStatusChecked=Date.now();renderPrivateStatusButton();
  setTimeout(renderPrivateStatusButton,30000);
  out.textContent="正在檢查私人後端設定…";
  try{
    const response=await fetch("/api/status",{method:"GET",credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(8000)});
    if(response.status===401||response.status===403)throw Error("登入或邀請權限失效；請重新開啟私人網站");
    if(response.status===404)throw Error("私人後端尚未部署此版本");
    if(!response.ok)throw Error("私人服務暫不可用（HTTP "+response.status+"）");
    const data=await response.json(),keys=["cwa","ai","tdx"],labels=["CWA","AI","TDX 道路鏡頭"];
    if(data?.version!==1||!keys.every(k=>["configured","disabled","incomplete"].includes(data[k])))throw Error("後端設定狀態格式不符");
    const text={configured:"設定具備，連線待實測",disabled:"未啟用",incomplete:"設定不完整，請管理者確認"};
    const lines=keys.map((key,i)=>labels[i]+"："+text[data[key]]);
    out.textContent="邀請身分已驗證 · "+twStamp(Date.now())+"\n"+lines.join("\n");
  }catch(error){
    out.textContent="無法檢查後端設定："+(error instanceof TypeError?"連線無法建立，請重新開啟私人網站":error.name==="TimeoutError"?"連線逾時":error instanceof SyntaxError?"後端回應格式不符":/^(登入或邀請權限失效；請重新開啟私人網站|私人後端尚未部署此版本|私人服務暫不可用（HTTP \d{3}）|後端設定狀態格式不符)$/.test(error.message)?error.message:"暫不可用");
  }finally{
    privateStatusLoading=false;renderPrivateStatusButton();

  }
}

function openSettingsModal() {
  document.getElementById("localApiSettings").hidden = privateMode;
  document.getElementById("privateApiInfo").hidden = !privateMode;
  renderPrivateStatusButton();
  document.getElementById("cwaKeyInput").value = privateMode ? "" : cwaApiKey;
  document.getElementById("inputPlaceName").value = planner.spot.label.replace(/^📍\s*/, "");
  document.getElementById("inputLat").value = planner.spot.lat.toFixed(4);
  document.getElementById("inputLon").value = planner.spot.lon.toFixed(4);
  document.getElementById("inputElev").value = planner.spot.elev ?? "";
  renderSpotImportPanel();
  openModal("settingsModal");
}

function isMobileViewport() { return window.innerWidth <= 820; }

function switchMobileTab(tab) {
  const btnMap = document.getElementById("tabBtnMap");
  const btnData = document.getElementById("tabBtnData");
  if (tab === "data") {
    document.body.classList.remove("mobile-tab-map");
    document.body.classList.add("mobile-tab-data");
    btnData.classList.add("active");
    btnMap.classList.remove("active");
    syncSpotMapLayout();
    updateAll(true);
  } else {
    document.body.classList.remove("mobile-tab-data");
    document.body.classList.add("mobile-tab-map");
    btnMap.classList.add("active");
    btnData.classList.remove("active");
    syncSpotMapLayout();
    setTimeout(() => {
      invalidateVisibleMapSize();
      updateAll(true);
    }, 60);
  }
}

function setAstroThemeMode(mode) {
  astroThemeMode = mode;
  const btnDay = document.getElementById("btnAstroDay");
  const btnNight = document.getElementById("btnAstroNight");
  btnDay.className = mode === "day" ? "mode-btn day-active" : "mode-btn";
  btnNight.className = mode === "night" ? "mode-btn night-active" : "mode-btn";

  if (mode === "day") {
    layerPrefs.sunrise = true;
    layerPrefs.sunset = true;
    layerPrefs.sun = true;
    layerPrefs.milkyway = false;
  } else {
    layerPrefs.sunrise = false;
    layerPrefs.sunset = false;
    layerPrefs.sun = false;
    layerPrefs.moon = true;
    layerPrefs.milkyway = true;
  }
  saveLayerPrefs();
  syncLayerCheckboxesUI();
  updateAll(true);
  renderTopSpotsList();
  showToast(mode === "day" ? "☀️ 太陽圖層已開啟（含日出／日落方位）" : "🌌 銀河圖層已開啟");
}

function syncLayerCheckboxesUI() {
  document.querySelectorAll("#layerPopover input[data-layer-key]").forEach(chk => {
    const key = chk.getAttribute("data-layer-key");
    chk.checked = !!layerPrefs[key];
  });
  const preset=document.getElementById("astroLayerPreset");
  if(preset)preset.value=astroLayerPresetValue();
  const btnFov = document.getElementById("btnFabFov");
  const btnCctv = document.getElementById("btnFabCctv");
  if (btnFov) {
    const canAim = typeof hasTargetBearing === "function" && hasTargetBearing();
    btnFov.textContent = canAim ? "對準" : "視角";
    btnFov.title = canAim ? "對準目前目標" : "顯示／隱藏鏡頭視角扇形";
    btnFov.setAttribute("aria-label", btnFov.title);
    btnFov.classList.toggle("active", !!layerPrefs.fov);
  }
  if (btnCctv) btnCctv.classList.toggle("active", !!layerPrefs.cctv);
}

function quickAimOrToggleFov() {
  if (typeof hasTargetBearing === "function" && hasTargetBearing()) viewAim();
  else quickToggleLayer("fov");
}

function toggleLayerPopover(ev) {
  if (ev) ev.stopPropagation();
  const pop = document.getElementById("layerPopover");
  pop.classList.toggle("open");
}

// Presets affect only astronomical map overlays.
const astroLayerGroups={
  all:["sunrise","sunset","moonrise","moonset","sun","moon","milkyway"],
  events:["sunrise","sunset","moonrise","moonset"],sun:["sun"],moon:["moon"],galaxy:["milkyway"],off:[]
};
function astroLayerPresetValue(){
  const all=astroLayerGroups.all;
  return Object.keys(astroLayerGroups).find(k=>all.every(x=>!!layerPrefs[x]===astroLayerGroups[k].includes(x)))||"custom";
}
function applyAstroLayerPreset(value){
  if(!Object.prototype.hasOwnProperty.call(astroLayerGroups,value))return;
  for(const key of astroLayerGroups.all)layerPrefs[key]=astroLayerGroups[value].includes(key);
  saveLayerPrefs();syncLayerCheckboxesUI();updateAll(true);
}

function onLayerToggleChange(chk) {
  const key = chk.getAttribute("data-layer-key");
  layerPrefs[key] = chk.checked;
  saveLayerPrefs();
  syncLayerCheckboxesUI();
  updateAll(true);
}

function quickToggleLayer(key) {
  layerPrefs[key] = !layerPrefs[key];
  saveLayerPrefs();
  syncLayerCheckboxesUI();
  updateAll(true);
  const names = { fov: "鏡頭 FOV 扇形", cctv: "即時監視器圖層", sun: "太陽線", moon: "月亮線", milkyway: "銀心線", wind: "風向圖層" };
  showToast(`${layerPrefs[key] ? "✅ 已開啟" : "⬜ 已隱藏"}${names[key] || key}`);
}

function toggleScoreDetails() {
  readTab("weather");rd("wxDetailBox").closest("details").open=true;
  const box = document.getElementById("wxDetailBox");
  if (box) box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function navigateToSpot() {
  const url = `https://www.google.com/maps/dir/?api=1&destination=${planner.spot.lat.toFixed(6)},${planner.spot.lon.toFixed(6)}`;
  window.location.href = url;
}

let locationAttempt = 0,locationFlight=null;
function usablePhotoLocation(pos,now=Date.now()){
  const {latitude,longitude,accuracy}=pos?.coords||{};
  return [latitude,longitude,accuracy,pos?.timestamp].every(Number.isFinite)&&
    Math.abs(latitude)<=90&&Math.abs(longitude)<=180&&accuracy>=0&&accuracy<=1000&&
    pos.timestamp<=now&&now-pos.timestamp<=30000;
}
function smartLocateUser(){
  const revision=mapPickRevision,initial=planner.spot;
  // The automatic mobile request, toolbar and retry share the same GPS work.
  if(locationFlight?.revision===revision&&locationFlight.initial===initial)return locationFlight.promise;
  const flight={revision,initial,ticket:++locationAttempt,promise:null};
  locationFlight=flight;
  flight.promise=runSmartLocation(flight).finally(()=>{if(locationFlight===flight)locationFlight=null});
  return flight.promise;
}
async function runSmartLocation({ticket,revision,initial}){
  const current=()=>ticket===locationAttempt&&revision===mapPickRevision&&initial===planner.spot;
  const notice=document.getElementById("gpsNotice");
  const message=notice.querySelector("span"),retry=notice.querySelector("button");
  notice.hidden=false;retry.hidden=true;
  message.textContent="正在取得目前位置，請允許瀏覽器定位。";
  const getGeo=opts=>new Promise((resolve,reject)=>{
    if(!navigator.geolocation)return reject(new Error("unsupported"));
    navigator.geolocation.getCurrentPosition(resolve,reject,opts);
  });
  try{
    let pos;
    try{
      pos=await getGeo({enableHighAccuracy:true,timeout:8000,maximumAge:0});
      if(!usablePhotoLocation(pos))throw Error("accuracy");
    }catch(err){
      if(!current()||err.code===1||!navigator.geolocation)throw err;
      pos=await getGeo({enableHighAccuracy:false,timeout:5000,maximumAge:15000});
    }
    if(!current())return;
    if(!usablePhotoLocation(pos))throw Error("accuracy");
    const {latitude:lat,longitude:lon,accuracy}=pos.coords;
    // GPS altitude is relative to the ellipsoid (and can lack vertical
    // accuracy). The terrain/sea-level estimate used by photography must
    // instead come from the ground-elevation service, or stay unknown.
    message.textContent="已取得定位（精度約 "+Math.ceil(accuracy)+" 公尺），正在取得地形海拔…";
    const height=await fetchPointElevation(lat,lon,null);
    if(!current())return;
    const elev=Number.isFinite(height)&&height>=-100&&height<=6000?Math.round(height):null;
    const label="目前位置（精度約 "+Math.ceil(accuracy)+" 公尺 · "+(elev===null?"海拔未取得":"地形海拔推估")+"）";
    const select=document.getElementById("spotSelect");
    select.querySelector('option[value="current"]')?.remove();
    select.add(new Option(label,"current"),0);
    select.value="current";
    document.getElementById("updateSpotBtn").disabled=true;
    document.getElementById("deleteSpotBtn").disabled=true;
    notice.hidden=true;
    // Commit once, so a DEM response cannot trigger a second forecast or
    // terrain scan, nor replace a location the user selected in the meantime.
    setLocation(lat,lon,elev,null,label,true);
    showToast("📍 "+label);
  }catch(err){
    if(!current())return;
    const reason=err.code===1?"未允許定位":err.code===3?"定位逾時":err.message==="accuracy"?"定位精度不足（超過 1 km、過期或缺值）":"無法取得位置";
    const fallback=initial.label.startsWith("預設機位 · ");
    message.textContent=reason+(fallback?"，下方是預設機位，並非你的所在地。":"，保留原機位。");
    if(fallback&&!currentWxData)fetchWeatherForecast(initial.lat,initial.lon,true);
    retry.hidden=false;
    showToast(reason+"，可手動選擇機位");
  }finally{
    if(ticket===locationAttempt&&!current())notice.hidden=true;
  }
}
