// Estimated moonless astronomical nights. No weather requests or score changes.
let astroNightKey="",astroNightRows=[];
function summaryUnavailable(root){
  root.querySelector(".astro-night-summary").textContent="星曆引擎未載入，暫不顯示窗口。";
}
function renderAstroNight(skyOverride){
  if(document.body.dataset.view==="weather")renderObservationPreview();
  const root=document.getElementById("astroNight");
  if(!root||document.body.dataset.view!=="astro")return;
  const {spot,date}=planner,month=date.slice(0,7),key=[spot.lat,spot.lon,month].join("/");
  if(key!==astroNightKey){
    const positions=astroNightEnginePositions(typeof Astronomy!=="undefined"?Astronomy:null,spot.lat,spot.lon);
    if(!positions){root.hidden=true;return}
    astroNightRows=astroNightMonth(month,positions);
    astroNightKey=key;
  }
  const selected=astroNightRows.find(r=>r.date===date);
  const summary=root.querySelector(".astro-night-summary"),list=root.querySelector(".astro-night-list");
  const now=Date.now(),upcoming=windows=>windows.filter(w=>Date.parse(w.end+":00+08:00")>now);
  const recommendations=[];
  for(const [label,field] of [["銀心","coreWindows"],["冬季銀河帶","winterWindows"]]){
    let windows=upcoming(selected?.[field]??[]);
    if(!windows.length){const row=astroNightRows.find(item=>item.date>date&&upcoming(item[field]).length);windows=upcoming(row?.[field]??[])}
    if(windows.length){const best=windows.reduce((a,b)=>!a||b.peakAltitude>a.peakAltitude?b:a,null);recommendations.push({label,window:best,windows})}
  }
  root.hidden=recommendations.length===0;
  summary.replaceChildren();
  if(recommendations.length){
    const heading=document.createElement("strong");heading.textContent=date+" · 銀河拍攝窗口";summary.append(heading);
    for(const {label,window} of recommendations){
      const btn=document.createElement("button");btn.type="button";btn.className="readerBtn";
      btn.textContent=label+" · "+window.start.slice(5,10)+" "+window.start.slice(11)+"–"+
        (window.end.slice(0,10)!==window.start.slice(0,10)?window.end.slice(5,10)+" ":"")+window.end.slice(11);
      btn.onclick=()=>{const t=window.peakTime||window.start;chooseDay(t.slice(0,10));chooseHour(t.slice(11));setAstroThemeMode("night")};
      summary.append(btn);
    }
  }
  const weather=root.querySelector(".astro-night-weather");weather.replaceChildren();
  for(const {label,windows} of recommendations){
    const forecast=typeof freshForecast==="function"?astroNightWeather(currentWxData,windows,spot.lat,spot.lon,Date.now(),freshForecast):null;
    if(!forecast)continue;
    const line=document.createElement("span");line.style.display="block";
    line.textContent=label+" · 低／中／高雲 "+forecast.low+"／"+forecast.mid+"／"+forecast.high+"% · 雨率最高 "+forecast.rain+"%";
    weather.append(line);
  }
  const details=root.querySelector("details.astro-night-month");
  if(!details?.open||list.dataset.key===key)return;
  list.dataset.key=key;list.replaceChildren();
  for(const row of astroNightRows){
    const windows=[...row.coreWindows.map(window=>["銀心",window]),...row.winterWindows.map(window=>["冬季銀河帶",window])];
    if(!windows.length)continue;
    const line=document.createElement("div");line.style.cssText="padding:8px 0;border-top:1px solid #334155";
    const title=document.createElement("b");title.textContent=row.date;line.append(title);
    for(const [label,window] of windows){
      const btn=document.createElement("button");btn.type="button";btn.className="btn-tool";
      btn.textContent=label+" "+window.start.slice(11)+"–"+window.end.slice(11);
      btn.onclick=()=>{const t=window.peakTime||window.start;chooseDay(t.slice(0,10));chooseHour(t.slice(11));setAstroThemeMode("night")};line.append(btn);
    }
    list.append(line);
  }
}

function bindAstroNight(){
  const root=document.getElementById("astroNight"),details=root?.querySelector("details.astro-night-month");
  document.querySelector("#winterSky select")?.addEventListener("change",e=>renderAstroNight(parseSkyQuality(e.target.value)));
  if(details)details.addEventListener("toggle",()=>{if(document.body.dataset.view==="astro")renderAstroNight()});
}
document.addEventListener("DOMContentLoaded",bindAstroNight);

// Compact home preview. All weather values come from the existing forecast.
let observationKey="",observationWx,observationNight,observationPositions,observationSite="";
function renderObservationPreview(){
  const anchor=document.getElementById("readingNow");
  if(!anchor||document.body.dataset.view!=="weather")return;
  const {spot,date}=planner;
  if(!spot||!date||![spot.lat,spot.lon].every(Number.isFinite))return;
  let root=document.getElementById("observationPreview");
  if(!root){
    root=document.createElement("section");root.id="observationPreview";
    root.className="readCard";root.setAttribute("aria-label","機位觀星摘要");
    anchor.before(root);
  }
  let b=null;try{b=parseSkyQuality(localStorage.getItem(skyQualityKey(spot.lat,spot.lon)))}catch{}
  const fresh=typeof freshForecast==="function"&&freshForecast(currentWxData);
  const site=[spot.lat,spot.lon].join("/"),key=[site,date,spot.elev,b,fresh].join("/");
  if(key===observationKey&&observationWx===currentWxData&&root.childElementCount){renderObservationCwa();return;}
  if(site!==observationSite||!observationPositions){
    observationPositions=astroNightEnginePositions(typeof Astronomy!=="undefined"?Astronomy:null,spot.lat,spot.lon);
    observationSite=site;observationNight=null;
  }
  if(key!==observationKey||!observationNight){
    observationNight=observationPositions?astroNightDay(date,observationPositions):null;
  }
  observationKey=key;observationWx=currentWxData;
  const detailsOpen=root.querySelector("details")?.open??false;
  root.replaceChildren();
  const title=document.createElement("h3");title.textContent="觀星";root.append(title);
  const meta=document.createElement("p");meta.className="readMeta";
  meta.textContent=spot.label+" · "+date+" · UTC+8 · "+(b?"自評 Bortle "+b:"光害未知");

  const details=document.createElement("details");details.open=detailsOpen;
  const summary=document.createElement("summary");summary.textContent="月亮、雲量與資料來源";
  details.append(summary,meta);root.append(details);
  const moon=getMoonPosition(spot.lat,spot.lon,new Date(date+"T21:00:00+08:00"));
  if(Number.isFinite(moon?.illum)){
    const f=Math.max(0,Math.min(1,moon.illum/100)),side=moon.isWaxing?1:0,r=Math.abs(1-2*f)*38;
    const row=document.createElement("div");row.style.cssText="display:flex;align-items:center;gap:12px";
    const art=document.createElement("span");art.setAttribute("aria-hidden","true");art.style.cssText="width:52px;flex:none";
    art.innerHTML='<svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="38" fill="#070f1c" stroke="#56728f"/><path fill="#ffedc1" d="M40 2 A38 38 0 0 '+side+' 40 78 A'+r+' 38 0 0 '+(f>.5?side:1-side)+' 40 2"/></svg>';
    const label=document.createElement("span");label.textContent="21:00 月面照明 "+moon.illum.toFixed(1)+"% · 仰角 "+(Number.isFinite(moon.alt)?moon.alt.toFixed(1)+"°":"未知");
    row.append(art,label);details.append(row);
  }
  const events=typeof ensureDailyAstroCache==="function"?ensureDailyAstroCache(date)?.moonRS:null;
  const lunarEvents=document.createElement("p");lunarEvents.className="readMeta";
  lunarEvents.textContent="所選日期 · 月升 "+(events?.rise?.time||"當日未找到")+" · 月落 "+(events?.set?.time||"當日未找到");
  details.append(lunarEvents);
  const night=document.createElement("p");
  const now=Date.now();
  const nextWindow=windows=>(windows||[]).find(w=>Date.parse(w.end+":00+08:00")>now);
  const core=nextWindow(observationNight?.coreWindows);
  const winter=nextWindow(observationNight?.winterWindows);
  const window=core||winter;
  if(window){
    const label=core?"銀心":"冬季銀河帶";
    const weather=typeof freshForecast==="function"?
      astroNightWeather(currentWxData,[window],spot.lat,spot.lon,now,freshForecast):null;
    night.textContent=label+"天文窗口 "+window.start.slice(11)+"–"+
      (window.end.slice(0,10)!==window.start.slice(0,10)?"隔日 ":"")+window.end.slice(11)+
      (weather?" · 雨率最高 "+weather.rain+"%":" · 天氣未確認");
  }else night.textContent=observationNight?"所選日期無未來銀河窗口":"天文資料不足";
  root.insertBefore(night,details);
  const official=document.createElement("div");official.id="observationCwa";official.className="readMeta";details.append(official);
  renderObservationCwa();
  const caption=document.createElement("p");caption.className="readMeta";caption.textContent="逐時總雲量 · "+date+" 18:00 至 "+new Date(Date.parse(date+"T12:00:00+08:00")+86400000+28800000).toISOString().slice(0,10)+" 05:00 · 灰色為缺資料";details.append(caption);
  const strip=document.createElement("div");strip.style.cssText="display:flex;gap:4px;overflow-x:auto;padding:4px 0";strip.setAttribute("aria-label","夜間逐時總雲量");details.append(strip);
  const detail=document.createElement("p");detail.setAttribute("role","status");details.append(detail);
  const w=currentWxData,valid=typeof freshForecast==="function"&&freshForecast(w)&&w?._requestLat===spot.lat&&w?._requestLon===spot.lon;
  const base=Date.parse(date+"T18:00:00+08:00");
  const buttons=[];
  function show(i){
    const stamp=new Date(base+i*3600000+28800000).toISOString().slice(0,16);
    const j=valid?w.time?.indexOf(stamp)??-1:-1;
    const val=k=>{const v=j>=0?w[k]?.[j]:null;return Number.isFinite(v)&&v>=0&&v<=100?v+"%":"—"};
    detail.textContent=stamp.replace("T"," ")+" · 總雲 "+val("cloud_cover")+" · 低／中／高雲 "+val("cloud_cover_low")+"／"+val("cloud_cover_mid")+"／"+val("cloud_cover_high")+" · 降雨機率 "+val("precipitation_probability");
    buttons.forEach((b,k)=>{b.setAttribute("aria-pressed",String(k===i));b.style.outline=k===i?"2px solid #fbbf24":"none";b.style.outlineOffset="-3px"});
  }
  for(let i=0;i<12;i++){
    const stamp=new Date(base+i*3600000+28800000).toISOString().slice(0,16);
    const j=valid?w.time?.indexOf(stamp)??-1:-1,v=j>=0?w.cloud_cover?.[j]:null;
    const known=Number.isFinite(v)&&v>=0&&v<=100;
    const button=document.createElement("button");button.type="button";button.className="readerBtn";
    button.style.cssText="flex:0 0 64px;min-height:44px;padding:4px;color:#fff;background:"+
      (known?"hsl(216 24% "+(22+v*.28)+"%)":"#394150")+";border:1px solid #64748b;border-radius:8px";
    button.textContent=stamp.slice(11);
    if(i===0||stamp.slice(11)==="00:00"){const day=document.createElement("small");day.style.display="block";day.textContent=stamp.slice(5,10);button.prepend(day)}
    button.setAttribute("aria-label",stamp+" 總雲量 "+(known?v+"%":"未知"));
    button.onclick=()=>show(i);buttons.push(button);strip.append(button);
  }
  show(0);
  const open=document.createElement("button");open.type="button";open.className="readerBtn";open.textContent="查看銀河窗口與機位分析";
  open.onclick=()=>readTab("astro");details.append(open);
}

// Reuse the selected town forecast cache. This panel never initiates a request.
function renderObservationCwa(){
  const node=document.getElementById("observationCwa");
  if(!node||document.body.dataset.view!=="weather")return;
  const heading=document.createElement("strong");heading.textContent="CWA 觀星參考 · 21:00";
  const body=document.createElement("div");
  if(typeof renderCwaPeriodSummary==="function"){
    body.innerHTML=(isBrowserOnline?"":"離線 · ")+renderCwaPeriodSummary(planner.spot,planner.date,21*60);
  }else body.textContent="CWA 鄉鎮預報暫無資料";
  node.replaceChildren(heading,body);
}
