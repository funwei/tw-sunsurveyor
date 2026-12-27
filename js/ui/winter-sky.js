// Local, explicitly user-entered sky quality. No network lookup or score changes.
function winterPositions(lat,lon,t){
  const sun=getSunPosition(lat,lon,t).alt,moon=getMoonPosition(lat,lon,t).alt;
  return {sun,moon,band:sun<=-18&&moon<=-1?winterBandPosition(lat,lon,t,raDecToAltAz,toJulianDate):[]};
}
let winterKey="",winterRows=[];
function renderWinterSky(){
  const root=document.getElementById("winterSky");
  if(!root||document.body.dataset.view!=="astro")return;
  const {spot,date}=planner,month=date.slice(0,7),key=[spot.lat,spot.lon,month].join("/");
  if(key===winterKey)return;
  winterKey=key;
  winterRows=winterMonthWindows(spot.lat,spot.lon,month,winterPositions);
  const list=root.querySelector(".winter-results"),select=root.querySelector("select");
  const mapLink=root.querySelector(".winter-map"),mapUrl=skyMapUrl(spot.lat,spot.lon);
  if(mapLink){
    if(mapUrl)mapLink.href=mapUrl;else mapLink.removeAttribute("href");
    mapLink.onclick=event=>{
      const dialog=document.getElementById("winterMapDialog");
      if(!mapUrl||!dialog||typeof dialog.showModal!=="function")return;
      const frame=document.getElementById("winterMapFrame"),external=document.getElementById("winterMapExternal");
      const close=document.getElementById("winterMapClose");
      if(!frame||!external||!close)return;
      event.preventDefault();
      if(dialog.open)return;
      external.href=mapUrl;
      frame.src=mapUrl;
      close.onclick=()=>dialog.close();
      dialog.onclose=()=>{frame.removeAttribute("src");mapLink.focus()};
      dialog.showModal();
      close.focus();
    };
  }
  const storageKey=skyQualityKey(spot.lat,spot.lon);
  try{select.value=parseSkyQuality(localStorage.getItem(storageKey))??""}catch{select.value=""}
  select.onchange=()=>{
    try{const value=parseSkyQuality(select.value);if(value===null)localStorage.removeItem(storageKey);else localStorage.setItem(storageKey,String(value))}catch{}
  };
  list.replaceChildren();
  const heading=root.querySelector("h3");heading.textContent=month+" · 冬季銀河帶時段";
  const note=document.createElement("p");
  note.textContent=winterRows.length?"本月 "+winterRows.length+" 天符合幾何與無月光條件。":"本月沒有符合條件的時段。";
  list.append(note);
  const fmt=n=>String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
  const details=document.createElement("details");
  const summary=document.createElement("summary");
  summary.textContent="展開整月時段";
  details.append(summary);
  list.append(details);
  for(const row of winterRows){
    const line=document.createElement("div");line.style.cssText="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 0;border-top:1px solid #334155";
    const label=document.createElement("b");label.textContent=row.date.slice(5);line.append(label);
    for(const w of row.windows){
      const btn=document.createElement("button");btn.type="button";btn.className="btn-tool";
      btn.textContent=fmt(w.start)+"–"+fmt(w.end);
      const middle=Math.floor((w.start+w.end)/2),t=new Date(Date.parse(row.date+"T00:00:00+08:00")+middle*60000);
      const hit=winterBandWindow(spot.lat,spot.lon,t,winterPositions);
      if(hit)btn.title="銀河帶代表點 方位 "+hit.representative.az.toFixed(0)+"° / 仰角 "+hit.representative.alt.toFixed(0)+"°";
      btn.onclick=()=>{chooseDay(row.date);chooseHour(fmt(middle));setAstroThemeMode("night")};
      line.append(btn);
      if(hit){const info=document.createElement("small");info.textContent=btn.title;line.append(info)}
    }
    details.append(line);
  }
}
