// The overview never changes the planning location until the user confirms it.
(() => {
  const dialog = document.getElementById("outlook");
  const el = id => document.getElementById("ol-"+id);
  const mode = el("mode"), period = el("period"), search = el("search");
  const local = new Map();
  let overview, markers, snapshot, selected, visible = [], timer, loading = false,pointFlight=null,pointError=null;
  const day = n => new Date(Date.now()+28800000+n*86400000).toISOString().slice(0,10);
  const normalize = s => s.replaceAll("臺","台").trim();
  const name = spot => spot.name.split(/[（(]/)[0].trim();
  const key = spot => compareSpotKey(spot);
  const home = () => overview.fitBounds([[21.83,119.96],[25.39,122.1]],{paddingTopLeft:[44,58],paddingBottomRight:[44,24],animate:false});

  let starSnapshot=null;
  const starCache=new Map();
  function periods() {
    const old = period.value;
    period.replaceChildren();
    if(mode.value==="star"){
      for(let i=0;i<7;i++)period.add(new Option(day(i).slice(5)+" 夜間",day(i)+"/night"));
      if([...period.options].some(o=>o.value===old))period.value=old;
      return;
    }
    for(let i=0;i<7;i++)for(const part of ["dawn","dusk"]){
      const date=day(i);
      period.add(new Option(date.slice(5)+" "+(part==="dawn"?"晨光":"夕光"),date+"/"+part));
    }
    period.add(new Option("七天條件排名","best"));
    const hour = new Date(Date.now()+28800000).getUTCHours();
    period.selectedIndex=hour<6?0:hour<18?1:2;
    if([...period.options].some(o=>o.value===old))period.value=old;
  }

  function row(spot,value=period.value) {
    if(mode.value==="star"){
      const date=value.split("/")[0],point=starSnapshot?.points?.[key(spot)];
      const saved=local.get(key(spot));
      const fresh=point&&freshStarOutlook(starSnapshot);
      const cacheKey=key(spot)+"/"+date+"/"+(fresh?starSnapshot.received:0)+"/"+(saved?._received??0)+"/"+Math.floor(Date.now()/60000);
      if(!starCache.has(cacheKey)){
        const samples=fresh?point.nights?.[date]:null;
        const filtered=Array.isArray(samples)?samples.filter(x=>Date.parse(x.stamp+"+08:00")>=Date.now()):null;
        const win=assessStarNight(filtered,t=>{const m=getMoonPosition(spot.lat,spot.lon,t);return {sun:getSunPosition(spot.lat,spot.lon,t).alt,moon:m.alt,illum:m.illum}});
        if(starCache.size>400)starCache.clear();
        starCache.set(cacheKey,win);
      }
      const win=starCache.get(cacheKey);
      return {spot,date,part:"night",elev:spot.elev??point?.elev??null,received:fresh?starSnapshot.received:null,
        win,rank:win?win.hours*100+100-win.cloud:-1,reason:win?"":!fresh||!point.nights?"夜間預報尚未取得":"無符合條件的連續時段"};
    }
    if(value==="best"){
      const all=[...period.options].slice(0,-1).map(o=>row(spot,o.value));
      const top=all.sort((a,b)=>b.rank-a.rank)[0];
      return top.rank>=0?top:{...top,reason:"七天內無可排名時段",min:null};
    }
    const [date,part]=value.split("/");
    const point=snapshot?.points?.[key(spot)];
    const elev=spot.elev??(Number.isFinite(point?.elev)?point.elev:null);
    const saved=local.get(key(spot));
    let sample, received, source;
    if(freshForecast(saved)&&saved._received>=(snapshot?.received??0)){
      const e=evaluateSpotCompare({...spot,elev},saved,date,part);
      sample={min:e.eventMin,fire:e.fireScore,sea:e.seaScore,warning:e.warning};
      received=saved._received;
      source=saved._source==="Open-Meteo"?"om-point":null;
    }else if(point && freshForecast({_received:snapshot.received})){
      const index=snapshot.days.indexOf(date);
      if(index>=0)sample=point.periods[index*2+Number(part==="dusk")];
      received=snapshot.received;
      source="om-summary";
    }
    const {min,fire,sea,reason}=assessOutlookPeriod(sample,date);
    const rank=mode.value==="both"?Math.max(fire??-1,sea??-1):(mode.value==="sea"?sea:fire)??-1;
    return {spot,elev,received,date,part,min,fire,sea,rank,reason,source};
  }

  function scores(r,both=false){
    if(mode.value==="star")return r.win?r.win.cloud+"% 雲":"—";
    const fire='<span class="ol-fire">'+(r.fire??"—")+'</span>';
    const sea='<span class="ol-sea">'+(r.sea??"—")+'</span>';
    return both||mode.value==="both"?fire+" / "+sea:mode.value==="sea"?sea:fire;
  }

  function pick(r,center){
    selected=r.spot;
    if(center)overview.setView([selected.lat,selected.lon],10,{animate:false});
    render();
    if(center)el("map").scrollIntoView({block:"nearest"});
  }

  function pins(){
    markers.clearLayers();
    const used=[], size=overview.getSize();
    const ordered=visible.slice().sort((a,b)=>Number(b.spot===selected)-Number(a.spot===selected));
    for(const r of ordered){
      const spot=r.spot, pos=[spot.lat,spot.lon], p=overview.latLngToContainerPoint(pos);
      if(p.x<49||p.x>size.x-49||p.y<52||p.y>size.y||p.x>size.x-105&&p.y>size.y-104)continue;
      if(used.some(q=>Math.abs(q.x-p.x)<101&&Math.abs(q.y-p.y)<55))continue;
      used.push(p);
      const short=escapeHtmlStr(name(spot).replace(/^\[.*?\]|^.*?・/,"").slice(0,7));
      const icon=L.divIcon({className:"ol-pin"+(spot===selected?" ol-selected":""),iconSize:[96,46],iconAnchor:[48,51],
        html:short+'<strong>'+(r.reason?"待確認":scores(r))+'</strong>'});
      L.marker(pos,{icon,title:name(spot)}).on("click",()=>pick(r,false)).addTo(markers);
    }
  }

  function detail(r){
    const card=el("card");
    card.replaceChildren();
    if(!r){ card.textContent="沒有相符機位";return; }
    if(mode.value==="star"){
      const title=document.createElement("strong");title.textContent=name(r.spot);card.append(title);
      const p=document.createElement("p");
      p.textContent=r.win?"觀星候選 · 平均總雲量 "+r.win.cloud+"% · 降雨機率最高 "+r.win.rain+"% · "+(r.win.moon==="below"?"月亮在地平線下":"有弱月光風險")+" · "+
        r.win.start.replace("T"," ").slice(5)+"–"+r.win.end.replace("T"," ").slice(5)+"（逐時樣本）":r.reason;
      card.append(p);
      if(r.win){
        const t=new Date(r.win.start+"+08:00");
        const moon=getMoonPosition(r.spot.lat,r.spot.lon,t);
        const gc=getGalacticCenterPosition(r.spot.lat,r.spot.lon,t);
        const separation=starMoonTargetSeparation(moon,gc);
        if(separation!==null){
          const note=document.createElement("small");
          note.textContent="時段起點銀心與月亮角距 "+Math.round(separation)+"°（幾何參考）";
          card.append(note);
        }
      }
      if(r.received){const t=document.createElement("small");t.textContent="預報取得 "+twStamp(r.received);card.append(t)}
      const b=document.createElement("button");b.textContent="帶到機位地圖";
      b.onclick=()=>{dialog.close();planner.selectTime(r.date,r.win?Number(r.win.start.slice(11,13))*60:1200);
        aimMap();setLocation(r.spot.lat,r.spot.lon,r.elev,r.spot.az??null,r.spot.name,true)};
      card.append(document.createElement("br"),b);return;
    }
    const {spot,elev,min,received}=r;
    const height=elev==null?"海拔未知":(spot.elev==null?"模式估高 ":"海拔 ")+Math.round(elev)+" m";
    const meta=[height,r.min!=null?r.date.slice(5)+(r.part==="dawn"?" 晨光":" 夕光"):"",Number.isFinite(min)?fmtMinToHHMM(min):"",r.reason,
      !r.reason&&r.sea==null?"雲海未評估":"",received?"取得 "+twStamp(received):""].filter(Boolean);
    card.innerHTML="<strong>"+escapeHtmlStr(name(spot))+"</strong><br>火燒雲 / 雲海　"+scores(r,true)+"<br><small>"+escapeHtmlStr(meta.join(" · "))+"</small><br>";
    const use=document.createElement("button");
    use.textContent="帶到機位地圖";
    use.disabled=period.value==="best"&&r.rank<0;
    use.onclick=()=>{
      const {date,part}=r;
      const event=findDailyCrossing(spot.lat,spot.lon,date,getSunPosition,-.833)[part==="dawn"?"rise":"set"];
      dialog.close();
      planner.selectTime(date,event?.min??planner.minutes);
      aimMap();
      setLocation(spot.lat,spot.lon,elev,event?.az??spot.az??null,spot.name,true);
    };
    const check=document.createElement("button");
    check.textContent=pointFlight?.key===key(spot)?"查詢中…":pointError===key(spot)?"失敗，重試":"單點查詢";
    check.disabled=loading||!!pointFlight||!isBrowserOnline;
    check.onclick=async()=>{
      if(loading||pointFlight||!isBrowserOnline)return;
      const flight={key:key(spot),controller:new AbortController()};
      pointFlight=flight;pointError=null;
      render();
      try{
        const result=await loadCompareOpenMeteo(spot,true,flight.controller.signal);
        if(!flight.controller.signal.aborted)local.set(flight.key,result.hourly);
      }catch{if(!flight.controller.signal.aborted)pointError=flight.key}
      finally{
        if(pointFlight===flight)pointFlight=null;
        if(dialog.open)render();
      }
    };
    card.append(use,check);
    const choices=[...period.options].slice(0,-1).map(o=>row(spot,o.value))
      .filter(item=>item.rank>=0).sort((a,b)=>b.rank-a.rank).slice(0,3);
    if(choices.length){
      const strip=document.createElement("div");
      strip.className="ol-options";
      for(const item of choices){
        const btn=document.createElement("button");
        btn.innerHTML=item.date.slice(5)+(item.part==="dawn"?" 晨":" 夕")+"<br>"+scores(item);
        btn.onclick=()=>{period.value=item.date+"/"+item.part;render()};
        strip.append(btn);
      }
      card.append(document.createElement("br"),"本機位七天條件排名",strip);
    }
  }

  function syncModes(){
    document.querySelectorAll("[data-ol-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.olMode===mode.value)));
  }
  function render(){
    syncModes();
    const q=normalize(search.value);
    visible=TAIWAN_SPOTS.filter(s=>normalize(s.name).includes(q)).map(s=>row(s)).sort((a,b)=>b.rank-a.rank);
    const current=visible.find(r=>r.spot===selected)??visible[0];
    selected=current?.spot;
    detail(current);
    el("count").textContent=visible.length+" 個機位 · 可排名 "+visible.filter(r=>r.rank>=0).length+" 個"+(mode.value==="both"?" · 按較高分排序":"");
    const scroll=el("list").scrollTop;
    el("list").replaceChildren(...visible.map(r=>{
      const btn=document.createElement("button");
      btn.innerHTML="<strong>"+scores(r)+"</strong>"+escapeHtmlStr(name(r.spot));
      if(mode.value==="star"&&r.win)btn.append(document.createElement("br"),r.win.start.slice(11)+"–"+r.win.end.slice(11));
      if(period.value==="best"&&r.rank>=0)btn.append(document.createElement("br"),r.date.slice(5)+(r.part==="dawn"?" 晨光 ":" 夕光 ")+fmtMinToHHMM(r.min));
      if(r.reason||r.rank<0)btn.append(document.createElement("br"),r.reason||"海拔未達門檻或未知");
      btn.onclick=()=>pick(r,true);
      return btn;
    }));
    el("list").scrollTop=scroll;
    pins();
    el("refresh").disabled=loading||!!pointFlight||!isBrowserOnline;
    if(!loading)el("status").textContent=(isBrowserOnline?"":"離線 · ")+(!snapshot?"摘要暫不可用，可單點查詢":freshForecast({_received:snapshot.received})?
      "全台摘要取得於 "+twStamp(snapshot.received):"摘要已過期，僅保留有效單點查詢");
  }

  const storageKey="tw_outlook_week_v1";
  const current=data=>Array.isArray(data?.days)&&data.days.length===7&&data.days.every((date,i)=>date===day(i))&&
    freshForecast({_received:data.received})&&TAIWAN_SPOTS.every(s=>Array.isArray(data.points?.[key(s)]?.periods)&&data.points[key(s)].periods.length===14);
  let lastRequest=0,lastSummaryRequest=0,controller;
  async function refresh(manual=false){
    if(loading||pointFlight||!dialog.open||document.hidden||!isBrowserOnline)return;
    if(!manual&&current(snapshot))return;
    // Automatic actions may read only the GitHub Pages shared JSON. The
    // multi-location weather API is reserved for an explicit manual action.
    if(!manual&&Date.now()-lastSummaryRequest<300000)return;
    if(manual&&Date.now()-lastRequest<60000){
      el("status").textContent="請稍候一分鐘再更新全台預報";
      return;
    }
    loading=true;
    controller=new AbortController();
    const {signal}=controller;
    render();
    el("status").textContent="讀取七天摘要…";
    let failed=false;
    try{
      if(!manual){
        try{
          const saved=JSON.parse(localStorage.getItem(storageKey));
          if(current(saved)){snapshot=saved;return}
        }catch{}
        lastSummaryRequest=Date.now();
        try{
          const response=await fetch("./data/photo-outlook.json",{cache:"no-store",signal:AbortSignal.any([signal,AbortSignal.timeout(7000)])});
          const data=await response.json();
          if(signal.aborted)return;
          if(response.ok&&current(data)){snapshot=data;return}
        }catch{}
        // An unavailable or expired shared summary does not authorize an
        // automatic all-Taiwan scan from each visitor's browser.
        return;
      }
      if(signal.aborted)return;
      lastRequest=Date.now();
      const next=newOutlook();
      for(let i=0;i<TAIWAN_SPOTS.length;i+=20){
        const batch=TAIWAN_SPOTS.slice(i,i+20);
        el("status").textContent="更新七天預報 "+i+" / "+TAIWAN_SPOTS.length;
        const data=await safeOpenMeteoFetch(outlookQuery(batch),15000,signal);
        if(signal.aborted)return;
        addOutlookBatch(next,batch,data);
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      if(!current(next)||!hasOutlookData(next))throw Error();
      snapshot=next;
      local.clear();
      try{localStorage.setItem(storageKey,JSON.stringify(next))}catch{}
    }catch{failed=!signal.aborted}
    finally{
      loading=false;
      if(dialog.open){
        periods();render();
        if(failed)el("status").prepend("更新失敗 · ");
      }
    }
  }

  window.addEventListener("star-outlook-loaded",e=>{
    starSnapshot=e.detail;starCache.clear();
    if(dialog.open&&mode.value==="star")render();
  });
  if(window.starOutlookSnapshot)starSnapshot=window.starOutlookSnapshot;
  window.openStarOutlook=(date)=>{
    document.querySelector(".outlook-open")?.click();
    if(dialog.open){mode.value="star";selected=null;periods();if(date&&[...period.options].some(o=>o.value===date+"/night"))period.value=date+"/night";render()}
  };
  document.querySelectorAll(".outlook-open").forEach(btn=>btn.onclick=()=>{
    dialog.showModal();
    if(!overview){
      overview=L.map("ol-map",{zoomSnap:.1,minZoom:5,zoomControl:false});
      overview.createPane("counties").style.zIndex="180";
      for(const county of OUTLOOK_COUNTIES){
        L.geoJSON(county,{pane:"counties",interactive:false,style:{
          color:"#53828a",weight:1,fillColor:"#235060",fillOpacity:1
        }}).addTo(overview);
      }
      const tiles=BASE_TILE_LAYERS.nlsc();
      tiles.options.minZoom=9;
      tiles.addTo(overview);
      overview.attributionControl.addAttribution("內政部 · taiwan-atlas / 國土測繪中心");
      L.control.zoom({position:"bottomright"}).addTo(overview);
      markers=L.layerGroup().addTo(overview);
      overview.on("moveend resize",pins);
    }
    overview.invalidateSize();
    home();
    periods();
    search.value="";
    selected=null;
    render();
    refresh();
    timer=setInterval(()=>{periods();render();refresh()},60000);
  });
  dialog.onclose=()=>{clearInterval(timer);controller?.abort();pointFlight?.controller.abort()};
  window.addEventListener("offline",()=>{if(dialog.open){controller?.abort();pointFlight?.controller.abort();render()}});
  window.addEventListener("online",()=>{if(dialog.open)render()});
  document.addEventListener("visibilitychange",()=>{
    if(dialog.open&&!document.hidden){periods();render();refresh()}
  });
  el("close").onclick=()=>dialog.close();
  el("home").onclick=()=>{search.value="";selected=null;home();render()};
  el("refresh").onclick=()=>refresh(true);
  document.querySelectorAll("[data-ol-mode]").forEach(b=>b.onclick=()=>{
    mode.value=b.dataset.olMode;mode.onchange();
  });
  mode.onchange=()=>{selected=null;periods();render();el("list").scrollTop=0};
  period.onchange=()=>{selected=null;render();el("list").scrollTop=0};
  search.oninput=()=>{
    selected=null;
    render();
    if(selected&&search.value)overview.setView([selected.lat,selected.lon],9,{animate:false});
    else home();
  };
})();
