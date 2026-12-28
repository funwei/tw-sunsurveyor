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
    if(!positions){summaryUnavailable(root);return}
    astroNightRows=astroNightMonth(month,positions);
    astroNightKey=key;
  }
  const selected=astroNightRows.find(r=>r.date===date);
  const summary=root.querySelector(".astro-night-summary"),list=root.querySelector(".astro-night-list");
  const describe=ws=>ws.length?ws.map(w=>w.start.slice(5,10)+" "+w.start.slice(11)+"–"+(w.end.slice(0,10)!==w.start.slice(0,10)?w.end.slice(5,10)+" ":"")+w.end.slice(11)).join("、"):"無";
  summary.replaceChildren();
  if(!selected)summary.textContent="資料不足";
  else{
    const heading=document.createElement("strong");
    heading.textContent=date+" · 無月天文夜 "+selected.totalDarkMinutes+" 分鐘";
    summary.append(heading);
    for(const [label,windows] of [["銀心",selected.coreWindows],["冬季銀河帶",selected.winterWindows]]){
      const line=document.createElement("span");line.style.cssText="display:block;margin-top:8px";
      const best=windows.reduce((a,b)=>!a||b.peakAltitude>a.peakAltitude?b:a,null);
      line.textContent=label+" · "+describe(windows)+(best&&Number.isFinite(best.peakAltitude)?
        " · 最高 "+best.peakAltitude+"° / 方位 "+best.peakAzimuth+"°（"+best.peakTime.slice(11)+"）":"");
      summary.append(line);
    }
  }
  let location=root.querySelector(".astro-night-location");
  if(!location){
    location=document.createElement("p");location.className="astro-night-location";
    root.querySelector(".astro-night-summary").before(location);
  }
  let bortle=null;
  try{bortle=parseSkyQuality(localStorage.getItem(skyQualityKey(spot.lat,spot.lon)))}catch{}
  if(skyOverride!==undefined)bortle=skyOverride;
  const elevation=Number.isFinite(spot.elev)?spot.elev+" m":"未知";
  location.textContent="目前機位 "+spot.lat.toFixed(4)+"°, "+spot.lon.toFixed(4)+"° · 海拔 "+elevation+
    " · 自評光害 "+(bortle?"Bortle "+bortle:"未知（可於下方設定）")+"。天文高度以海平面地平線估算。";
  const weather=root.querySelector(".astro-night-weather");
  weather.replaceChildren();
  for(const [label,windows] of [["銀心",selected?.coreWindows],["冬季銀河帶",selected?.winterWindows]]){
    const line=document.createElement("span");line.style.display="block";
    if(!windows?.length){line.textContent=label+"：無符合天文條件的窗口。";weather.append(line);continue}
    const forecast=typeof freshForecast==="function"?astroNightWeather(currentWxData,windows,spot.lat,spot.lon,Date.now(),freshForecast):null;
    line.textContent=forecast?label+" · "+forecast.hours+" 個未來整點樣本，最高低／中／高雲 "+
      forecast.low+"／"+forecast.mid+"／"+forecast.high+"%，降雨機率最高 "+forecast.rain+"%。":
      label+" · 此窗口無有效未來逐時天氣資料。";
    weather.append(line);
  }
  const details=root.querySelector("details");
  if(!details.open||list.dataset.key===key)return;
  list.dataset.key=key;
  list.replaceChildren();
  for(const row of astroNightRows){
    const line=document.createElement("div");line.style.cssText="padding:8px 0;border-top:1px solid #334155";
    const title=document.createElement("b");title.textContent=row.date+" · "+row.totalDarkMinutes+" 分鐘";line.append(title);
    const text=document.createElement("p");text.textContent="無月天文夜 "+describe(row.darkWindows)+"；銀心 "+describe(row.coreWindows)+"；冬季銀河帶 "+describe(row.winterWindows);line.append(text);
    for(const [label,windows] of [["銀心",row.coreWindows],["冬季銀河",row.winterWindows]]){
      for(const w of windows){
        const btn=document.createElement("button");btn.type="button";btn.className="btn-tool";btn.textContent=label+" "+w.start.slice(11);
        btn.onclick=()=>{chooseDay(w.start.slice(0,10));chooseHour(w.start.slice(11));setAstroThemeMode("night")};line.append(btn);
        if(w.peakAltitude!==null&&w.peakAzimuth!==null){
          const peak=document.createElement("small");
          peak.textContent=" 峰值 "+w.peakAltitude+"° · 方位 "+w.peakAzimuth+"° · "+w.peakTime.slice(11);
          line.append(peak);
        }
      }
    }
    list.append(line);
  }
}
function bindAstroNight(){
  const root=document.getElementById("astroNight"),details=root?.querySelector("details");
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
