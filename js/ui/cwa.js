// 鄰站實測、鄉鎮預報卡片及授權設定。
function resetCwaState() {
  stationEpoch++;
  townViewTask?.controller.abort();
  townViewTask = null;
  spotWeekErrors.clear();
  for (const job of cwaPending.values()) job.controller.abort();
  cwaPending.clear();
  cwaFailures.clear();
  weeks.clear();
  cwaStationsCache = null;
  cwaLastFetchTime = 0;
  stationWarning = "";
  stationRefreshTask = null;
  stationRefreshFailed = false;
  ++townViewRevision;
  resetTideForecast();
  resetMarineForecast();
  document.getElementById("cwaStationsList").textContent = "";
  document.getElementById("cwaStatusLabel").textContent = cwaAvailable() ? "正在連線" : "尚未設定 CWA 授權碼";
  renderSpotComparePanel();
}

function renderCwaPeriodSummary(spot, date, period) {
  if (!cwaAvailable()) return "CWA 鄉鎮預報｜尚未設定授權碼";
  const d = districts.get(compareSpotKey(spot)),
    entry = weeks.get(d?.id);
  const loc = entry?.list.find((l) => l.county === d.county && l.locationName === d.town);
  const title = "CWA 鄉鎮預報｜" + (d ? escapeHtmlStr(d.county + d.town) + " · " + d.id : "");
  const error = spotWeekErrors.get(compareSpotKey(spot));
  if (!loc) return title + " · " + escapeHtmlStr(error || "暫無資料");
  const prefix = title + " · 取得 " + twStamp(entry.received) + "（台灣時間）";
  if (Date.now() >= entry.expires)
    return prefix + " · 快取過期，請重新查詢 " + escapeHtmlStr(error || "");
  const slot = getCwaPeriod(loc, spot, date, period);
  if (!slot) return prefix + " · 所選時間暫無資料";
  const val = (...args) => cwaValue(loc, args[0], slot, ...args.slice(1));
  const format = (x) => twStamp(parseCwaTaiwanTime(x));
  const hours =
    (parseCwaTaiwanTime(slot.EndTime || slot.endTime) -
      parseCwaTaiwanTime(slot.StartTime || slot.startTime)) /
    3600000;
  // Do not use temperature/weather intervals to infer the probability interval.
  const popSlot = getCwaPeriod(loc, spot, date, period, CWA_POP12_KEYS, CWA_POP12_DURATIONS);
  const pop = popSlot ? cwaValue(loc, CWA_POP12_KEYS, popSlot, "ProbabilityOfPrecipitation", "%", 0, 100) : "暫無資料";
  const popHours = popSlot
    ? (parseCwaTaiwanTime(popSlot.EndTime || popSlot.endTime) -
        parseCwaTaiwanTime(popSlot.StartTime || popSlot.startTime)) / 3600000
    : null;
  const popPeriod = popSlot
    ? "（" + (popHours !== 12 ? "CWA 資料有效時段 " + popHours + " 小時：" : "") +
      format(popSlot.StartTime || popSlot.startTime) + " 至 " + format(popSlot.EndTime || popSlot.endTime) + "）"
    : "";
  return (
    prefix +
    (error ? " · 更新未成功（保留有效快取）：" + escapeHtmlStr(error) : "") +
    "<br>" +
    hours +
    " 小時 · " +
    format(slot.StartTime || slot.startTime) +
    " 至 " +
    format(slot.EndTime || slot.endTime) +
    "<br>" +
    val(["天氣現象"], "Weather") +
    " · 平均溫度 " +
    val(["平均溫度", "溫度"], "Temperature", "°C") +
    " · 平均濕度 " +
    val(["平均相對濕度", "相對濕度"], "RelativeHumidity", "%", 0, 100) +
    "<br>12 小時降雨機率 " + pop + popPeriod +
    " · 風向 " +
    val(["風向"], "WindDirection") +
    " · 風速 " +
    val(["風速", "最大風速"], "WindSpeed", " m/s", 0, 150) +
    "<br>鄉鎮代表預報，山區與行政界線附近可能有落差。"
  );
}
const spotWeekErrors = new Map();

// Display both providers independently. The current town product is a
// 12-hour area forecast, not the same event as a model's hourly probability.
function renderTownForecastSources(date,clock,cwaHtml){
  const hour=date+"T"+clock.slice(0,2)+":00",w=currentWxData;
  const samePoint=w?._requestLat===planner.spot.lat&&w?._requestLon===planner.spot.lon;
  const i=freshForecast(w)&&samePoint&&["Open-Meteo","Open-Meteo GFS"].includes(w._source)?(w.time||[]).indexOf(hour):-1;
  const value=(key,unit)=>{
    const v=forecastValue(key,w?.[key]?.[i]);
    return v===null?"暫無資料":v+unit;
  };
  let model="所選整點暫無資料";
  if(i>=0){
    const previousHour = new Date(Date.parse(hour + "+08:00") + 7 * 3600000).toISOString().slice(0,16).replace("T"," ");
    model="整點 "+escapeHtmlStr(hour.replace("T"," "))+" · 台灣時間<br>"+
      "氣溫 "+value("temperature_2m","°C")+" · 濕度 "+value("relative_humidity_2m","%")+"<br>"+
      "前 1 小時降水量 "+value("precipitation"," mm")+" · 逐時降雨機率 "+value("precipitation_probability","%")+"<br>"+
      "機率涵蓋時段 "+previousHour+" 至 "+escapeHtmlStr(hour.replace("T"," "))+"<br>"+
      "低／中／高雲 "+value("cloud_cover_low","%")+"／"+value("cloud_cover_mid","%")+"／"+value("cloud_cover_high","%")+"<br>"+
      "風速 "+value("wind_speed_10m"," km/h")+" · 風向 "+windDirectionText(forecastValue("wind_direction_10m",w.wind_direction_10m?.[i]),forecastValue("wind_speed_10m",w.wind_speed_10m?.[i]))+"<br>取得 "+twStamp(w._received);
  }else if(freshForecast(w)&&samePoint&&w._source==="MET Norway"){
    model="Open-Meteo 暫無資料（上方顯示 MET Norway 備援）";
  }
  const panel=(title,body)=>'<div style="border:1px solid #334155;border-radius:8px;padding:8px;min-width:0;overflow-wrap:anywhere"><b>'+title+'</b><div>'+body+'</div></div>';
  return '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:8px">'+
    panel("中央氣象署 CWA",cwaHtml)+panel(w?._source==="Open-Meteo GFS"?"Open-Meteo · NOAA GFS 備援":"Open-Meteo · ECMWF IFS",model)+
    (typeof jmaPanelHtml==="function"?panel("日本氣象廳 JMA MSM",'<div id="jmaForecastPanel">'+jmaPanelHtml(date,clock)+'</div>'):"")+
    '</div><div style="margin-top:6px">各來源原始預報獨立顯示；鄉鎮代表點與模式網格、預報時段不同，不直接相減或平均；取得時間不是發布時間。</div>';
}
let townViewTask, townViewRevision=0;
// Timer/visibility/network changes only repaint already acquired data.
function renderCwaTownCache(date=planner.date,clock=planner.clock){
  if(typeof renderObservationCwa==="function")renderObservationCwa();
  const node=document.getElementById("townWeekNow");
  if(!node)return;
  const [h,m]=clock.split(":").map(Number);
  node.style.display="block";node.style.marginBlock="10px";
  node.innerHTML=renderTownForecastSources(date,clock,(isBrowserOnline?"":"離線 · ")+renderCwaPeriodSummary(planner.spot,date,h*60+m));
}
function updateTownNow(date, clock, force = false) {
  const revision=++townViewRevision;
  const node = document.getElementById("townWeekNow");
  if (!node) return;
  if (!cwaAvailable()) {
    renderCwaTownCache(date,clock);
    return;
  }
  const spot = { lat: planner.spot.lat, lon: planner.spot.lon },
    key = compareSpotKey(spot);
  if (townViewTask?.key !== key) {
    townViewTask?.controller.abort();
    townViewTask = { key, controller: new AbortController() };
  }
  const { signal } = townViewTask.controller;
  const [h, m] = clock.split(":").map(Number);
  if(!isBrowserOnline){renderCwaTownCache(date,clock);return;}
  node.style.display = "block";
  node.style.marginBlock = "10px";
  const prior=weeks.get(districts.get(key)?.id);
  node.innerHTML = renderTownForecastSources(date,clock,prior&&Date.now()<prior.expires
    ?"更新中 · "+renderCwaPeriodSummary(spot,date,h*60+m):"CWA 鄉鎮預報載入中…");
  return loadCwaWeekForecast(spot, signal, force)
    .then(entry => {
      if(!signal.aborted&&typeof renderObservationCwa==="function")renderObservationCwa();
      if (!signal.aborted && entry && (force || entry !== prior)) spotWeekErrors.delete(key);
      if (!signal.aborted && node.isConnected && revision===townViewRevision) {
        node.innerHTML = renderTownForecastSources(date,clock,renderCwaPeriodSummary(spot, date, h * 60 + m));
        if(typeof readerCompareVisible!=="function"||readerCompareVisible())renderSpotComparePanel();
      }
    })
    .catch((err) => {
      if (!signal.aborted && revision===townViewRevision) {
        spotWeekErrors.set(key, err.message);
        if(typeof renderObservationCwa==="function")renderObservationCwa();
        if(node.isConnected) node.innerHTML = renderTownForecastSources(date,clock,renderCwaPeriodSummary(spot,date,h*60+m));
      }
    });
}

function saveCwaKey() {
  if(privateMode)return;
  const val = normalizeCwaKey(document.getElementById("cwaKeyInput").value);
  if (!val) {
    showToast("⚠️ 請輸入有效的 CWA 授權碼");
    return;
  }
  document.getElementById("cwaKeyInput").value = val;
  let persisted = false;
  try {
    localStorage.setItem(STORAGE_KEY_CWA_API, val);
    persisted = localStorage.getItem(STORAGE_KEY_CWA_API) === val;
  } catch (e) {}
  cwaApiKey = val;
  resetCwaState();
  if (!persisted) {
    showToast("⚠️ 瀏覽器未能儲存 CWA 授權碼；本次開啟可用，重新載入後需再輸入");
    refreshCwaObservations(true);
    updateTownNow(planner.date, planner.clock);
    return;
  }
  closeModal("settingsModal");
  showToast("🔑 已儲存 CWA 授權碼，正在同步全台測站...");
  refreshCwaObservations(true);
  updateTownNow(planner.date, planner.clock);
}

function clearCwaKey() {
  if(privateMode)return;
  cwaApiKey = "";
  resetCwaState();
  try {
    localStorage.removeItem(STORAGE_KEY_CWA_API);
  } catch (e) {}
  document.getElementById("cwaKeyInput").value = "";
  renderCwaNearestStations();
  updateCwaObservationSummary();
  renderCwaTownCache();
  showToast("🗑️ 已清除本機 CWA 授權碼");
}

function refreshCwaObservations(force = false) {
  const statusEl = document.getElementById("cwaStatusLabel");
  if (!cwaAvailable()) {
    statusEl.innerHTML = `尚未設定 CWA 授權碼（<a href="javascript:void(0)" onclick="openSettingsModal()" style="color:#38bdf8;text-decoration:underline;">點此設定授權碼</a>）`;
    document.getElementById("cwaStationsList").innerHTML = "";
    updateCwaObservationSummary();
    return;
  }
  if(!isBrowserOnline){renderCwaNearestStations();return;}
  if(stationRefreshTask)return stationRefreshTask.promise;
  if(!force&&cwaStationCacheFresh()&&!stationRefreshFailed){renderCwaNearestStations();return;}
  const epoch=stationEpoch,task={};
  stationRefreshTask=task;
  statusEl.textContent="正在更新 CWA 鄰站實測";
  const button=document.getElementById("cwaRefresh");
  if(button)button.disabled=true;
  updateCwaObservationSummary();
  task.promise=(async()=>{
    try{
      const {stations,sources}=inspectCwaStationReports(await loadStationReports());
      if(epoch!==stationEpoch||stationRefreshTask!==task)return;
      stationWarning=sources.filter(s=>s.warning).map(s=>s.dataset+" "+s.warning).join("、");
      stationRefreshFailed=!stations.length;
      // A failed update does not erase earlier measurements or change their acquisition time.
      if(stations.length){
        cwaStationsCache=stations;
        cwaLastFetchTime=Date.now();
      }
    }catch{
      if(epoch!==stationEpoch||stationRefreshTask!==task)return;
      stationRefreshFailed=true;
      stationWarning="測站更新失敗";
    }finally{
      if(epoch===stationEpoch&&stationRefreshTask===task){
        stationRefreshTask=null;
        renderCwaNearestStations();
      }
    }
  })();
  return task.promise;
}
function cwaStationStateText(){
  const parts=[];
  if(!isBrowserOnline)parts.push("離線");
  if(stationRefreshTask)parts.push("更新中");
  if(stationRefreshFailed)parts.push(Array.isArray(cwaStationsCache)?"更新失敗，保留上次成功資料":"更新失敗，無觀測快取");
  else if(stationWarning)parts.push("部分測站資料暫缺");
  if(Array.isArray(cwaStationsCache)&&!cwaStationCacheFresh())parts.push("快取過期");
  return parts.join(" · ");
}

function updateCwaObservationSummary() {
  renderCloudSeaBadge();
  const el = document.getElementById("cwaObservationSummary");
  if (!el) return;
  if (!cwaAvailable()) {
    el.textContent = "📡 CWA 鄰站實測：尚未設定免費授權碼（右上「設定」可輸入）";
    return;
  }
  if (!Array.isArray(cwaStationsCache)) {
    if(!isBrowserOnline){el.textContent="📡 CWA 鄰站實測：離線，無可用觀測快取";return;}
    const cwaStatus = document.getElementById("cwaStatusLabel")?.textContent || "";
    if (cwaStatus.includes("CWA 連線失敗") || cwaStatus.includes("暫無有效測站")) {
      el.textContent = `📡 鄰站實測暫不可用：${cwaStatus}`;
      return;
    }
    el.textContent = "📡 CWA 鄰站實測：載入中或尚無資料";
    return;
  }
  const candidates = [];
  for (const station of cwaStationsCache) {
    const coords = station.GeoInfo?.Coordinates;
    if (!Array.isArray(coords)) continue;
    const wgs = coords.find((c) => c.CoordinateName === "WGS84") || coords[coords.length - 1];
    const lat = Number.parseFloat(wgs?.StationLatitude);
    const lon = Number.parseFloat(wgs?.StationLongitude);
    if (!isValidNum(lat, -90, 90) || !isValidNum(lon, -180, 180)) continue;
    const elevValue = Number.parseFloat(station.GeoInfo?.StationAltitude);
    const elev = isValidNum(elevValue, -100, 5000) ? elevValue : null;
    const distanceKm = computeGeodesicMetrics(
      planner.spot.lat,
      planner.spot.lon,
      planner.spot.elev,
      lat,
      lon,
      elev,
    ).distKm;
    candidates.push({ station, distanceKm, elev });
  }
  candidates.sort((a, b) => a.distanceKm - b.distanceKm);
  const nearest = candidates[0];
  if (!nearest) {
    el.textContent = "📡 CWA 鄰站實測：目前沒有可用的鄰近站資料";
    return;
  }
  const station = nearest.station;
  const wx = station.WeatherElement || {};
  const asNumber = (value, min, max) => {
    const n = typeof value === "number" ? value : Number.parseFloat(value);
    return isValidNum(n, min, max) ? n : null;
  };
  const temp = asNumber(wx.AirTemperature, -50, 60);
  const humidity = asNumber(wx.RelativeHumidity, 0, 100);
  const wind = asNumber(wx.WindSpeed, 0, 200);
  const rawRain = wx.Now?.Precipitation ?? wx.Precipitation;
  const rainNumber = asNumber(rawRain, 0, 2000);
  const rainText =
    String(rawRain ?? "")
      .trim()
      .toUpperCase() === "T"
      ? "微量"
      : Number.parseFloat(rawRain) === -98
        ? "連續 6 小時無降水"
        : rainNumber === null
          ? "—（缺值）"
          : `${rainNumber.toFixed(1)} mm`;
  const time = station.ObsTime?.DateTime || station.ObsTime?.dateTime || "";
  const ageText=cwaObservationAgeText(station);
  const difference=Number.isFinite(nearest.elev)&&Number.isFinite(planner.spot.elev)?" · 與機位高差 "+Math.round(Math.abs(nearest.elev-planner.spot.elev))+" m":"";
  const timeText = time ? time.replace("T", " ").slice(0, 16) : "時間缺值";
  const name =
    typeof station.StationName === "string"
      ? station.StationName
      : station.StationName?.Name || "最近測站";
  const tempText = temp === null ? "—" : `${temp.toFixed(1)}°C`;
  const humidityText = humidity === null ? "—" : `${humidity.toFixed(0)}%`;
  const windText = wind === null ? "—" : `${(wind * 3.6).toFixed(1)} km/h`;
  el.textContent = `📡 CWA 鄰站實測｜海拔 ${nearest.elev ?? "暫無資料"} m · ${cwaStationStateText()?cwaStationStateText()+" · ":""}${name}（距 ${nearest.distanceKm.toFixed(1)} km）${difference}｜觀測 ${timeText}（${ageText}）｜取得 ${new Date(cwaLastFetchTime).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false })}｜${tempText}／濕度 ${humidityText}／風 ${windText}／觀測日累積雨量 ${rainText}`;
}

function renderCwaNearestStations() {
  const statusEl = document.getElementById("cwaStatusLabel");
  const listEl = document.getElementById("cwaStationsList");
  const button=document.getElementById("cwaRefresh");
  if(button)button.disabled=!isBrowserOnline||!!stationRefreshTask;
  if (!cwaAvailable()){updateCwaObservationSummary();return;}
  if(!cwaStationsCache){
    statusEl.textContent=!isBrowserOnline?"離線，無可用 CWA 觀測快取":
      stationRefreshTask?"正在更新 CWA 鄰站實測":
      stationWarning?"CWA 連線失敗或暫無有效測站 · "+stationWarning:"CWA 暫無有效測站";
    listEl.textContent="";
    updateCwaObservationSummary();
    return;
  }
  updateCwaObservationSummary();

  const scored = [];
  for (const st of cwaStationsCache) {
    const coords = st.GeoInfo?.Coordinates;
    if (!Array.isArray(coords) || coords.length === 0) continue;
    const wgs = coords.find((c) => c.CoordinateName === "WGS84") || coords[coords.length - 1];
    const sLat = parseFloat(wgs.StationLatitude);
    const sLon = parseFloat(wgs.StationLongitude);
    const sElevRaw = parseFloat(st.GeoInfo.StationAltitude);
    const sElev = isValidNum(sElevRaw, -100, 5000) ? sElevRaw : null;
    if (!isValidNum(sLat, -90, 90) || !isValidNum(sLon, -180, 180)) continue;
    const geo = computeGeodesicMetrics(
      planner.spot.lat,
      planner.spot.lon,
      planner.spot.elev,
      sLat,
      sLon,
      sElev,
    );
    scored.push({
      st,
      distKm: geo.distKm,
      elev: sElev ?? "暫無資料",
      score:
        geo.distKm +
        (planner.spot.elev === null || sElev === null ? 0 : Math.abs(sElev - planner.spot.elev) / 250.0),
    });
  }
  scored.sort((a, b) => a.score - b.score);
  const top2 = scored.slice(0, 2);

  const state=cwaStationStateText();
  statusEl.textContent=(state?state+" · ":"")+"CWA 觀測（"+(planner.spot.elev === null ? "依距離" : "距離＋海拔加權")+"） · 取得 "+twStamp(cwaLastFetchTime);
  if(stationWarning)statusEl.textContent+=" · "+stationWarning;
  listEl.innerHTML = top2
    .map((item) => {
      const st = item.st;
      const obsTime = st.ObsTime?.DateTime ? st.ObsTime.DateTime.slice(11, 16) : "--:--";
      const wx = st.WeatherElement || {};
      const tempVal = parseFloat(wx.AirTemperature);
      const rhVal = parseFloat(wx.RelativeHumidity);
      const windSpdVal = parseFloat(wx.WindSpeed);
      const temp = isValidNum(tempVal, -50, 60) ? `${tempVal}°C` : "--";
      const rh = isValidNum(rhVal, 0, 100) ? `${rhVal}%` : "--";
      const windSpd = isValidNum(windSpdVal, 0, 200) ? `${(windSpdVal * 3.6).toFixed(1)} km/h` : "--";
      return `
      <div class="cwa-station-row">
        <div style="display:flex;flex-wrap:wrap;gap:4px;justify-content:space-between;align-items:center;margin-bottom:2px;">
          <strong style="color:#60a5fa;">📍 ${escapeHtmlStr(st.StationName)}站 (${item.elev}m)</strong>
          <span style="color:#94a3b8;font-size:12px;">距 ${item.distKm.toFixed(1)}km ｜ ${obsTime}（${cwaObservationAgeText(st)}）</span>
        </div>
        <div>氣溫 <strong>${temp}</strong> ｜ 濕度 <strong>${rh}</strong> ｜ 風速 ${windSpd}</div>
      </div>
    `;
    })
    .join("");
}

function renderCloudSeaBadge(){
  const el=document.getElementById("cloudSeaBadge");
  if(!el)return;
  // Incomplete, failed, offline or stale station refreshes remain diagnostic only.
  const usable=isBrowserOnline&&cwaStationCacheFresh()&&!stationWarning&&!stationRefreshFailed&&!stationRefreshTask;
  const result=evaluateCloudSeaStatus({spot:planner.spot,stations:usable?cwaStationsCache:null,forecast:currentWxData,date:planner.date,minutes:planner.minutes});
  el.hidden=!result;
  if(!result){el.textContent="";return}
  const {high,low,model,profile}=result;
  el.dataset.level=result.level;
  const row=(label,st,expected)=>label+"｜"+(st?
    st.name+" "+Math.round(st.altitude)+" m（距機位 "+st.distance.toFixed(1)+" km） · 濕度 "+(st.rh===null?"—":Math.round(st.rh)+"%")+" · 氣溫 "+(st.temp===null?"—":st.temp+"°C")+
    " · "+(st.obsMs!=null?new Date(st.obsMs).toLocaleString("zh-TW",{timeZone:"Asia/Taipei",hour12:false}):"時間缺值")+
    " · "+(Number.isFinite(st.age)?Math.floor(st.age)+" 分鐘前":"觀測時間待確認")+(st.age>60?" · 不採用":"")+
    (st.weather?" · "+st.weather:"")+(st.visibility&&st.visibility!=="-99"?" · 能見度原值 "+st.visibility:"")+
    (st.wind!==null?" · "+windDirectionText(st.direction,st.wind*3.6):"")
    :expected+" 暫無有效測站");
  const lines=[result.reason];
  if(cwaStationStateText())lines.push("CWA："+cwaStationStateText()+"；測站快取不作即時雲海判斷。");
  if(profile){
    lines.push(row("高處",high,profile.high.map(s=>s[1]).join("／")),row("較低處",low,profile.low.map(s=>s[1]).join("／")));
    if(result.relief!==null)lines.push("站間高差 "+Math.round(result.relief)+" m");
    const ages=[high?.age,low?.age].filter(a=>Number.isFinite(a)&&a>30);
    if(ages.length)lines.push("測站觀測已延遲 "+Math.floor(Math.max(...ages))+" 分鐘，山區起霧可能未反映。");
    if(!model&&result.nearNow&&high?.age<=60&&high.spread!==null)lines.push("高處站溫濕度推估露點差 "+high.spread.toFixed(1)+"°C · LCL 約 "+Math.round(125*high.spread)+" m（相對測站，非實測雲底或雲頂）");
  }
  if(model){
    const pct=v=>v===null?"—":v+"%";
    lines.push("所選整點模式 · 低／中／高雲 "+[model.low,model.mid,model.high].map(pct).join("／")+
      " · 能見度 "+visibilityKmText(model.visibility));
    if(model.lcl!==null)lines.push("模式露點差 "+model.spread.toFixed(1)+"°C · LCL 約 "+Math.round(model.lcl)+" m（相對機位，非實測雲底或雲頂）");
    else lines.push("模式露點缺值，無法估算 LCL");
  }else lines.push("所選整點 Open-Meteo 資料不足或已過期，暫無 LCL 推估");
  if(profile)lines.push(profile.note);
  lines.push(result.caution);
  const title=document.createElement("b"),body=document.createElement("div");
  title.textContent="雲海／白牆 · "+result.status;
  body.className="readMeta cloud-sea-details";
  body.textContent="資料信心："+result.confidence+"\n"+lines.join("\n");
  el.replaceChildren(title,body);
}
