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
  if(!isBrowserOnline||Number.isFinite(planner.spot.elev)&&planner.spot.elev>100){renderTidePanel();return}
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
  button.disabled=tideLoading||!isBrowserOnline||Number.isFinite(planner.spot.elev)&&planner.spot.elev>100;
  button.textContent=tideLoading?"載入中…":tideCacheFresh()?"已載入（6 小時快取）":"載入／更新潮汐";
  if(tideLoading){status.textContent="正在取得 CWA 潮汐預報";return}
  if(!cwaAvailable()){status.textContent="需先設定 CWA 授權碼；未發送查詢。";return}
  if(Number.isFinite(planner.spot.elev)&&planner.spot.elev>100){
    status.textContent="目前為較高海拔機位，未套用潮汐；請切換至海岸機位。";return;
  }
  if(!tideCacheFresh()){
    status.textContent=!isBrowserOnline?"離線，無有效潮汐快取。":tideError?"CWA 潮汐暫不可用："+tideError:tideCache?"潮汐快取已過期，請更新。":"按下載入取得官方滿潮與乾潮預報。";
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
  status.textContent=(isBrowserOnline?"":"離線快取 · ")+"CWA F-A0021-001 · 取得於 "+twStamp(tideCache.received)+"（台灣時間）";
  const make=(tag,text,cls)=>{const el=document.createElement(tag);el.textContent=text;if(cls)el.className=cls;return el};
  result.append(make("div",planner.date+"｜"+location.name+"（距機位 "+location.distance.toFixed(1)+" km）","readMeta"));
  if(!Number.isFinite(planner.spot.elev))result.append(make("div","機位海拔未知，請核對同一岸段。","readMeta"));
  if(!events.length)result.append(make("p","該日無有效官方滿乾潮事件，無法提供該日潮高。"));
  const ranges=[...new Set(events.map(x=>x.range).filter(Boolean))];
  if(events.length)result.append(make("div","潮差："+(ranges.length===1?ranges[0]:"暫無資料")+" · 相對"+TIDE_DATUMS[datumKey],"readMeta"));
  for(const e of events){
    const row=make("div","","readPair");
    row.append(make("span",e.clock+"　"+e.kind),make("b",tideHeightText(e,datumKey)));
    result.append(row);
  }
  const matchText=match=>{
    const e=match.event,delta=match.diff;
    return (e.date===planner.date?"":e.date.slice(5)+" ")+e.clock+" "+e.kind+
      "（"+(delta===0?"同一時刻":(delta<0?"之前":"之後")+"約 "+Math.abs(Math.round(delta))+" 分鐘")+"）";
  };
  const nearest=tideClosestEventAtDate(location,planner.date,planner.minutes,60);
  if(nearest)result.append(make("div","所選時間鄰近 "+matchText(nearest)+"；不是所選時刻的潮高。","readMeta"));
  const {sunRS,moonRS}=ensureDailyAstroCache(planner.date);
  result.append(make("strong","日月升落與潮汐（前後 2 小時）"));
  result.append(make("p","日月升落為幾何概算（3 分鐘步進，未計山海地形）；只比對已知的官方滿乾潮事件。","readMeta"));
  for(const item of tideAstronomyMatches(location,planner.date,sunRS,moonRS)){
    const label=item.label+(item.clock?" "+item.clock:"：當日無有效升落時刻");
    result.append(make("div",label+(item.clock?"｜"+(item.match?matchText(item.match):"前後 2 小時內無已知事件"):""),"readMeta"));
  }
}
