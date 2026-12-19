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
let moonlessKey="",moonlessRows=[];
function renderMoonlessCalendar(){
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
  if(body.dataset.key===key&&body.dataset.date===date&&body.dataset.clock===planner.clock&&body.dataset.weather===String(currentWxData?.time?.[0]))return;
  body.dataset.key=key;body.dataset.date=date;body.dataset.clock=planner.clock;body.dataset.weather=String(currentWxData?.time?.[0]);
  body.replaceChildren();
  const note=document.createElement("p");
  note.textContent=moonlessRows.length?"本月 "+moonlessRows.length+" 天有天文拍攝時段":"本月沒有符合下列天文條件的時段";
  body.append(note);
  const fmt=n=>n===1440?"24:00":fmtMinToHHMM(n);
  for(const row of moonlessRows){
    const wrap=document.createElement("div");
    wrap.style.cssText="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:9px 0;border-top:1px solid #334155";
    const day=document.createElement("b");day.textContent=row.date.slice(5).replace("-","/");wrap.append(day);
    for(const w of row.windows){
      const btn=document.createElement("button");btn.type="button";btn.className="btn-tool";
      btn.style.cssText="min-height:42px;font-size:16px";btn.textContent=fmt(w.start)+"–"+fmt(w.end);
      btn.onclick=()=>{chooseDay(row.date);chooseHour(fmt(w.start));setAstroThemeMode("night");};
      wrap.append(btn);
    }
    body.append(wrap);
  }
}
