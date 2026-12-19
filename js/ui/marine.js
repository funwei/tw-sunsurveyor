// On demand only. Use the existing CWA quota, shared request gate and cache.
let marineCache=null,marineError="",marineLoading=false,marineEpoch=0,marineSelected="";
function resetMarineForecast(){
  marineEpoch++;marineCache=null;marineError="";marineLoading=false;marineSelected="";
  renderMarinePanel();
}
async function loadMarineForecast(){
  if(marineLoading)return;
  if(!cwaAvailable()||!isBrowserOnline||Number.isFinite(planner.spot.elev)&&planner.spot.elev>100){renderMarinePanel();return;}
  if(marineCacheFresh(marineCache)){renderMarinePanel();return}
  marineLoading=true;marineError="";
  const epoch=marineEpoch;
  renderMarinePanel();
  try{
    const locations=await fetchCwaDataset(MARINE_DATASET);
    if(epoch===marineEpoch)marineCache={locations,received:Date.now()};
  }catch(error){
    if(epoch===marineEpoch)marineError=error.message||"海象預報暫不可用";
  }finally{
    if(epoch===marineEpoch){marineLoading=false;renderMarinePanel()}
  }
}
function selectMarineLocation(value){marineSelected=value;renderMarinePanel()}
function renderMarinePanel(){
  const panel=document.getElementById("marinePanel");
  if(!panel?.open)return;
  const status=rd("marineStatus"),out=rd("marineResults"),station=rd("marineStation"),controls=rd("marineControls"),load=rd("marineLoad");
  const fresh=marineCacheFresh(marineCache);
  out.replaceChildren();controls.hidden=true;
  load.disabled=marineLoading||!isBrowserOnline||Number.isFinite(planner.spot.elev)&&planner.spot.elev>100;
  load.textContent=marineLoading?"載入中…":fresh?"已載入（6 小時內共用快取）":"載入／更新海象";
  if(marineLoading){status.textContent="正在取得沿海預報";return}
  if(!cwaAvailable()){status.textContent="需先設定 CWA 授權碼；未發送查詢。";return}
  if(Number.isFinite(planner.spot.elev)&&planner.spot.elev>100){status.textContent="較高海拔機位不套用海象。";return}
  if(!fresh){status.textContent=!isBrowserOnline?"離線，無有效海象快取。":marineError?"CWA 海象暫不可用："+marineError:marineCache?"海象快取過期，請更新。":"按載入取得官方沿海風浪預報。";return}
  const now=Date.now();
  const candidates=tideNearbyLocations(marineCache.locations.filter(x=>x.issue===null||now-x.issue<=2*MARINE_TTL),planner.spot);
  if(!candidates.length){status.textContent="目前機位無足夠鄰近海象代表點；請切換至海岸機位。";return}
  if(!candidates.some(x=>x.id===marineSelected))marineSelected=candidates[0].id;
  station.replaceChildren(...candidates.map(x=>new Option(x.name+" · "+x.distance.toFixed(1)+" km",x.id)));
  station.value=marineSelected;controls.hidden=false;
  const location=candidates.find(x=>x.id===marineSelected);
  status.textContent=(isBrowserOnline?"":"離線快取 · ")+"CWA F-D0047-095 · 取得於 "+twStamp(marineCache.received)+"｜模式發布 "+(location.issue===null?"未提供，待確認":twStamp(location.issue)+(now-location.issue>MARINE_TTL?"（逾6小時，可能延遲）":""));
  const make=(tag,text,cls)=>{const el=document.createElement(tag);if(cls)el.className=cls;el.textContent=text;return el};
  out.append(make("div",location.name+" · 距機位 "+location.distance.toFixed(1)+" km｜請核對同岸段","readMeta"));
  const samples=marineSamplesOnDate(location,planner.date,now),choice=marineNearestSample(samples,planner.date,planner.minutes);
  if(!choice){out.append(make("p","所選時段無相距 90 分鐘內的有效官方三小時預報點；不插值、不套用遠方時段。"));return}
  const row=choice.row;
  out.append(make("div",row.date+" "+row.clock+"（台灣時間）｜距所選時間 "+choice.diff+" 分鐘"+(row.stamp<now?" · 預報時刻已過":""),"readMeta"));
  for(const [label,k,unit] of [["浪高","height"," m"],["浪週期","period"," 秒"],["浪向（官方8方位）","waveDirection",""],["風速","wind"," m/s"],["風向（官方8方位）","windDirection",""]]){
    const pair=make("div","","readPair");
    pair.append(make("span",label),make("b",marineText(row,k,unit)));out.append(pair);
  }
}
