// Moonless Milky Way core observing windows, sampled in Taiwan civil time.
function moonlessMonthWindows(lat,lon,month,positions=[getSunPosition,getMoonPosition,getGalacticCenterPosition]){
  const [year,m]=month.split("-").map(Number);
  if(!Number.isInteger(year)||year<1900||year>2100||m<1||m>12||![lat,lon].every(Number.isFinite))return [];
  const days=new Date(Date.UTC(year,m,0)).getUTCDate(),rows=[];
  for(let day=1;day<=days;day++){
    const date=month+"-"+String(day).padStart(2,"0"),base=Date.parse(date+"T00:00:00+08:00");
    let start=null,last=null,windows=[];
    for(let minute=0;minute<=1440;minute+=5){
      const t=new Date(base+minute*60000);
      const [sun,moon,gc]=positions.map(fn=>fn(lat,lon,t).alt);
      const good=[sun,moon,gc].every(Number.isFinite)&&sun<=-18&&moon<=-1&&gc>=10;
      if(good){if(start===null)start=minute;last=minute}
      if((!good||minute===1440)&&start!==null){
        if(last-start>=10)windows.push({start,end:last});
        start=null;last=null;
      }
    }
    if(windows.length)rows.push({date,windows});
  }
  return rows;
}
function moonlessForecastHours(spot,date,window,w,now=Date.now()){
  if(!Array.isArray(w?.time)||!freshForecast(w,now))return [];
  const result=[];
  for(let min=Math.ceil(window.start/60)*60;min<=window.end&&min<1440;min+=60){
    const hh=String(min/60).padStart(2,"0"),stamp=date+"T"+hh+":00";
    const t=new Date(stamp+":00+08:00");
    if(t.getTime()<now||!w.time.includes(stamp))continue;
    const sun=getSunPosition(spot.lat,spot.lon,t),moon=getMoonPosition(spot.lat,spot.lon,t),gc=getGalacticCenterPosition(spot.lat,spot.lon,t);
    if(sun.alt>-18||moon.alt>-1||gc.alt<10)continue;
    const score=computePhotographyScore(w,date,hh,spot.elev,null,sun.alt,moon.illum,moon.alt,gc.alt);
    if(score.dataValid&&Number.isFinite(score.astroScore))result.push({min,score:score.astroScore,fog:score.isFog});
  }
  return result;
}
let moonlessKey="",moonlessRows=[],moonlessViewKey="",moonlessWeatherRef;
function renderMoonlessCalendar(){
  if(typeof renderAstroNight==="function")renderAstroNight();
  if(typeof renderWinterSky==="function")renderWinterSky();
  const root=document.getElementById("moonlessCalendar");
  if(!root||document.body.dataset.view!=="astro")return;
  const {spot,date}=planner;
  const month=date.slice(0,7),key=[spot.lat,spot.lon,month].join("/");
  if(!/^\d{4}-\d{2}$/.test(month))return;
  if(key!==moonlessKey){
    moonlessRows=moonlessMonthWindows(spot.lat,spot.lon,month);
    moonlessKey=key;
  }
  const head=root.querySelector("h3"),body=root.querySelector(".moonless-results");
  head.textContent=month.replace("-"," 年 ")+" 月 · 無月光銀河";
  const rows=futureSkyRows(moonlessRows);
  root.hidden=rows.length===0;
  const basis=key+"/"+Math.floor(Date.now()/60000);
  if(moonlessViewKey===basis&&moonlessWeatherRef===currentWxData)return;
  moonlessViewKey=basis;moonlessWeatherRef=currentWxData;
  const wasOpen=!!body.querySelector("details")?.open;
  body.replaceChildren();
  const details=document.createElement("details"),summary=document.createElement("summary"),items=document.createElement("div");
  details.open=wasOpen;
  summary.textContent="查看未來時段（"+rows.length+" 天）";
  details.append(summary,items);
  const note=document.createElement("p");
  note.textContent=rows.length?"僅顯示尚未結束的時段":"本月剩餘日期沒有符合條件的時段";
  body.append(note,details);
  const fmt=n=>n===1440?"24:00":fmtMinToHHMM(n);
  for(const row of rows){
    const wrap=document.createElement("div");
    wrap.style.cssText="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:9px 0;border-top:1px solid #334155";
    const day=document.createElement("b");day.textContent=row.date.slice(5).replace("-","/");wrap.append(day);
    for(const w of row.windows){
      const btn=document.createElement("button");btn.type="button";btn.className="btn-tool";
      btn.style.cssText="min-height:42px;font-size:16px";btn.textContent=fmt(w.start)+"–"+fmt(w.end);
      btn.onclick=()=>{chooseDay(row.date);chooseHour(fmt(w.start));setAstroThemeMode("night");};
      wrap.append(btn);
      const scores=moonlessForecastHours(spot,row.date,w,currentWxData);
      const hint=document.createElement("small");hint.style.cssText="font-size:14px;color:#cbd5e1";
      const passing=scores.filter(x=>!x.fog&&x.score>=80);
      hint.textContent=passing.length?"達 80 分："+passing.map(x=>fmt(x.min)+" "+x.score+"分").join("、"):scores.length?"有預報 "+scores.length+" 整點，未達 80 分":"無有效未來整點預報";
      const fog=scores.filter(x=>x.fog);
      if(fog.length)hint.textContent=(passing.length?hint.textContent+" · ":"")+fog.map(x=>fmt(x.min)).join("、")+" 有霧或結露風險，排除推薦";
      if(passing.length)btn.onclick=()=>{chooseDay(row.date);chooseHour(fmt(passing[0].min));setAstroThemeMode("night")};
      wrap.append(hint);
    }
    items.append(wrap);
  }
}
