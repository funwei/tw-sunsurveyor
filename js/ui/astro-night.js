// Estimated moonless astronomical nights. No weather requests or score changes.
let astroNightKey="",astroNightRows=[];
function renderAstroNight(){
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
  if(details)details.addEventListener("toggle",()=>{if(document.body.dataset.view==="astro")renderAstroNight()});
}
document.addEventListener("DOMContentLoaded",bindAstroNight);
