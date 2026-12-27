// Estimated moonless astronomical nights. No weather requests or score changes.
let astroNightKey="",astroNightRows=[];
function summaryUnavailable(root){
  root.querySelector(".astro-night-summary").textContent="星曆引擎未載入，暫不顯示窗口。";
}
function renderAstroNight(skyOverride){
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
