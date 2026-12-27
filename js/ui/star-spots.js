(() => {
  const root=document.getElementById("astroNight");
  if(!root)return;
  const details=document.createElement("details");
  details.className="readCard";
  const summary=document.createElement("summary");summary.textContent="觀星候選機位（依距離）";
  const list=document.createElement("div");
  details.append(summary,list);root.before(details);
  details.addEventListener("toggle",()=>{
    if(!details.open)return;
    list.replaceChildren();
    const note=document.createElement("p");note.className="readMeta";
    note.textContent="依目前機位距離列出有銀河／星空標記的地點。尚未驗證當晚雲量、光害與道路狀況。";list.append(note);
    for(const {spot,km} of starSpotCandidates(TAIWAN_SPOTS,planner.spot)){
      const b=document.createElement("button");b.type="button";b.className="btn-tool";
      b.style.cssText="display:block;width:100%;text-align:left;margin:6px 0";
      b.textContent=spot.name+" · 直線 "+km.toFixed(1)+" km";
      b.onclick=()=>{details.open=false;setLocation(spot.lat,spot.lon,spot.elev??null,spot.az??null,spot.name,true)};
      list.append(b);
    }
    if(list.children.length===1){const p=document.createElement("p");p.textContent="目前沒有候選機位。";list.append(p)}
  });
})();
