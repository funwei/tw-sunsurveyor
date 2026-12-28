// Read the shared forecast snapshot only. Never trigger a multi-point weather API request.
(() => {
  const root=document.getElementById("starOutlookSummary");
  if(!root)return;
  let snapshot=null;
  function render(){
    root.replaceChildren();
    const date=planner.date,now=Date.now();
    const valid=snapshot&&freshStarOutlook(snapshot);
    const rows=valid?findStarRecommendations(TAIWAN_SPOTS,snapshot,date,now,(spot,t)=>{
      const m=getMoonPosition(spot.lat,spot.lon,t);
      return {sun:getSunPosition(spot.lat,spot.lon,t).alt,moon:m.alt,illum:m.illum};
    }):[];
    const roots=[root,document.getElementById("photoStarOutlookSummary")].filter(Boolean);
    for(const panel of roots){
      if(panel!==root)panel.replaceChildren();
      const heading=document.createElement("strong");heading.textContent="全台近期一般觀星建議";panel.append(heading);
      if(rows.length)for(const {spot,win,date} of rows){
        const item=document.createElement("p");
        const title=document.createElement("strong");
        title.textContent="一般觀星候選｜"+spot.name;
        const detail=document.createElement("span");
        detail.textContent=" · "+date+" "+win.start.slice(11)+"–"+
          (win.end.slice(0,10)!==date?win.end.slice(0,10)+" ":"")+win.end.slice(11)+"（逐時預報取樣）"+
          " · 平均總雲量 "+win.cloud+"% · 最高雨率 "+win.rain+"% · "+
          (win.moon==="below"?"取樣時月亮在地平線下":"可能有弱月光影響")+
          " · 光害未納入，銀心是否可拍需另查";
        item.append(title,detail);
        panel.append(item);
      }
      else{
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
