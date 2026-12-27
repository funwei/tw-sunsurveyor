// Read the shared forecast snapshot only. Never trigger a multi-point weather API request.
(() => {
  const root=document.getElementById("starOutlookSummary");
  if(!root)return;
  let snapshot=null;
  function render(){
    root.replaceChildren();
    const date=planner.date,now=Date.now();
    const valid=snapshot&&freshStarOutlook(snapshot);
    const rows=[];
    if(valid)for(const spot of TAIWAN_SPOTS){
      const p=snapshot.points?.[compareSpotKey(spot)];
      const samples=p?.nights?.[date]?.filter(x=>Date.parse(x.stamp+"+08:00")>=now);
      const win=assessStarNight(samples,t=>{const m=getMoonPosition(spot.lat,spot.lon,t);return {sun:getSunPosition(spot.lat,spot.lon,t).alt,moon:m.alt,illum:m.illum}});
      if(win)rows.push({spot,win});
    }
    rows.sort((a,b)=>b.win.hours-a.win.hours||a.win.cloud-b.win.cloud||a.win.rain-b.win.rain);
    const text=document.createElement("p");
    text.textContent=rows.length?"全台觀星候選 · "+rows[0].spot.name+" · 平均總雲量 "+rows[0].win.cloud+"% · "+(rows[0].win.moon==="below"?"月亮在地平線下":"弱月光風險"):
      valid&&snapshot.days?.includes(date)?"目前沒有符合低雲量與無月光門檻的候選，或夜間資料尚未更新。":"全台觀星預報尚未取得。";
    root.append(text);
    const b=document.createElement("button");b.type="button";b.className="readerBtn";b.textContent="查看全台觀星地圖";
    b.onclick=()=>window.openStarOutlook?.();root.append(b);
  }
  let lastAttempt=0,inFlight=false;
  async function refresh(){
    if(document.hidden||inFlight||Date.now()-lastAttempt<15*60000)return;
    lastAttempt=Date.now();inFlight=true;
    try{
      // Actions commits made with GITHUB_TOKEN do not rebuild branch-based Pages.
      // Read the public repository snapshot when the Pages copy is absent or stale.
      for(const url of ["./data/star-outlook.json","https://raw.githubusercontent.com/funwei/tw-sunsurveyor/main/data/star-outlook.json"]){
        try{
          const response=await fetch(url,{cache:"no-cache",signal:AbortSignal.timeout(12000),referrerPolicy:"no-referrer"});
          const data=response.ok?await response.json():null;
          if(!freshStarOutlook(data))continue;
          snapshot=data;window.starOutlookSnapshot=data;
          window.dispatchEvent(new CustomEvent("star-outlook-loaded",{detail:data}));
          break;
        }catch{}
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
