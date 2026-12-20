// Private-only optional TDX relay, same origin; no browser credentials or automatic calls.
const railCache=new Map();
let railPending=null,railError=null,railCooldown=0;
function railSelection(){
  const date=rd("railDate").value,no=rd("railTrainNo").value.trim();
  return {date,no};
}
function renderRailPanel(){
  const panel=rd("railPanel");
  if(!panel?.open)return;
  const dateInput=rd("railDate"),today=railToday(),kindMax=railToday(Date.now()+6*RAIL_DAY);
  dateInput.min=today;dateInput.max=kindMax;
  if(!dateInput.value)dateInput.value=railDateValid(planner.date)?planner.date:today;
  const {date,no}=railSelection(),valid=railDateValid(date)&&railTrainValid(no);
  renderRailSection();renderRailLightPanel();
  const controls=rd("railControls"),select=rd("railTrainNo");
  controls.hidden=!privateMode;dateInput.disabled=!privateMode;select.disabled=!privateMode;
  const status=rd("railStatus"),out=rd("railResults"),liveOut=rd("railLiveResult");
  out.replaceChildren();liveOut.replaceChildren();
  rd("railScheduleLoad").disabled=!privateMode||!valid||!!railPending||!!afrPending||!isBrowserOnline||Date.now()<railCooldown;
  rd("railLiveLoad").disabled=rd("railScheduleLoad").disabled||date!==today;
  if(!privateMode){status.textContent="TDX 車次查詢需私人後端；公開版可直接開臺鐵官方網站。";return}
  if(!valid){status.textContent="請選今天起七天內日期並輸入1–6位數字車次。";return}
  const make=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;return e};
  const scheduleKey="timetable/"+date+"/"+no,liveKey="live/"+today+"/"+no;
  const schedule=railCache.get(scheduleKey),live=railCache.get(liveKey);
  status.textContent=railPending?"正在手動查詢 TDX…":Date.now()<railCooldown?"已達 TDX 查詢限制，請稍後手動查詢。":
    !isBrowserOnline?"離線；只有有效暫存可顯示。":railError&&[scheduleKey,liveKey].includes(railError.key)?railError.text:"按按鈕查詢；不會自動抓取。";
  if(railResultValid(schedule,"timetable",no,date)){
    out.append(make("strong","表定時刻（營運日 "+date+"）"),make("div","來源發布 "+twStamp(schedule.sourceUpdated)+" · 取得 "+twStamp(schedule.received)));
    const row=schedule.rows[0];
    if(!row)out.append(make("p","此查詢無車次資料；不代表停駛，請核對臺鐵公告。"));
    else{
      out.append(make("div",no+" 次"+(row.type?" · "+row.type:"")+"｜"+(row.start||"起站未提供")+" → "+(row.end||"迄站未提供")));
      out.append(make("div",(row.extra===1?"官方標記加班車 · ":"")+(row.suspended===1?"官方標記停駛，勿據此安排出發":row.suspended===0?"未標記停駛，不代表即時正常":"停駛狀態未提供")));
      if(row.note)out.append(make("p","官方備註："+row.note));
      if(row.overnight||railHasClockRollover(row.stops))out.append(make("p","含跨日線索；以下保留原始時鐘值，請核對實際日期。"));
      const table=document.createElement("table");table.setAttribute("aria-label","臺鐵表定停靠站");
      const header=document.createElement("tr");
      for(const label of ["車站","到","離","狀態"]){const cell=make("th",label);cell.scope="col";header.append(cell)}
      const head=document.createElement("thead"),body=document.createElement("tbody");head.append(header);table.append(head,body);
      for(const s of row.stops){
        const tr=document.createElement("tr");
        for(const value of [s.name||s.id,s.arrival??"—",s.departure??"—",s.suspended===1?"停駛":s.suspended===0?"—":"未知"])tr.append(make("td",value));
        body.append(tr);
      }
      out.append(table);
    }
  }else if(schedule)out.append(make("p","表定資料過期；請手動更新，不顯示舊時刻。"));
  if(date!==today){liveOut.textContent="非今日不提供即時動態。";return}
  if(railResultValid(live,"live",no,date)){
    liveOut.append(make("strong","最新車站回報（非 GPS）"),make("div","來源發布 "+twStamp(live.sourceUpdated)+" · 取得 "+twStamp(live.received)));
    const row=live.rows[0];
    if(!row)liveOut.append(make("p","目前沒有該車次動態；不表示列車停駛。"));
    else{
      liveOut.append(make("div",no+" 次 · "+(row.station||row.stationId)+" · 回報 "+twStamp(row.updated)));
      const delay=Number.isInteger(row.delay)?row.delay+" 分鐘":"未提供";
      liveOut.append(make("div","官方延誤 "+delay));
    }
  }else if(live)liveOut.textContent="動態暫存逾30秒或事件過期；請手動更新。";
}
async function requestRail(kind){
  if(!privateMode||railPending||afrPending||!isBrowserOnline||Date.now()<railCooldown||!["timetable","live"].includes(kind))return;
  const {date,no}=railSelection(),today=railToday();
  if(!railDateValid(date)||!railTrainValid(no)||kind==="live"&&date!==today){renderRailPanel();return}
  const key=kind+"/"+date+"/"+no;
  if(railResultValid(railCache.get(key),kind,no,date)){renderRailPanel();return}
  railPending=key;railError=null;renderRailPanel();renderAfrPanel();
  try{
    const response=await fetch("/api/tdx/rail/"+(kind==="live"?"live/"+no:"timetable/"+date+"/"+no),{
      method:"GET",headers:{Accept:"application/json"},credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(18000)
    });
    if(response.status===429){railCooldown=retryDeadline(response);throw Error("TDX 額度或速率限制")}
    if(response.status===503)throw Error("TDX 鐵道私人後端尚未啟用或暫不可用");
    if(!response.ok)throw Error("TDX 資料未能驗證（HTTP "+response.status+"）");
    const payload=await response.json();
    if(!railResultValid(payload,kind,no,date))throw Error("TDX 資料日期、車次、格式或時效不符");
    railCache.set(key,payload);
    while(railCache.size>8)railCache.delete(railCache.keys().next().value);
  }catch(e){railError={key,text:e.message||"查詢失敗"}}
  finally{railPending=null;renderRailPanel();renderAfrPanel()}
}

setInterval(()=>{if(!document.hidden&&document.body.dataset.view==="photo"&&rd("railPanel")?.open)renderRailPanel()},10000);

// Independent manual general-timetable query; never interpreted as date/live.
const afrCache=new Map();
let afrPending=null,afrError=null;
function renderAfrPanel(){
  if(!rd("afrPanel")?.open)return;
  const no=rd("afrTrainNo").value.trim(),status=rd("afrStatus"),out=rd("afrResults");
  rd("afrControls").hidden=!privateMode;
  rd("afrLoad").disabled=!privateMode||!railTrainValid(no)||!!afrPending||!!railPending||!isBrowserOnline||Date.now()<railCooldown;
  out.replaceChildren();
  if(!privateMode){status.textContent="公開版未查詢 TDX；請開林鐵官方時刻表。";return}
  status.textContent=afrPending?"查詢定期班表中…":Date.now()<railCooldown?"已達 TDX 查詢限制。":
    !isBrowserOnline?"離線，只顯示有效暫存。":afrError?.no===no?afrError.text:!railTrainValid(no)?"請輸入 1–6 位數字車次。":"按按鈕查詢定期班表；非每日行車確認。";
  const v=afrCache.get(no),make=(tag,txt)=>{const n=document.createElement(tag);n.textContent=txt;return n};
  if(!afrResultValid(v,no)){if(v)out.textContent="暫存或班表效期已過，請核對官方。";return}
  out.append(make("strong","定期班表（不代表指定日期營運）"),make("div","資料效期 "+v.effective+" ～ "+v.expire+
    (v.effective>railToday()?"（尚未生效）":"")+" · 來源發布 "+twStamp(v.sourceUpdated)+" · 取得 "+twStamp(v.received)));
  if(v.title)out.append(make("div",v.title));
  if(v.validity)out.append(make("div","官方效期說明："+v.validity));
  if(!v.rows.length){out.append(make("p","未取得該車次定期資料；不代表停駛。"));return}
  for(const row of v.rows){
    const section=make("div","");section.className="rail-general-entry";
    section.append(make("strong",no+" 次 "+(row.type||"")+"｜"+(row.start||"起站未提供")+" → "+(row.end||"迄站未提供")));
    const flags=(state,from,to)=>AFR_DAY_NAMES.slice(from,to).filter((_,i)=>row.days[i+from]===state).join("、");
    section.append(make("div","星期常態標記：行駛 "+(flags(1,0,7)||"無")+"；不行駛 "+(flags(0,0,7)||"無")+"；未知 "+(flags(null,0,7)||"無")),
      make("div","特殊日標記："+AFR_DAY_NAMES.slice(7).map((d,i)=>d+" "+({0:"否",1:"是"}[row.days[i+7]]||"未知")).join("／")));
    if(row.serviceTag) section.append(make("div","營運日說明："+row.serviceTag));
    if(row.note)section.append(make("div","官方備註："+row.note));
    if(railHasClockRollover(row.stops))section.append(make("div","跨日時刻保留原值，實際日期須核對官方。"));
    const table=document.createElement("table"),head=document.createElement("thead"),header=document.createElement("tr"),body=document.createElement("tbody");
    table.setAttribute("aria-label","林鐵定期停靠站");
    for(const label of ["車站","到站","離站"]){const cell=make("th",label);cell.scope="col";header.append(cell)}
    head.append(header);table.append(head,body);
    for(const s of row.stops){const tr=document.createElement("tr");for(const value of [s.name||s.id,s.arrival??"—",s.departure??"—"])tr.append(make("td",value));body.append(tr)}
    section.append(table);out.append(section);
  }
}
async function requestAfr(){
  if(!privateMode||afrPending||railPending||!isBrowserOnline||Date.now()<railCooldown)return;
  const no=rd("afrTrainNo").value.trim();
  if(!railTrainValid(no)){renderAfrPanel();return}
  if(afrResultValid(afrCache.get(no),no)){renderAfrPanel();return}
  afrPending=no;afrError=null;renderAfrPanel();renderRailPanel();
  try{
    const response=await fetch("/api/tdx/rail/afr/"+no,{
      method:"GET",headers:{Accept:"application/json"},credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(18000)
    });
    if(response.status===429){railCooldown=retryDeadline(response);throw Error("TDX 額度或速率限制")}
    if(response.status===503)throw Error("林鐵私人後端尚未啟用或暫不可用");
    if(!response.ok)throw Error("定期班表無法驗證（HTTP "+response.status+"）");
    const payload=await response.json();
    if(!afrResultValid(payload,no))throw Error("班表效期、車次或格式不符");
    afrCache.set(no,payload);while(afrCache.size>8)afrCache.delete(afrCache.keys().next().value);
  }catch(e){afrError={no,text:e.message||"查詢失敗"}}
  finally{afrPending=null;renderAfrPanel();renderRailPanel()}
}
setInterval(()=>{if(!document.hidden&&document.body.dataset.view==="photo"&&rd("afrPanel")?.open)renderAfrPanel()},10000);

// No API request: display only curated official dated notices, even on Pages.
function renderRailNoticePanel(now=Date.now()){
  if(!rd("railNoticePanel")?.open)return;
  const input=rd("railNoticeDate"),out=rd("railNoticeResults"),status=rd("railNoticeStatus");
  const today=railToday(now);
  input.min=today;input.max=railToday(now+30*RAIL_DAY);
  if(!input.value)input.value=railNoticeDateValid(planner.date,now)?planner.date:today;
  const date=input.value;
  out.replaceChildren();
  if(!railNoticeDateValid(date,now)){status.textContent="請選今天起 30 天內的日期；不列已過期班次。";return}
  const notices=railOfficialNotices(date,now);
  status.textContent=notices.length?"該日已收錄 "+notices.length+" 筆官方加開班次；非即時編組。":"尚無該日已核對的公告摘錄；不代表沒有特殊列車。";
  for(const n of notices){
    const entry=document.createElement("div");entry.className="rail-general-entry";
    const title=document.createElement("strong");title.textContent=n.no+" 次｜"+n.type+"（公告加開）";
    const desc=document.createElement("div");desc.textContent=n.date+" · "+n.route+" · 公告 "+n.published;
    const source=document.createElement("a");source.href=n.url;source.textContent="官方公告 PDF";source.target="_blank";source.rel="noopener noreferrer";
    entry.append(title,desc,source);
    if(privateMode&&railDateValid(date,now)){
      const use=document.createElement("button");use.type="button";use.className="readerBtn";use.textContent="帶入車次查詢（不發送）";
      use.addEventListener("click",()=>useRailNotice(date,n.no));
      entry.append(use);
    }
    out.append(entry);
  }
}
function useRailNotice(date,no){
  // Revalidate against wall clock: a tab left open overnight must not use stale data.
  if(!privateMode||!railDateValid(date)||!railOfficialNotices(date).some(n=>n.no===no)){renderRailNoticePanel();return}
  rd("railPanel").open=true;rd("railDate").value=date;rd("railTrainNo").value=no;renderRailPanel();
}
setInterval(()=>{if(!document.hidden&&document.body.dataset.view==="photo"&&rd("railNoticePanel")?.open)renderRailNoticePanel()},60000);
