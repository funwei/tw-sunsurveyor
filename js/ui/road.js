// Optional private same-origin manual requests; public is an official-source link.
const roadCache=new Map();let roadPending=null,roadError=null,roadCooldown=0;
function renderRoadPanel(){
  if(!rd("roadPanel")?.open)return;
  const kind=rd("roadKind").value,out=rd("roadResults"),status=rd("roadStatus");
  out.replaceChildren();rd("roadControls").hidden=!privateMode;
  rd("roadLoad").disabled=!privateMode||!!roadPending||!isBrowserOnline||Date.now()<roadCooldown||!roadKinds.has(kind);
  if(!privateMode){status.textContent="公開版請查官方國道1968、省道168；未查詢 TDX。";return}
  const value=roadCache.get(kind);
  status.textContent=roadPending?"正在手動查詢 TDX…":Date.now()<roadCooldown?"TDX 查詢限制，請稍後手動更新。":
    roadError?.kind===kind?roadError.message:!isBrowserOnline?"離線；僅提供有效暫存。":"按需查詢，不會自動更新。";
  if(!roadResultValid(value,kind)){
    if(value)out.textContent="暫存或來源資料已過期；請改查官方網站，勿據此判斷道路通行。";
    return;
  }
  const make=(tag,x)=>{const e=document.createElement(tag);e.textContent=x;return e};
  const planned=kind==="road/planned/Highway",query=rd("roadFilter").value;
  const rows=value.rows.filter(r=>roadMatches(r,query));
  out.append(make("p","來源 "+value.authority+" · 發布／更新 "+twStamp(value.sourceUpdated)+" · 取得 "+twStamp(value.received)));
  out.append(make("p","本次回傳 "+value.rows.length+" 筆 · 符合篩選 "+rows.length+" 筆"+(value.limited?" · 回傳可能不完整，請查官方全量公告":"")));
  if(!rows.length){out.append(make("p","本次資料未列出符合事件，不代表路線無事故、無管制或可以通行。"));return}
  for(const r of rows){
    const e=document.createElement("div");e.className="road-entry";
    const danger=r.severity===2||r.regulations?.includes(1);
    e.append(make("strong",(danger?"注意｜":"")+r.title),make("div",roadTypeLabel(r.type)+(roadSubLabel(r.subtype)?" · "+roadSubLabel(r.subtype):"")));
    e.append(make("div",["道路 "+(r.road||"未提供"),r.direction,r.startKM||r.endKM?"里程 "+(r.startKM??"—")+"–"+(r.endKM??"—"):null,r.start||r.endSection?(r.start??"—")+" → "+(r.endSection??"—"):null,r.interchange,r.other].filter(Boolean).join(" · ")));
    e.append(make("div","影響："+roadSeverityLabel(r.severity)+" · 管制："+(r.regulations?.length?r.regulations.map(roadRegLabel).join("、"):"未提供")));
    e.append(make("div",roadStatusLabel(r,planned)));
    e.append(make("div","事件 "+(r.begin===null?"未提供":twStamp(r.begin))+" ～ "+(r.end===null?"未提供":twStamp(r.end))));
    if(r.published!==null||r.updated!==null)e.append(make("div","發布 "+(r.published===null?"未提供":twStamp(r.published))+" · 更新 "+(r.updated===null?"未提供":twStamp(r.updated))));
    if(planned&&(r.plannedStart||r.plannedEnd||r.plannedDates.length||r.plannedDays.length))e.append(make("div","預告時段原始資料："+[r.plannedStart??"—",r.plannedEnd??"—",r.plannedDates.join("、")].join(" ")+"（另有週期條件，請查原公告）"));
    if(!planned&&(r.durationStart!==null||r.durationEnd!==null))e.append(make("div","交管期間 "+(r.durationStart===null?"未提供":twStamp(r.durationStart))+" ～ "+(r.durationEnd===null?"未提供":twStamp(r.durationEnd))));
    e.append(make("p",r.description||"事件說明未提供或超出顯示限制；請查原公告。"));if(r.impact)e.append(make("div","影響說明："+r.impact));if(r.lanes)e.append(make("div","受阻車道："+r.lanes));
    if(r.detour)e.append(make("div","官方替代道路描述："+r.detour));if(r.source)e.append(make("small","通報："+r.source));
    out.append(e);
  }
}
async function loadRoadEvents(){
  const kind=rd("roadKind").value;
  if(!privateMode||roadPending||!isBrowserOnline||Date.now()<roadCooldown||!roadKinds.has(kind))return;
  if(roadResultValid(roadCache.get(kind),kind)){renderRoadPanel();return}
  roadPending=kind;roadError=null;renderRoadPanel();
  try{
    const r=await fetch("/api/tdx/"+kind,{method:"GET",headers:{Accept:"application/json"},credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(18000)});
    if(r.status===429){roadCooldown=retryDeadline(r);throw Error("TDX 查詢限制")}
    if(r.status===503)throw Error("道路事件私人後端尚未啟用或暫不可用");
    if(!r.ok)throw Error("無法驗證道路事件（HTTP "+r.status+"）");
    const value=await r.json();if(!roadResultValid(value,kind))throw Error("道路事件來源、格式或時效不符");
    roadCache.set(kind,value);
  }catch(e){roadError={kind,message:e.message||"查詢失敗"}}
  finally{roadPending=null;renderRoadPanel()}
}
setInterval(()=>{if(!document.hidden&&document.body.dataset.view==="weather"&&rd("roadPanel")?.open)renderRoadPanel()},15000);
