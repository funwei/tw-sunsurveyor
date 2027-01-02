// Read the shared forecast snapshot only. Never trigger a multi-point weather API request.
(() => {
  const root=document.getElementById("starOutlookSummary");
  if(!root)return;
  let snapshot=null,rankSnapshot=null,rankKey="",rankRows=[];
  // Show the selected day's best available conditions, including low scores,
  // so users can compare the forecast with observations on that day.
  function photoPicks(now,selected){
    if(!Array.isArray(snapshot?.days)||!freshStarOutlook(snapshot,now)||!snapshot.days.includes(selected))return [];
    const best=[null,null];
    const start=Date.parse(selected+"T00:00:00+08:00");
    if(!Number.isFinite(start))return [];
    for(const spot of TAIWAN_SPOTS){
      const point=snapshot.points?.[spot.lat+"_"+spot.lon];
      for(const [i,sample] of (point?.periods??[]).entries()){
        if(snapshot.days[Math.floor(i/2)]!==selected)continue;
        // A day's earlier periods remain visible for same-day comparison.
        const a=assessOutlookPeriod(sample,selected,Math.min(now,start));
        if(a.reason||a.min===null)continue;
        for(const [j,score] of [a.fire,a.sea].entries()){
          if(!Number.isFinite(score))continue;
          if(!best[j]||score>best[j].score)best[j]={spot,date:selected,min:a.min,score};
        }
      }
    }
    return best;
  }
  function goTo(spot,date,min){
    readTab("map");
    planner.selectTime(date,min);
    aimMap();
    setLocation(spot.lat,spot.lon,spot.elev,spot.az??null,spot.name,true);
  }
  function recommendation(label,spot,date,min,score,extra=""){
    const button=document.createElement("button");button.type="button";button.className="readerBtn";
    button.textContent=label+" · "+spot.name.split(/[（(]/)[0].trim()+" · "+date.slice(5)+" "+fmtMinToHHMM(min)+
      (score==null?"":" · 條件分 "+score)+extra;
    button.onclick=()=>goTo(spot,date,min);
    return button;
  }
  function render(){
    const expanded=!!root.querySelector?.('details[data-star-more]')?.open;
    const date=planner.date,now=Date.now();
    const valid=snapshot&&freshStarOutlook(snapshot);
    // Reuse rankings between hourly forecast sample boundaries.
    const key=[date,Boolean(valid),valid?Math.ceil(now/3600000):""].join("/");
    if(rankSnapshot!==snapshot||rankKey!==key){
      rankRows=valid?findStarRecommendations(TAIWAN_SPOTS,snapshot,date,now,(spot,t)=>{
        const m=getMoonPosition(spot.lat,spot.lon,t);
        return {sun:getSunPosition(spot.lat,spot.lon,t).alt,moon:m.alt,illum:m.illum};
      }):[];
      rankSnapshot=snapshot;rankKey=key;
    }
    const rows=rankRows,picks=photoPicks(now,date);
    root.replaceChildren();
    if(!picks.some(Boolean)&&!rows.length){root.hidden=true;return}
    root.hidden=false;
    for(const [i,label] of ["火燒雲","雲海"].entries()){
      const pick=picks[i];if(pick)root.append(recommendation(label,pick.spot,pick.date,pick.min,pick.score));
    }
    if(rows.length){
      const heading=document.createElement("strong");heading.textContent="觀星";root.append(heading);
      let more=null;
      if(rows.length>1){
        more=document.createElement("details");more.dataset.starMore="";more.open=expanded;
        const label=document.createElement("summary");label.textContent="其他觀星候選（"+(rows.length-1)+"）";more.append(label);
      }
      rows.forEach(({spot,win,date},i)=>{
        const button=recommendation("觀星",spot,date,Number(win.start.slice(11,13))*60+Number(win.start.slice(14,16)),null,
          " · "+win.start.slice(11)+"–"+win.end.slice(11)+(win.end.slice(0,10)!==date?"（隔日）":"")+" · 雲 "+win.cloud+"% · 雨 "+win.rain+"%");
        (i&&more?more:root).append(button);
      });
      if(more)root.append(more);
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
