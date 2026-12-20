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

  function periods() {
    const old = period.value;
    period.replaceChildren();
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
    const save=document.createElement("button");
    save.type="button";save.textContent="暫存出景預報";
    const saveStatus=document.createElement("div");saveStatus.setAttribute("role","status");saveStatus.className="readMeta";
    save.onclick=()=>{saveStatus.textContent=recordOutlookValidation(r)};
    // Keep risk/low-score evidence too. Validate freshness and time again on click.
    save.disabled=!freshForecast({_received:r.received})||!r.source||r.min===null||Boolean(r.reason&&!/有霧或結露風險|降雨風險/.test(r.reason))||
      !(validationWindow(r.date,r.min,r.part)?.start>Date.now());
    card.append(document.createElement("br"),save,saveStatus);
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

  function render(){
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
  mode.onchange=period.onchange=()=>{selected=null;render();el("list").scrollTop=0};
  search.oninput=()=>{
    selected=null;
    render();
    if(selected&&search.value)overview.setView([selected.lat,selected.lon],9,{animate:false});
    else home();
  };
})();
