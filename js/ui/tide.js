// On-demand only: one all-Taiwan dataset, shared for all spots and dates.
let tideCache=null,tideLoading=false,tideError="",tideEpoch=0,tideSelected="";
const TIDE_CACHE_MS=6*3600000;
function resetTideForecast(){
  tideEpoch++;tideCache=null;tideLoading=false;tideError="";tideSelected="";
  renderTidePanel();
}
function tideCacheFresh(now=Date.now()){
  return tideCache&&now>=tideCache.received&&now-tideCache.received<TIDE_CACHE_MS;
}
async function loadTideForecast(){
  if(tideLoading)return;
  if(!cwaAvailable()){tideError="尚未設定 CWA 授權碼，請由右上角設定。";renderTidePanel();return}
  if(tideCacheFresh()){renderTidePanel();return}
  if(Number.isFinite(planner.spot.elev)&&planner.spot.elev>100){renderTidePanel();return}
  tideLoading=true;tideError="";
  const epoch=tideEpoch;
  renderTidePanel();
  try {
    const locations=await fetchCwaDataset(TIDE_DATASET);
    if(epoch===tideEpoch)tideCache={locations,received:Date.now()};
  } catch(error) {
    if(epoch===tideEpoch)tideError=error.message||"潮汐資料暫無法取得";
  } finally {
    if(epoch===tideEpoch){tideLoading=false;renderTidePanel()}
  }
}
function selectTideLocation(value){tideSelected=value;renderTidePanel()}
function renderTidePanel(){
  const panel=document.getElementById("tidePanel");
  if(!panel)return;
  const status=document.getElementById("tideStatus"), station=document.getElementById("tideStation");
  const result=document.getElementById("tideResults"),datum=document.getElementById("tideDatum"),
    controls=document.getElementById("tideControls"),button=document.getElementById("tideLoad");
  if(!panel.open)return;
  result.replaceChildren();controls.hidden=true;
  button.disabled=tideLoading;
  button.textContent=tideLoading?"載入中…":tideCacheFresh()?"已載入（6 小時快取）":"載入／更新潮汐";
  if(tideLoading){status.textContent="正在取得 CWA 潮汐預報";return}
  if(!cwaAvailable()){status.textContent="需先設定 CWA 授權碼；未發送查詢。";return}
  if(Number.isFinite(planner.spot.elev)&&planner.spot.elev>100){
    status.textContent="目前為較高海拔機位，未套用潮汐；請切換至海岸機位。";return;
  }
  if(!tideCacheFresh()){
    status.textContent=tideError?"CWA 潮汐暫不可用："+tideError:tideCache?"潮汐快取已過期，請更新。":"按下載入取得官方滿潮與乾潮預報。";
    return;
  }
  const candidates=tideNearbyLocations(tideCache.locations,planner.spot);
  if(!candidates.length){
    status.textContent="目前機位沒有足夠鄰近或適合的潮汐代表點；請切換海岸機位。未套用遠方潮位。";
    return;
  }
  if(!candidates.some(x=>x.id===tideSelected))tideSelected=candidates[0].id;
  station.replaceChildren(...candidates.map(x=>new Option(x.name+" · "+x.distance.toFixed(1)+" km",x.id)));
  station.value=tideSelected;controls.hidden=false;
  const location=candidates.find(x=>x.id===tideSelected),events=tideEventsOnDate(location,planner.date);
  const datumKey=Object.hasOwn(TIDE_DATUMS,datum.value)?datum.value:"msl";
  status.textContent="CWA F-A0021-001 · 取得於 "+twStamp(tideCache.received)+"（台灣時間）";
  const make=(tag,text,cls)=>{const el=document.createElement(tag);el.textContent=text;if(cls)el.className=cls;return el};
  result.append(make("div",planner.date+"｜"+location.name+"（距機位 "+location.distance.toFixed(1)+" km）","readMeta"));
  if(!Number.isFinite(planner.spot.elev))result.append(make("div","機位海拔未知，請核對同一岸段。","readMeta"));
  if(!events.length){result.append(make("p","該日無有效官方滿乾潮事件，無法提供潮高。"));return}
  const ranges=[...new Set(events.map(x=>x.range).filter(Boolean))];
  result.append(make("div","潮差："+(ranges.length===1?ranges[0]:"暫無資料")+" · 相對"+TIDE_DATUMS[datumKey],"readMeta"));
  for(const e of events){
    const row=make("div","","readPair");
    row.append(make("span",e.clock+"　"+e.kind),make("b",tideHeightText(e,datumKey)));
    result.append(row);
  }
  const nearest=tideClosestEvent(events,planner.minutes);
  if(nearest&&Math.abs(nearest.diff)<=60)
    result.append(make("div","所選時間與 "+nearest.event.clock+" "+nearest.event.kind+" 相差 "+Math.abs(nearest.diff)+" 分鐘；不是所選時刻的潮高。","readMeta"));
  const sun=ensureDailyAstroCache(planner.date).sunRS;
  for(const [label,event] of [["日出",sun?.rise],["日落",sun?.set]]){
    if(!event||!Number.isFinite(event.min))continue;
    const closest=tideClosestEvent(events,event.min);
    if(closest&&Math.abs(closest.diff)<=120)
      result.append(make("div",label+" "+event.time+" 與 "+closest.event.clock+" "+closest.event.kind+" 相差 "+Math.abs(closest.diff)+" 分鐘","readMeta"));
  }
}
