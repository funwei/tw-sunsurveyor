const CWA_SAT_ROOT = "https://www.cwa.gov.tw/Data/satellite/";
const CWA_SAT_REGIONS = { FDK: "全景", LCC: "東亞", TWI: "臺灣" };
const CWA_SAT_TYPES = { VIS_Gray: "可見光", IR1_CR: "紅外線彩色", IR1_MB: "色調強化", IR1_Gray: "黑白", TRGB: "真實色" };

function cwaSatProduct(region, type) {
  const size = region !== "TWI" ? 2750 : type === "TRGB" ? 1350 : type === "VIS_Gray" ? 1000 : 800;
  return `${region}_${type}_${size}`;
}

let cwaSatRegion = "TWI", cwaSatType = "IR1_CR", cwaSatHours = 3, cwaSatSpeedSec = 0.5, cwaSatLoop = true;
let satLoadController = null, satAutoPlayRequested = false, satLoadingHistory = false;
let satLoadToken = 0, satAnimFrames = [], satAnimIdx = 0, satAnimPlaying = false, satAnimTimer = null;

function stopSatAnimTimer() { if (satAnimTimer) { clearInterval(satAnimTimer); satAnimTimer = null; } }
function syncCwaSatControlsUI() {
  document.querySelectorAll(".cwa-sat-tab").forEach(btn => btn.classList.toggle("active", btn.getAttribute("data-type") === cwaSatType));
  const iconPlay = document.getElementById("iconCwaPlay"), iconStop = document.getElementById("iconCwaStop");
  if (iconPlay) iconPlay.style.background = satAnimPlaying ? "#005bab" : "#8c8c8c";
  if (iconStop) iconStop.style.background = !satAnimPlaying ? "#005bab" : "#8c8c8c";
}
function setCwaSatType(type) { if (Object.hasOwn(CWA_SAT_TYPES, type)) { cwaSatType = type; renderModalSatImage(); } }
function setCwaSatRegion(region) { if (Object.hasOwn(CWA_SAT_REGIONS, region)) { cwaSatRegion = region; renderModalSatImage(); } }
function setCwaSatHours(hours) { if ([3, 6, 9, 12].includes(hours)) { cwaSatHours = hours; renderModalSatImage(true); } }
function onSatDataSaverToggle() { renderModalSatImage(false); }
function onCwaSatSpeedChange(val) {
  const speed = Number(val);
  cwaSatSpeedSec = Number.isFinite(speed) && speed > 0 ? Math.min(2, Math.max(0.2, speed)) : 0.5;
  document.getElementById("cwaSatSpeedLabel").textContent = `播放速度（${cwaSatSpeedSec} 秒）`;
  if (satAnimPlaying) restartSatAnimTimer();
}
function setCwaSatLoop(isLoop) { cwaSatLoop = isLoop; }
function cwaSatPlay() {
  if (satLoadController && satLoadingHistory) { satAutoPlayRequested = true; return; }
  if (satAnimFrames.length <= 1) { renderModalSatImage(true); return; }
  satAnimPlaying = true; syncCwaSatControlsUI(); restartSatAnimTimer();
}
function cwaSatStop() { satAutoPlayRequested = false; satAnimPlaying = false; stopSatAnimTimer(); syncCwaSatControlsUI(); }
function onSelectStaticSatFrame(idxStr) { cwaSatStop(); showSatFrameAt(parseInt(idxStr, 10) || 0); }
function stepSatFrame(delta) { cwaSatStop(); showSatFrameAt(satAnimIdx + delta); }
function showSatFrameAt(index) {
  if (!satAnimFrames.length || !Number.isInteger(index)) return;
  satAnimIdx = ((index % satAnimFrames.length) + satAnimFrames.length) % satAnimFrames.length;
  const f = satAnimFrames[satAnimIdx];
  const img = document.getElementById("satStandaloneImg");
  const token = satLoadToken;
  const source = f.imgEl.src;
  img.onerror = () => {
    if (token !== satLoadToken || img.src !== source) return;
    cwaSatStop();
    img.hidden = true;
    img.style.display = "none";
    document.getElementById("satHelp").hidden = false;
    document.getElementById("satLoadStatusPill").textContent = "影像顯示失敗，可重新載入";
  };
  document.getElementById('satHelp').hidden=true;img.hidden=false;img.src = source;
  img.style.removeProperty("display");
  document.getElementById("satStaticTimeSelect").value = String(satAnimIdx);
  document.getElementById("cwaSatImgHeaderBar").textContent = f.fullLabel;
}
function restartSatAnimTimer() {
  stopSatAnimTimer(); syncCwaSatControlsUI();
  if (!satAnimPlaying || satAnimFrames.length <= 1) return;
  satAnimTimer = setInterval(() => {
    if (!cwaSatLoop && satAnimIdx >= satAnimFrames.length - 1) { cwaSatStop(); return; }
    showSatFrameAt(satAnimIdx + 1);
  }, Math.max(150, Math.round(cwaSatSpeedSec * 1000)));
}
// Cancel outstanding image elements as well as ignoring stale UI updates.
function cancelSatLoad() {
  ++satLoadToken;
  satLoadController?.abort();
  satLoadController = null;
  satLoadingHistory = false;
  cwaSatStop();
  satAnimFrames = [];
  satAnimIdx = 0;
  const img = document.getElementById("satStandaloneImg");
  img.onerror = null;
  img.hidden = true;
  img.style.display = "none";
  img.removeAttribute("src");
  const select = document.getElementById("satStaticTimeSelect");
  select.replaceChildren();
  select.disabled = true;
}

function preloadImageObj(url, timeoutMs = 4500, signal) {
  return new Promise(resolve => {
    if (signal?.aborted) { resolve(null); return; }
    const im = new Image();
    im.referrerPolicy = "no-referrer";
    let settled = false, tid;
    function settle(result) {
      if (settled) return;
      settled = true;
      clearTimeout(tid);
      signal?.removeEventListener("abort", cancel);
      im.onload = im.onerror = null;
      if (!result) im.removeAttribute("src");
      resolve(result);
    }
    function cancel() { settle(null); }
    signal?.addEventListener("abort", cancel, {once: true});
    tid = setTimeout(cancel, timeoutMs);
    im.onload = () => settle(im.naturalWidth > 0 ? im : null);
    im.onerror = cancel;
    im.src = url;
  });
}

async function firstSatImage(urls, signal) {
  if (signal.aborted || !urls.length) return null;
  const race = new AbortController();
  const cancelRace = () => race.abort();
  signal.addEventListener("abort", cancelRace, {once: true});
  try {
    return await Promise.any(urls.map(async url => {
      const im = await preloadImageObj(url, 6500, race.signal);
      if (!im) throw new Error("無有效影像");
      return im;
    })).catch(() => null);
  } finally {
    signal.removeEventListener("abort", cancelRace);
    race.abort();
  }
}
function cwaSatFrameSpec(code, time) {
  const stamp = new Date(time + 8 * 3600000).toISOString().slice(0, 16);
  const filename = stamp.replace("T", "-").replace(":", "-");
  return {
    url: `${CWA_SAT_ROOT}${code}/${code}-${filename}.jpg`,
    time,
    fullLabel: stamp.replace("T", " ") + "（臺灣時間）"
  };
}

async function renderModalSatImage(autoPlayAfterLoad = false) {
  const img = document.getElementById("satStandaloneImg");
  const select = document.getElementById("satStaticTimeSelect");
  const header = document.getElementById("cwaSatImgHeaderBar");
  const status = document.getElementById("satLoadStatusPill");
  const saver = document.getElementById("chkSatDataSaver").checked;
  const code = cwaSatProduct(cwaSatRegion, cwaSatType);
  const label = `${CWA_SAT_REGIONS[cwaSatRegion]}・${CWA_SAT_TYPES[cwaSatType]}`;
  cancelSatLoad();
  const token = satLoadToken;
  const controller = new AbortController();
  satLoadController = controller;
  const {signal} = controller;
  satAutoPlayRequested = autoPlayAfterLoad;
  satLoadingHistory = !saver || autoPlayAfterLoad;
  const slotMs = 10 * 60000;
  // The official page notes a publication lag of roughly 20 minutes.
  const latestSlot = Math.floor((Date.now() - 20 * 60000) / slotMs) * slotMs;

  img.style.display = "none";
  img.hidden=true;document.getElementById("satHelp").hidden=true;
  img.removeAttribute("src");
  img.alt = `CWA ${label}雲圖`;
  select.replaceChildren();
  select.disabled = true;
  header.textContent = `${label}｜載入中…`;
  status.textContent = "載入中…";
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    header.textContent = `${label}｜目前離線`;
    status.textContent = "目前離線 · 恢復連線後重新載入";
    document.getElementById("satHelp").hidden = false;
    satLoadController = null;
    satAutoPlayRequested = false;
    satLoadingHistory = false;
    return;
  }

  try {
    const recent = new Map();
    const suffix={TWI:"003",LCC:"002",FDK:"001"}[cwaSatRegion];
    const product={IR1_CR:"O-B0028",IR1_Gray:"O-B0029",VIS_Gray:"O-B0031",IR1_MB:"O-B0030"}[cwaSatType];
    const sourceUrl=product&&suffix?"https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Observation/"+product+"-"+suffix+".jpg":null;
    const latestUrls=[sourceUrl,CWA_SAT_ROOT+code+"/"+code+".jpg"].filter(Boolean);
    const latest = await firstSatImage(latestUrls, signal);
    let selected=latest;
    if (token !== satLoadToken) return;
    let latestLabel = `${label}｜氣象署${latest && latest.src===sourceUrl?"開放資料":""} · 觀測時間見圖面`;
    if (!selected) {
      for (let offset = 0; offset < 2 && !selected; offset++) {
        const spec = cwaSatFrameSpec(code, latestSlot - offset * slotMs);
        selected = await preloadImageObj(spec.url, 3200, signal);
        if (token !== satLoadToken) return;
        recent.set(spec.time, selected);
        if (selected) latestLabel = `${label}｜${spec.fullLabel}`;
      }
    }

    function displayFrames(frames) {
      satAnimFrames = frames;
      select.replaceChildren(...frames.map((frame, index) => new Option(frame.fullLabel, index)).reverse());
      select.disabled = frames.length < 2;
      if (frames.length) showSatFrameAt(satAutoPlayRequested && frames.length > 1 ? 0 : frames.length - 1);
    }
    const latestFrame = selected ? { imgEl: selected, fullLabel: latestLabel } : null;
    if (latestFrame) displayFrames([latestFrame]);
    document.getElementById("satHelp").hidden=!!selected;
    if (saver && !autoPlayAfterLoad) {
      header.textContent = selected ? latestLabel : `${label}｜暫無影像`;
      status.textContent = selected ? "單張 · 按播放載入歷史影像" : "來源載入失敗，可切換圖種或外開";
      return;
    }

    status.textContent = "讀取歷史影像…";
    const step = (cwaSatHours <= 3 ? 10 : cwaSatHours <= 6 ? 20 : 30) * 60000;
    const loaded = [];
    const specs = Array.from({ length: Math.floor(cwaSatHours * 3600000 / step) + 1 },
      (_, index) => cwaSatFrameSpec(code, latestSlot - index * step));
    for (let i = 0; i < specs.length; i += 5) {
      const batch = await Promise.all(specs.slice(i, i + 5).map(async spec => {
        const frame = recent.has(spec.time) ? recent.get(spec.time) : await preloadImageObj(spec.url, 4500, signal);
        return frame ? { imgEl: frame, fullLabel: `${label}｜${spec.fullLabel}` } : null;
      }));
      if (token !== satLoadToken) return;
      loaded.push(...batch.filter(Boolean));
    }
    if (loaded.length) displayFrames(loaded.reverse());
    if (!satAnimFrames.length) {
      header.textContent = `${label}｜暫無影像`;
      status.textContent = "來源載入失敗，可切換圖種或外開";
    } else {
      status.textContent = loaded.length ? `已載入 ${loaded.length}/${specs.length} 張${loaded.length < specs.length ? "（部分缺圖）" : ""}` : "歷史影像暫缺｜顯示最新圖";
      if (satAutoPlayRequested && satAnimFrames.length > 1) {
        satAnimPlaying = true;
        restartSatAnimTimer();
      }
    }
  } finally {
    if (satLoadController === controller) {
      satLoadController = null;
      satAutoPlayRequested = false;
      satLoadingHistory = false;
    }
  }
}

function switchCamOverlay(mode) {
  const iframe = document.getElementById("camIframe"), imgWrap = document.getElementById("satImgWrap"), extLink = document.getElementById("camExternalFallbackLink");
  const windy=mode==="clouds";
  imgWrap.hidden=windy;iframe.hidden=!windy;
  document.getElementById("camModalTitle").textContent=windy?"Windy 雲量預報":"氣象署衛星觀測";
  document.querySelectorAll("#camModal .cam-modal-toolbar button").forEach((btn,i)=>{if(i<2)btn.setAttribute("aria-pressed",String(i===Number(windy)))});
  if (mode === "clouds") {
    cancelSatLoad(); imgWrap.style.display = "none"; iframe.style.display = "block";
    if (extLink) extLink.href = `https://www.windy.com/-Clouds-clouds?clouds,${planner.spot.lat.toFixed(3)},${planner.spot.lon.toFixed(3)},9`;
    iframe.src = `https://embed.windy.com/embed.html?type=map&location=coordinates&metricRain=mm&metricTemp=%C2%B0C&metricWind=km%2Fh&zoom=9&overlay=clouds&product=ecmwf&level=surface&lat=${planner.spot.lat.toFixed(3)}&lon=${planner.spot.lon.toFixed(3)}`;
  } else {
    iframe.style.display = "none"; iframe.src = "about:blank"; imgWrap.style.display = "flex";
    if (extLink) extLink.href = "https://www.cwa.gov.tw/V8/C/W/OBS_Sat.html";
    renderModalSatImage();
  }
}
function openCamModal(mode = "cwa_sat") { openModal("camModal"); switchCamOverlay(mode); }
document.addEventListener("keydown", e=>{if(e.key==="Escape"&&document.getElementById("camModal").style.display==="flex")closeCamModal()});
function closeCamModal() { cancelSatLoad(); closeModal("camModal"); document.getElementById("camIframe").src = "about:blank"; }

