const parkingCache=new Map();let parkingPending=null,parkingError=null,parkingCooldown=0;
function renderParkingPanel(){
  if(!rd("parkingPanel")?.open)return;
  const out=rd("parkingResults"),status=rd("parkingStatus"),value=parkingCache.get(PARKING_CATALOG),now=Date.now();
  // Preserve focus while refreshing visible status.
  const focused=out.contains(document.activeElement)?document.activeElement.dataset.park:null;
  out.replaceChildren();rd("parkingControls").hidden=!privateMode;
  const disabled=!privateMode||!!parkingPending||!isBrowserOnline||now<parkingCooldown;
  rd("parkingLoad").disabled=disabled;
  if(!privateMode){status.textContent="公開版未查詢 TDX；請查景區主管機關的停車公告。";return}
  status.textContent=parkingPending?"查詢 TDX…":now<parkingCooldown?"TDX 查詢限制；請稍後手動更新。":parkingError||(!isBrowserOnline?"離線；僅顯示有效暫存。":"手動查詢，不會自動更新。");
  if(!parkingValid(value,PARKING_CATALOG,now)){if(value)out.textContent="停車場名錄已過期或無效。";return}
  const make=(tag,x)=>{const e=document.createElement(tag);e.textContent=x;return e};
  const rows=parkingNearby(value.rows,planner.spot);
  out.append(make("p","來源 "+value.authority+" · 更新 "+twStamp(value.sourceUpdated)+" · 取得 "+twStamp(value.received)));
  out.append(make("p","機位 "+planner.spot.label+" · 5 km 直線範圍 "+rows.length+" 筆，最多顯示 8 筆；名錄 "+value.rows.length+" 筆"+(value.limited?" · 回傳可能不完整":"")+(value.omitted?" · "+value.omitted+" 筆無有效識別或座標":"")));
  if(!rows.length){out.append(make("p","本次名錄沒有附近候選；不代表當地沒有停車場。"));return}
  for(const r of rows.slice(0,8)){
    const entry=document.createElement("div");entry.className="road-entry";
    entry.append(make("strong",r.name+" · 直線 "+r.km.toFixed(2)+" km"),make("div",r.address||"地址未提供"));
    if(r.registration)entry.append(make("div","登記資料："+r.registration));
    entry.append(make("div","收費："+(r.fare||"未提供")),make("div","車輛限制："+(r.restriction||"未提供")));
    if(r.overnight===0||r.overnight===1)entry.append(make("div","來源標記："+(r.overnight===1?"可過夜（仍須確認開放時間）":"不可過夜")));
    const live=parkingCache.get("parking/live/Tourism/"+r.id);
    entry.append(make("div",parkingLiveLabel(live,r.id,now)));
    if(parkingValid(live,"parking/live/Tourism/"+r.id,now)&&parkingAge(live.rows[0]?.collected,now,300000))entry.append(make("small","車位回報 "+twStamp(live.rows[0].collected)));
    if(r.live===1){
      const b=make("button","查詢小客車空位");b.className="readerBtn";b.type="button";b.dataset.park=r.id;b.disabled=disabled;b.addEventListener("click",()=>requestParking(r.id));entry.append(b);
    }else entry.append(make("small",r.live===0?"來源標記未提供即時車位":"即時車位支援未確認"));
    out.append(entry);
  }
  if(focused&&!disabled)[...out.querySelectorAll("button")].find(b=>b.dataset.park===focused)?.focus();
}
async function loadParking(kind){
  if(!privateMode||parkingPending||!isBrowserOnline||Date.now()<parkingCooldown)return;
  if(parkingValid(parkingCache.get(kind),kind)){renderParkingPanel();return}
  parkingPending=kind;parkingError=null;renderParkingPanel();
  try{
    const r=await fetch("/api/tdx/"+kind,{method:"GET",headers:{Accept:"application/json"},credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(18000)});
    if(r.status===429){parkingCooldown=retryDeadline(r);throw Error("TDX 查詢限制")}
    if(r.status===503)throw Error("停車私人後端尚未啟用或暫不可用");
    if(!r.ok)throw Error("無法驗證停車資料（HTTP "+r.status+"）");
    const v=await r.json();if(!parkingValid(v,kind))throw Error("停車來源、格式或時效不符");
    for(const [key,old] of parkingCache)if(!parkingValid(old,key))parkingCache.delete(key);
    parkingCache.set(kind,v);
  }catch(e){parkingError=e.message||"查詢失敗"}finally{parkingPending=null;renderParkingPanel()}
}
function loadParkingCatalog(){return loadParking(PARKING_CATALOG)}
function requestParking(id){
  const v=parkingCache.get(PARKING_CATALOG);
  if(!parkingValid(v,PARKING_CATALOG)||!parkingNearby(v.rows,planner.spot).slice(0,8).some(r=>r.id===id&&r.live===1))return;
  return loadParking("parking/live/Tourism/"+id);
}
setInterval(()=>{if(!document.hidden&&document.body.dataset.view==="weather"&&rd("parkingPanel")?.open)renderParkingPanel()},15000);
