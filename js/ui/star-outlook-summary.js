// Read the shared forecast snapshot only. Never trigger a multi-point weather API request.
(() => {
  const root=document.getElementById("starOutlookSummary");
  if(!root)return;
  let snapshot=null,rankSnapshot=null,rankKey="",rankRows=[];
  function photoPicks(now){
    if(!freshStarOutlook(snapshot,now))return [];
    const best=[null,null];
    for(const spot of TAIWAN_SPOTS){
      const point=snapshot.points?.[spot.lat+"_"+spot.lon];
      for(const [i,sample] of (point?.periods??[]).entries()){
        const date=snapshot.days?.[Math.floor(i/2)];
        if(!date)continue;
        const a=assessOutlookPeriod(sample,date,now);
        if(a.reason||a.min===null||Date.parse(date+"T00:00:00+08:00")+a.min*60000<now)continue;
        for(const [j,score] of [a.fire,a.sea].entries()){
          if(!Number.isFinite(score)||score<70)continue;
          if(!best[j]||score>best[j].score)best[j]={spot,date,min:a.min,score};
        }
      }
    }
    return best;
  }
  function render(){
    const expanded=!!root.querySelector?.('details[data-star-more]')?.open;
    root.replaceChildren();
    const date=planner.date,now=Date.now();
    const valid=snapshot&&freshStarOutlook(snapshot);
    // Forecast samples are hourly. Reuse rankings between sample boundaries.
    const key=[date,Boolean(valid),valid?Math.ceil(now/3600000):""].join("/");
    if(rankSnapshot!==snapshot||rankKey!==key){
      rankRows=valid?findStarRecommendations(TAIWAN_SPOTS,snapshot,date,now,(spot,t)=>{
        const m=getMoonPosition(spot.lat,spot.lon,t);
        return {sun:getSunPosition(spot.lat,spot.lon,t).alt,moon:m.alt,illum:m.illum};
      }):[];
      rankSnapshot=snapshot;rankKey=key;
    }
    const rows=rankRows;
    const roots=[root];
    for(const panel of roots){
      if(panel!==root)panel.replaceChildren();
      const picks=photoPicks(now);
      for(const [i,label] of ["火燒雲","雲海"].entries()){
        const pick=picks[i];
        if(!pick)continue;
        const item=document.createElement("p");
        item.textContent=label+" · "+pick.spot.name.split(/[（(]/)[0].trim()+" · "+pick.date.slice(5)+" "+fmtMinToHHMM(pick.min)+" · 條件分 "+pick.score;
        panel.append(item);
      }
      const heading=document.createElement("strong");heading.textContent="觀星";panel.append(heading);
      let more=null;
      if(rows.length>1){
        more=document.createElement("details");more.dataset.starMore="";more.open=expanded;
        const label=document.createElement("summary");label.textContent="其他觀星候選（"+(rows.length-1)+"）";more.append(label);
      }
      if(rows.length)for(const [i,{spot,win,date}] of rows.entries()){
        const item=document.createElement("p");
        item.textContent=date.slice(5)+" · "+spot.name+" · "+win.start.slice(11)+"–"+win.end.slice(11)+
          (win.end.slice(0,10)!==date?"（隔日）":"")+" · 總雲量 "+win.cloud+"% · 雨率最高 "+win.rain+"% · "+
          (win.moon==="below"?"月亮在地平線下":"弱月光風險");
        (i&&more?more:panel).append(item);
      }
      if(more)panel.append(more);
      if(!rows.length){
        const msg=document.createElement("p");
        msg.textContent=valid?"七天內無符合連續低總雲量、低雨率與月光門檻的候選。":"全台觀星預報尚未取得或已過期。";
        panel.append(msg);
      }
      if(valid&&now-snapshot.received>=4*3600000){
        const note=document.createElement("p");
        note.textContent="預報更新延遲 · 快照取得於 "+new Date(snapshot.received+28800000).toISOString().slice(5,16).replace("T"," ")+"（台灣時間），請出發前再確認。";
        panel.append(note);
      }
      const b=document.createElement("button");b.type="button";b.className="readerBtn";b.textContent="查看全台觀星地圖";
      b.onclick=()=>window.openStarOutlook?.(rows[0]?.date);panel.append(b);
    }
  }
  let lastAttempt=0,inFlight=false;
  async function refresh(){
    if(document.hidden||inFlight||Date.now()-lastAttempt<15*60000)return;
    lastAttempt=Date.now();inFlight=true;
    try{
      // Actions commits made with GITHUB_TOKEN do not rebuild branch-based Pages.
      // Read the public repository snapshot when the Pages copy is absent or stale.
      let newest=null;
      for(const url of ["./data/star-outlook.json","https://raw.githubusercontent.com/funwei/tw-sunsurveyor/main/data/star-outlook.json"]){
        try{
          const response=await fetch(url,{cache:"no-cache",signal:AbortSignal.timeout(12000),referrerPolicy:"no-referrer"});
          const data=response.ok?await response.json():null;
          if(freshStarOutlook(data)&&(!newest||data.received>newest.received))newest=data;
          if(newest&&Date.now()-newest.received<4*3600000)break;
        }catch{}
      }
      if(newest){
        snapshot=newest;window.starOutlookSnapshot=newest;
        window.dispatchEvent(new CustomEvent("star-outlook-loaded",{detail:newest}));
      }
    }catch{}finally{inFlight=false;render()}
  }
  // Re-evaluate expiry while the page is open, including after mobile sleep.
  setInterval(()=>{if(!document.hidden){render();refresh()}},60000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden){render();refresh()}});
  refresh();
  document.getElementById("readDate")?.addEventListener("change",render);
  render();
})();
