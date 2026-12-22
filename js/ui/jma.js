// Explicit, independent JMA MSM comparison; never affects IFS or scoring.
const JMA_FIELDS=["temperature_2m","relative_humidity_2m","precipitation","cloud_cover","cloud_cover_low","cloud_cover_mid","cloud_cover_high","wind_speed_10m","wind_direction_10m"];
const jmaCompareCache=new Map(),jmaCompareErrors=new Map();
let jmaCompareFlight=null,jmaCooldownUntil=0;
function cancelJmaComparison(){
  const task=jmaCompareFlight;
  jmaCompareFlight=null;
  task?.controller.abort();
}
// Respect the primary provider's existing cooldown, but never mutate it.
function jmaCooldownDeadline(){
  return Math.max(jmaCooldownUntil,openMeteoCooldownUntil);
}
async function safeJmaFetch(url,timeoutMs=8000,signal){
  if(!isBrowserOnline)throw Error("離線，未發送請求");
  if(Date.now()<jmaCooldownDeadline())throw Error("JMA 查詢冷卻中");
  if(signal?.aborted)throw Error("已取消");
  const controller=new AbortController();
  const abort=()=>controller.abort();
  signal?.addEventListener("abort",abort,{once:true});
  const timer=setTimeout(abort,timeoutMs);
  try{
    const res=await fetch(url,{signal:controller.signal});
    if(res.status===429){
      jmaCooldownUntil=retryDeadline(res);
      throw Error("HTTP 429 請求過頻");
    }
    if(!res.ok)throw Error("HTTP "+res.status);
    return await res.json();
  }finally{
    clearTimeout(timer);
    signal?.removeEventListener("abort",abort);
  }
}
function jmaDomain(lat,lon){
  return Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=22.4&&lat<=47.6&&lon>=120&&lon<=150;
}
function normalizeJmaComparison(json,lat,lon,now=Date.now()){
  if(!jmaDomain(lat,lon)||!Number.isFinite(json?.latitude)||!Number.isFinite(json?.longitude)||
     Math.abs(json.latitude-lat)>.15||Math.abs(json.longitude-lon)>.15||json.utc_offset_seconds!==28800)
    throw Error("JMA 網格或時區不符");
  const w=forecastSeries(json.hourly,json.hourly_units,true);
  if(w.time.length>72||!jmaHasUsableDay(w,now))throw Error("JMA 暫無有效近期預報");
  return {...w,_source:"JMA MSM",_received:now,_requestLat:lat,_requestLon:lon};
}
// A timestamp with no usable forecast values does not cover the Taiwan day.
function jmaHasUsableDay(w,now){
  const today=new Date(now+28800000).toISOString().slice(0,10);
  return Array.isArray(w?.time)&&w.time.some((t,i)=>t.startsWith(today+"T")&&
    JMA_FIELDS.some(k=>Number.isFinite(w[k]?.[i])));
}
function freshJmaComparison(w,now=Date.now()){
  return freshForecast(w,now)&&jmaHasUsableDay(w,now);
}
function jmaPanelHtml(date,clock){
  const {lat,lon}=planner.spot,key=weatherPointKey(lat,lon);
  if(!jmaDomain(lat,lon))return "JMA MSM 區域模式範圍外，暫不提供（不改用其他模式）";
  const w=jmaCompareCache.get(key),fresh=freshJmaComparison(w),i=fresh?w.time.indexOf(date+"T"+clock.slice(0,2)+":00"):-1;
  const val=(k,u)=>Number.isFinite(w?.[k]?.[i])?w[k][i]+u:"—";
  const busy=jmaCompareFlight?.key===key,err=jmaCompareErrors.get(key);
  let body=i>=0? "整點 "+escapeHtmlStr(date+" "+clock.slice(0,2)+":00")+" · 台灣時間<br>"+
    "氣溫 "+val("temperature_2m","°C")+" · 濕度 "+val("relative_humidity_2m","%")+"<br>"+
    "小時降水量 "+val("precipitation"," mm")+" · 降雨機率 —<br>"+
    "低／中／高雲 "+val("cloud_cover_low","%")+"／"+val("cloud_cover_mid","%")+"／"+val("cloud_cover_high","%")+"<br>"+
    "風速 "+val("wind_speed_10m"," km/h")+" · 風向 "+windDirectionText(w.wind_direction_10m?.[i],w.wind_speed_10m?.[i])+"<br>取得 "+twStamp(w._received):
    fresh?"所選整點無 JMA 資料":w?"JMA 快取過期或今日無有效預報":"尚未查詢 JMA 預報";
  if(busy)body+="<br>載入中…";
  if(err)body+="<br>"+escapeHtmlStr(err.message);
  const cooling=Date.now()<jmaCooldownDeadline();
  if(cooling)body+="<br>JMA 查詢限流冷卻中";
  const disabled=!isBrowserOnline||busy||fresh||cooling||(err&&Date.now()<err.until);
  return body+'<br><button type="button" class="readerBtn" onclick="loadJmaComparison()" '+(disabled?'disabled':'')+'>查詢 JMA MSM</button>'+
    '<div>資料：日本氣象廳／<a href="https://open-meteo.com/en/docs/jma-api" target="_blank" rel="noopener noreferrer">Open-Meteo</a>，不參與出景評分。</div>';
}
function renderJmaComparisonPanel(){
  const el=document.getElementById("jmaForecastPanel");
  if(el)el.innerHTML=jmaPanelHtml(planner.date,planner.clock);
}
async function loadJmaComparison(){
  const {lat,lon}=planner.spot,key=weatherPointKey(lat,lon);
  if(!jmaDomain(lat,lon)||!isBrowserOnline||freshJmaComparison(jmaCompareCache.get(key))||jmaCompareFlight?.key===key||
     Date.now()<(jmaCompareErrors.get(key)?.until||0)||Date.now()<jmaCooldownDeadline())return;
  cancelJmaComparison();
  const task={key,controller:new AbortController()};
  jmaCompareFlight=task;jmaCompareErrors.delete(key);renderJmaComparisonPanel();
  try{
    const url="https://api.open-meteo.com/v1/jma?"+new URLSearchParams({latitude:lat.toFixed(4),longitude:lon.toFixed(4),
      hourly:JMA_FIELDS.join(","),models:"jma_msm",timezone:"Asia/Taipei",forecast_days:"3",temperature_unit:"celsius",wind_speed_unit:"kmh",precipitation_unit:"mm"});
    const json=await safeJmaFetch(url,8000,task.controller.signal);
    if(jmaCompareFlight!==task||task.controller.signal.aborted)return;
    const w=normalizeJmaComparison(json,lat,lon);
    jmaCompareCache.delete(key);jmaCompareCache.set(key,w);
    while(jmaCompareCache.size>8)jmaCompareCache.delete(jmaCompareCache.keys().next().value);
  }catch(e){
    if(jmaCompareFlight===task&&!task.controller.signal.aborted){
      jmaCompareErrors.set(key,{message:"JMA 暫無資料："+String(e?.message||"連線失敗"),until:Date.now()+60000});
      while(jmaCompareErrors.size>8)jmaCompareErrors.delete(jmaCompareErrors.keys().next().value);
    }
  }finally{
    if(jmaCompareFlight===task){jmaCompareFlight=null;renderJmaComparisonPanel();}
  }
}
