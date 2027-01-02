// 現場鏡頭：點選才載入，同時最多一個播放器。僅供現場參考，不影響評分與預報。
(function () {
  "use strict";
  const REGIONS = [["all","全部"],["north","北部"],["central","中部"],["south","南部"],["east","東部"],["island","離島"]];
  const byId = id => document.getElementById(id);
  let active = null, shownSpot = "", shownView = "", region = "all";
  let nearby = false, origin = null, roadData = null, roadLoad = null;

  function make(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  }
  function officialUrl(value) {
    try { const u = new URL(value); return u.protocol === "https:" && u.hostname.endsWith(".gov.tw") || u.hostname === "www.taiwan.net.tw" && u.protocol === "https:" ? u.href : ""; } catch { return ""; }
  }
  function sourceUrl(cam) {
    if (["private","youtube"].includes(cam.sourceType)) {
      try { const u = new URL(cam.page); return u.origin === "https://www.youtube.com" && u.pathname === "/watch" && /^[\w-]{11}$/.test(u.searchParams.get("v") || "") ? u.href : ""; } catch { return ""; }
    }
    return officialUrl(cam.page);
  }
  function kind(cam) {
    // 暫停中但已有影片網址者仍可點開：來源恢復播出就能直接看。
    if (/^[\w-]{11}$/.test(cam.video || "")) return "video";
    const host = cam.image ? new URL(cam.image).hostname : "";
    return /\.thb\.gov\.tw$/.test(host) || (/^trafficvideo\d*\.tainan\.gov\.tw$/.test(host) || host === "cctv.klcg.gov.tw") ? "image" : "page";
  }

  // ---- 故障標示與自我修復 ----
  // 1. 每次播放：YouTube 或快照回報錯誤就標示故障並自動重試；一有畫面立即清除。
  // 2. 故障紀錄只存在這支裝置，30 分鐘後自動失效，不會永久擋住鏡頭。
  // 3. data/scenic-camera-status.json：掃描官方頁得到的最新影片網址與狀態，載入後覆蓋內建資料。
  const CAMS = SCENIC_CAMERAS.map(c => ({ ...c }));
  const FAULT_KEY = "tw_ss_scene_faults", FAULT_TTL = 30 * 60000, YT = "https://www.youtube.com";
  const keyOf = cam => cam.county + "/" + cam.name;
  let faults = {};
  try { faults = JSON.parse(localStorage.getItem(FAULT_KEY) || "{}") || {}; } catch { faults = {}; }
  function faultAt(cam) {
    const at = faults[keyOf(cam)], age = Date.now() - at;
    return Number.isFinite(at) && age >= 0 && age < FAULT_TTL ? at : 0;
  }
  function setFault(cam, broken) {
    if (broken) faults[keyOf(cam)] = Date.now(); else { delete faults[keyOf(cam)]; delete cam.pause; delete cam.fault; }
    for (const k of Object.keys(faults)) if (!(Date.now() - faults[k] < FAULT_TTL)) delete faults[k];
    try { localStorage.setItem(FAULT_KEY, JSON.stringify(faults)); } catch {}
    refreshReasons();
  }
  function reason(cam) {
    const at = faultAt(cam);
    if (at) return "故障（" + new Date(at + 28800000).toISOString().slice(11, 16) + " 測得），可再試";
    return cam.unavailable ? "暫無已確認的公開鏡頭" : cam.fault || cam.pause || (kind(cam) === "page" ? "官方頁未嵌入影片，請開官方頁" : "");
  }
  function refreshReasons() {
    document.querySelectorAll(".scene-pause[data-cam]").forEach(el => {
      const cam = CAMS.find(c => keyOf(c) === el.dataset.cam), text = cam ? reason(cam) : "";
      el.textContent = text; el.hidden = !text;
    });
  }
  function applyStatus(data) {
    const items = data && data.version === 1 && data.items;
    const age = Date.now() - Date.parse(data?.updated);
    if (!items || typeof items !== "object" || Array.isArray(items) ||
        !Number.isFinite(age) || age < 0 || age > 7 * 86400000) return;
    for (const cam of CAMS) {
      const it = items[keyOf(cam)];
      if (!it || typeof it !== "object" || Array.isArray(it) || cam.image || !["ok","gone","blocked","novideo"].includes(it.state)) continue;
      if (it.state === "ok" && /^[\w-]{11}$/.test(it.video || "")) {
        if (!cam.video) delete cam.pause; // 維護結束，官方頁已重新放上影片
        cam.video = it.video; delete cam.fault;
      } else if (cam.video) {
        cam.fault = { gone: "影片已失效，等待官方更新", blocked: "來源不開放在此播放", novideo: "官方頁目前沒有影片" }[it.state] || "";
      }
    }
    if (!active) { shownSpot = ""; sync(); if (byId("sceneDialog").open) renderList(); }
  }
  async function loadStatus() {
    try {
      const r = await fetch("./data/scenic-camera-status.json", { cache: "no-cache", signal: AbortSignal.timeout(8000) });
      if (r.ok) applyStatus(await r.json());
    } catch {} // 讀不到就用內建資料
  }

  function camerasForSpot(lat, lon) {
    return CAMS.filter(c => c.spot && Math.abs(c.spot[0] - lat) < 0.002 && Math.abs(c.spot[1] - lon) < 0.002);
  }

  function label(button, cam, open) {
    button.textContent = open ? "關閉" : "看現場";
    button.setAttribute("aria-expanded", String(open));
    button.setAttribute("aria-label", (open ? "關閉影像：" : "看現場：") + cam.name);
  }
  function stop() {
    if (!active) return;
    const { cam, stage, button, timer } = active;
    active = null;
    clearTimeout(timer);
    stage.querySelectorAll("iframe,img").forEach(el => el.removeAttribute("src"));
    stage.replaceChildren();
    stage.hidden = true;
    if (button) { label(button, cam, false); }
  }
  function play(cam, stage, button) {
    const again = active && active.cam === cam && active.stage === stage;
    stop();
    if (again) return;
    stage.hidden = false;
    const session = active = { cam, stage, button, timer: 0 };
    label(button, cam, true);
    const frame = make("div", "scene-frame"), note = make("p", "scene-note");
    note.setAttribute("role", "status");
    stage.append(frame, note);
    const fallback = actions(cam, stage).querySelector(".scene-link");
    if (fallback && stage.closest("#sceneDialog")) { fallback.textContent = "開啟來源"; stage.append(fallback); }
    if (!navigator.onLine) {
      frame.remove(); note.textContent = "目前離線，連線後再試。";
      return;
    }
    attempt(session, frame, note, 0);
  }
  function attempt(session, frame, note, tries) {
    const cam = session.cam, live = () => active === session;
    clearTimeout(session.timer);
    session.onMessage = null;
    function broken(text, retry = true) {
      if (!live() || session.failed) return;
      session.failed = true; clearTimeout(session.timer); setFault(cam, true);
      frame.replaceChildren(); frame.hidden = true;
      const wait = Math.min(30 * 2 ** tries, 240);
      note.textContent = text + (retry && tries < 5 ? wait + " 秒後自動重試，或改開官方頁。" : "請稍後再試，或改開官方頁。");
      if (retry && tries < 5) session.timer = setTimeout(() => { if (live()) attempt(session, frame, note, tries + 1); }, wait * 1000);
    }
    session.failed = false; frame.hidden = false;
    if (kind(cam) === "video") {
      const f = make("iframe");
      f.title = cam.name + "即時影像";
      f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
      f.allowFullscreen = true;
      // YouTube 需要來源網域才允許嵌入。
      f.referrerPolicy = "strict-origin-when-cross-origin";
      f.src = YT + "/embed/" + cam.video + "?autoplay=1&mute=1&playsinline=1&rel=0&enablejsapi=1&origin=" + encodeURIComponent(location.origin);
      const send = msg => f.contentWindow?.postMessage(JSON.stringify({ ...msg, id: "scene", channel: "widget" }), YT);
      f.addEventListener("load", () => {
        send({ event: "listening" });
        for (const name of ["onStateChange", "onError"]) send({ event: "command", func: "addEventListener", args: [name] });
      });
      session.onMessage = e => {
        if (e.origin !== YT || e.source !== f.contentWindow) return;
        let d; try { d = JSON.parse(e.data); } catch { return; }
        if (!d || typeof d !== "object") return;
        const state = d.event === "onStateChange" ? d.info : d.info?.playerState;
        if (d.event === "onError") {
          if (d.info === 153) { clearTimeout(session.timer); note.textContent = "瀏覽器沒有提供來源網域，YouTube 拒絕播放。請改開官方頁。"; }
          else if ([2, 100, 101, 150].includes(d.info)) {
            const messages = {2:"影片參數無效。",100:"影片不存在或為私人影片。",101:"來源不允許嵌入。",150:"來源不允許嵌入。"};
            broken(messages[d.info], false);
          } else if (d.info === 5) broken("影像故障。");
          else broken("播放器回報未知錯誤。", false);
        } else if (state === 1) {
          clearTimeout(session.timer); setFault(cam, false);
          note.textContent = "直播播放中，可能比現場慢幾十秒。";
        }
      };
      frame.replaceChildren(f);
      note.textContent = cam.pause || cam.fault ? (cam.fault || cam.pause) + "，可能沒有畫面。" : "直播載入中…";
      // 沒有錯誤也沒開始播放：可能是手機省電模式擋住自動播放，不能當成故障。
      session.timer = setTimeout(() => { if (live()) note.textContent = "還沒開始播放，請按播放鍵。仍沒有畫面多半是來源斷線，可改開官方頁。"; }, 15000);
    } else {
      const img = make("img");
      img.alt = cam.name + "現場快照"; img.referrerPolicy = "no-referrer";
      img.addEventListener("load", () => {
        if (!live() || session.failed) return;
        clearTimeout(session.timer); setFault(cam, false);
        note.textContent = (new URL(cam.image).hostname === "cctv.klcg.gov.tw" || /^trafficvideo\d*\.tainan\.gov\.tw$/.test(new URL(cam.image).hostname)) ? "道路即時影像，可能有延遲。" : "道路鏡頭快照，非連續影像；實際拍攝時間未確認。";
      });
      img.addEventListener("error", () => broken("快照無法載入。"));
      session.timer = setTimeout(() => broken("快照無法載入。"), 10000);
      note.textContent = "快照載入中…";
      const u = new URL(cam.image);
      if (u.hostname !== "cctv.klcg.gov.tw" && !/^trafficvideo\d*\.tainan\.gov\.tw$/.test(u.hostname)) u.searchParams.set("t", Date.now());
      img.src = u.href;
      frame.replaceChildren(img);
    }
  }

  function actions(cam, stage) {
    const box = make("div", "scene-actions");
    if (kind(cam) !== "page") {
      const b = make("button", "scene-play");
      b.type = "button"; label(b, cam, false);
      b.addEventListener("click", () => {
        play(cam, stage, b);
        if (active) stage.scrollIntoView({ block: "nearest" });
      });
      box.append(b);
    }
    const href = cam.unavailable ? "" : sourceUrl(cam);
    if (href) {
      const a = make("a", "scene-link", ["private","youtube"].includes(cam.sourceType) ? "來源頁" : kind(cam) === "page" ? "開啟官方來源" : "官方頁");
      a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer";
      a.setAttribute("aria-label", (["private","youtube"].includes(cam.sourceType) ? "開啟來源頁：" : "開啟官方頁：") + cam.name);
      box.append(a);
    }
    return box;
  }
  // 與「收起地圖」同一列，不增加高度，選完機位就看得到。名稱、來源與官方頁在展開後顯示。
  function cardView(cam) {
    const stage = make("div", "scene-stage"); stage.hidden = true;
    const button = actions(cam, stage).querySelector(".scene-play");
    if (!button) {
      const link = make("a", "scene-link", cam.pause ? "鏡頭暫停 ↗" : "看現場 ↗");
      link.href = sourceUrl(cam); link.target = "_blank"; link.rel = "noopener noreferrer";
      link.setAttribute("aria-label", "開啟官方頁：" + cam.name + (cam.pause ? "（" + cam.pause + "）" : ""));
      return { button: link, parts: [] };
    }
    const more = make("div", "scene-more"), text = make("div", "scene-text");
    more.hidden = true;
    text.append(make("b", "", cam.name), make("span", "", cam.agency + "・方向可能和機位不同"));
    more.append(text, actions(cam, stage).querySelector(".scene-link"));
    new MutationObserver(() => { more.hidden = stage.hidden; }).observe(stage, { attributes: true, attributeFilter: ["hidden"] });
    return { button, parts: [stage, more] };
  }
  function row(cam) {
    const wrap = make("div", "scene-item"), line = make("div", "scene-row"), text = make("div", "scene-text");
    const stage = make("div", "scene-stage"); stage.hidden = true;
    text.append(make("b", "", cam.name), make("span", "", cam.county + "・" + cam.agency + (cam.distanceLabel ? "・" + cam.distanceLabel : "")));
    // 不能直接看、暫停或故障的，一律說明原因；恢復後自動消失。
    const why = make("span", "scene-pause", reason(cam));
    why.dataset.cam = keyOf(cam); why.hidden = !why.textContent;
    text.append(why);
    const controls = actions(cam, stage);
    // Keep the source accessible in the player for playable cameras.
    if (controls.querySelector(".scene-play")) controls.querySelector(".scene-link")?.remove();
    line.append(text, controls);
    wrap.append(line, stage);
    return wrap;
  }

  // 「收起地圖」旁的按鈕：換機位才重畫，分鐘更新不會中斷正在看的畫面。
  function sync() {
    const card = byId("sceneCard");
    if (!card || !planner.spot) return;
    // 換頁或換機位都停止目前播放器，不論它在卡片或全台清單。
    if (document.body.dataset.view !== shownView) { shownView = document.body.dataset.view; stop(); }
    const key = planner.spot.lat + "/" + planner.spot.lon;
    if (key === shownSpot) return;
    stop();
    shownSpot = key;
    const cams = camerasForSpot(planner.spot.lat, planner.spot.lon);
    const views = cams.slice(0, 1).map(cardView), all = make("button", "scene-all", "全台鏡頭");
    all.type = "button"; all.addEventListener("click", () => { nearby = false; byId("sceneIncludeRoads").checked = false; openAll(); });
    const near = make("button", "scene-all scene-near", "附近影像"); near.type = "button"; near.addEventListener("click", openNearby);
    byId("sceneButtons").replaceChildren(...views.map(v => v.button), all, near);
    byId("sceneStages").replaceChildren(...views.flatMap(v => v.parts));
  }

  function distance(a, b) {
    const rad = Math.PI / 180, dlat = (b[0]-a[0])*rad, dlon = (b[1]-a[1])*rad;
    const h = Math.sin(dlat/2)**2 + Math.cos(a[0]*rad)*Math.cos(b[0]*rad)*Math.sin(dlon/2)**2;
    return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1,h)));
  }
  function nearList() {
    if (!origin) return [];
    const includeRoads = byId("sceneIncludeRoads").checked;
    const known = CAMS.filter(c => (c.spot || c.area) && (includeRoads || !c.image || c.nearbyDefault === true)).map(c => ({cam:c, pos:c.spot || c.area, approximate:!c.spot}));
    for (const cam of includeRoads ? roadData || [] : []) {
      if (cam.area) known.push({cam, pos:cam.area, approximate:false});
    }
    return known.filter((x,i) => !x.cam.page || known.findIndex(y => y.cam.page === x.cam.page) === i).map(x => ({...x, km:distance(origin,x.pos)})).filter(x => x.km <= 15).sort((a,b) => a.km-b.km).slice(0,100);
  }
  function countyRegion(county) {
    if (["臺北市","新北市","基隆市","桃園市","新竹市","新竹縣","宜蘭縣"].includes(county)) return "north";
    if (["臺中市","苗栗縣","彰化縣","南投縣","雲林縣"].includes(county)) return "central";
    if (["嘉義市","嘉義縣","臺南市","高雄市","屏東縣"].includes(county)) return "south";
    if (["花蓮縣","臺東縣"].includes(county)) return "east";
    return "island";
  }
  function parseDistrictCatalog(data) {
    if (data?.version !== 1 || !Array.isArray(data.items) || data.items.length > 500) throw Error("Invalid catalog");
    return data.items.flatMap(d => {
      if (!d || typeof d.county !== "string" || typeof d.district !== "string") return [];
      const base = {county:d.county + d.district, region:countyRegion(d.county)};
      if (!d.camera) return [{...base,name:d.district + "（暫無）",agency:"",unavailable:true}];
      const c = d.camera;
      if (!Number.isFinite(c.lat) || !Number.isFinite(c.lon) || c.lat < 20 || c.lat > 28 || c.lon < 115 || c.lon > 125) return [];
      let u; try { u = new URL(c.url); } catch { return []; }
      if (u.protocol !== "https:" || u.port || u.username || u.password) return [];
      const snapshot = c.source === "thb" && /^cctv-ss\d+\.thb\.gov\.tw$/.test(u.hostname) && u.pathname.endsWith("/snapshot");
      const freeway = c.source === "freeway" && ((u.hostname === "cctvs.freeway.gov.tw" && u.pathname === "/live-view/mjpg/video.cgi") ||
        (["cctvn.freeway.gov.tw","cctvc.freeway.gov.tw","cctvn5.freeway.gov.tw"].includes(u.hostname) && u.pathname === "/abs2mjpg/bmjpg"));
      const keelung = c.source === "keelung" && u.hostname === "cctv.klcg.gov.tw" && /^\/[a-fA-F0-9]+$/.test(u.pathname);
      const tainan = c.source === "tainan" && /^trafficvideo\d*\.tainan\.gov\.tw$/.test(u.hostname) && /^\/[a-fA-F0-9]+$/.test(u.pathname);
      const local = c.source === "local" && u.hostname === "motoretag.taichung.gov.tw" && u.pathname === "/ATIS_TCC/Device/Showcctv";
      if (!snapshot && !freeway && !local && !tainan && !keelung) return [];
      return [{...base,name:String(c.name || "道路鏡頭").slice(0,120) + "（道路）", agency:local ? "臺中市政府交通局" : tainan ? "臺南市政府交通局" : keelung ? "基隆市政府交通處" : freeway ? "交通部高速公路局" : "交通部公路局",
        page:u.href, ...(snapshot || tainan || keelung ? {image:u.href} : {}), area:[c.lat,c.lon]}];
    });
  }
  function renderList() {
    const list = byId("sceneList"), q = byId("sceneSearch").value.trim().replace(/台/g, "臺").toLowerCase();
    stop();
    const matches = c => !q || (c.name + c.county + c.agency + (c.aliases || "")).replace(/台/g, "臺").toLowerCase().includes(q);
    const found = nearby ? nearList().filter(x => matches(x.cam)).map(x => ({...x.cam, distanceLabel:(x.approximate ? "約 " : "")+x.km.toFixed(1)+" km"})) :
      [...CAMS, ...(byId("sceneIncludeRoads").checked ? roadData || [] : [])].filter(c => (region === "all" || c.region === region) && matches(c));
    const rank = c => c.unavailable || faultAt(c) || c.fault || c.pause ? 2 : kind(c) === "page" ? 1 : 0;
    if (!nearby) found.sort((a,b) => rank(a)-rank(b));
    const down = found.filter(c => rank(c) === 2).length;
    byId("sceneCount").textContent = found.length ? found.length + " 處，" + found.filter(c => rank(c) === 0).length + " 處可頁內看" + (down ? "，" + down + " 處暫無或暫停" : "") : nearby && roadLoad && !roadData ? "附近道路鏡頭載入中或暫時無法取得。" : nearby ? "附近沒有符合的景觀鏡頭，可勾選包含道路鏡頭。" : "找不到符合的鏡頭，換個地名試試。";
    const limit = byId("sceneIncludeRoads").checked ? 500 : found.length;
    list.replaceChildren(...found.slice(0, limit).map(row));
    if (found.length > limit) byId("sceneCount").textContent += "（先顯示 500 處，請搜尋縮小範圍）";
    list.scrollTop = 0;
  }
  function openNearby() {
    byId("sceneSearch").value = "";
    nearby = true; origin = planner.spot ? [planner.spot.lat, planner.spot.lon] : null;
    openAll();
    byId("sceneIncludeRoads").checked = false;
    renderList();
  }
  function loadNearbyRoads() {
    if (!byId("sceneIncludeRoads").checked || roadLoad) return;
    roadLoad = fetch("./data/district-cameras.json").then(r => {
      if (!r.ok) throw Error("Catalog unavailable");
      return r.json();
    }).then(d => { roadData = parseDistrictCatalog(d); }).catch(() => {
      roadLoad = null;
      byId("sceneLocationStatus").textContent = "道路目錄無法載入，請重新勾選重試。";
      byId("sceneLocationStatus").hidden = false;
    }).finally(() => { if (byId("sceneDialog").open) renderList(); });
  }
  function useNearbyGPS() {
    const status = byId("sceneLocationStatus");
    if (!navigator.geolocation) { status.textContent = "此裝置無法定位"; return; }
    status.textContent = "定位中…";
    navigator.geolocation.getCurrentPosition(p => {
      if (!nearby || !byId("sceneDialog").open) return;
      origin = [p.coords.latitude,p.coords.longitude]; status.textContent = "依 GPS 排序，範圍 15 km"; renderList();
    }, () => { status.textContent = "定位失敗，保留目前機位"; }, {timeout:10000, maximumAge:60000});
  }
  function openAll() {
    stop();
    const dialog = byId("sceneDialog"), chips = byId("sceneRegions");
    if (!chips.childElementCount) for (const [value, label] of REGIONS) {
      const b = make("button", "", label);
      b.type = "button"; b.dataset.region = value;
      b.addEventListener("click", () => { region = value; mark(); renderList(); });
      chips.append(b);
    }
    mark();
    byId("sceneNearbyControls").hidden = false;
    byId("sceneUseGPS").hidden = !nearby;
    byId("sceneLocationStatus").hidden = !nearby;
    chips.hidden = nearby;
    byId("sceneLocationStatus").textContent = "依目前機位排序，範圍 15 km";
    if (!dialog.open) dialog.showModal();
    renderList();
  }
  function mark() { byId("sceneRegions").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.region === region))); }

  byId("sceneIncludeRoads").addEventListener("change", () => { loadNearbyRoads(); renderList(); });
  byId("sceneUseGPS").addEventListener("click", useNearbyGPS);
  byId("sceneSearch").addEventListener("input", renderList);
  byId("sceneClose").addEventListener("click", () => byId("sceneDialog").close());
  byId("sceneDialog").addEventListener("close", event => {
    // A queued close can arrive after card playback starts or the list reopens.
    const dialog = event.currentTarget;
    if (!dialog.open && active && dialog.contains(active.stage)) stop();
  });
  // 換頁或切到背景時停止，避免持續耗流量。
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
  window.addEventListener("pagehide", stop);
  window.addEventListener("message", e => active?.onMessage?.(e));
  window.syncScenicCameras = sync;
  loadStatus();
})();
