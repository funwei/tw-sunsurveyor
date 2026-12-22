// Optional, file-based validation of this app's forecasts; no network or persistence.
// A record is a pre-event forecast, not evidence that a scene was observed.
const VALIDATION_SCHEMA = "tw-sunsurveyor-validation-v1";
const VALIDATION_METHOD = "scoring-20261220lightpath/outlook-v1/moonless-v1";
const VALIDATION_MAX = 300, VALIDATION_BYTES = 512*1024;
const VALIDATION_OUTCOMES = ["seen","not-seen","uncertain"];
const VALIDATION_EVIDENCE = ["unknown","in-person","photo","public-camera"];
const VALIDATION_PERIODS = ["dawn","dusk","night"];
const VALIDATION_SOURCES = ["om-summary","om-point"];
function validationSpot(key){
  return TAIWAN_SPOTS.find(s=>s.lat+"_"+s.lon===key)||null;
}
function validationWindow(date,minute,period){
  if(typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isInteger(minute)||minute<0||minute>=1440||!VALIDATION_PERIODS.includes(period))return null;
  if(period==="night"&&minute%60!==0)return null;
  const base=Date.parse(date+"T00:00:00+08:00");
  if(!Number.isFinite(base)||new Date(base+28800000).toISOString().slice(0,10)!==date)return null;
  const event=base+minute*60000;
  return {start:event-(period==="night"?0:60*60000),end:event+60*60000};
}
function validationScore(n){return n===null||Number.isFinite(n)&&n>=0&&n<=100}
function validationKinds(r){
  if(r.period==="night")return ["astro"];
  return ["fire",...(r.sea!==null?["sea"]:[])];
}
function validationKey(r){return [r.spot,r.date,r.minute,r.period,r.source,r.received,r.method].join("|")}
function validationRecord(input,now=Date.now()){
  const {spot,date,minute,period,source,received,fire,sea,astro,risk,method,saved}=input||{};
  const window=validationWindow(date,minute,period);
  if(!validationSpot(spot)||!window||!VALIDATION_SOURCES.includes(source)||method!==VALIDATION_METHOD||
    !Number.isSafeInteger(received)||!Number.isSafeInteger(saved)||received<=0||saved<received||
    saved-received>=30*60000||saved>=window.start||window.start-saved>7*86400000||
    saved>now||!validationScore(fire)||!validationScore(sea)||!validationScore(astro)||
    !["none","weather","fog"].includes(risk))return null;
  if(period==="night"){
    if(source!=="om-point"||fire!==null||sea!==null||astro===null||risk==="weather")return null;
  }else if(astro!==null||risk==="fog"||(risk==="none"?fire===null:fire!==null||sea!==null))return null;
  const record={spot,date,minute,period,source,received,saved,method,fire,sea,astro,risk};
  const requested=input.observations;
  if(!requested||typeof requested!=="object"||Array.isArray(requested))return null;
  const obs={};
  for(const key of validationKinds(record)){
    const value=requested[key];
    if(value===null){obs[key]=null;continue}
    if(!value||!VALIDATION_OUTCOMES.includes(value.state)||!Number.isSafeInteger(value.logged)||value.logged<window.end||value.logged>now)return null;
    const observed=value.observed===undefined?null:value.observed;
    const evidence=value.evidence===undefined?"unknown":value.evidence;
    if(!VALIDATION_EVIDENCE.includes(evidence)||observed!==null&&
      (!Number.isSafeInteger(observed)||observed<window.start||observed>window.end||observed>value.logged))return null;
    obs[key]={state:value.state,logged:value.logged,observed,evidence};
  }
  if(Object.keys(requested).some(k=>!Object.hasOwn(obs,k)))return null;
  record.observations=obs;
  return record;
}
function validationCapture(input,now=Date.now()){
  const observations=Object.fromEntries(validationKinds(input).map(k=>[k,null]));
  return validationRecord({...input,saved:now,method:VALIDATION_METHOD,observations},now);
}
function validationObserve(record,kind,state,now=Date.now(),{observed=null,evidence="unknown"}={}){
  if(!validationKinds(record).includes(kind)||!VALIDATION_OUTCOMES.includes(state))return null;
  return validationRecord({...record,observations:{...record.observations,[kind]:{state,logged:now,observed,evidence}}},now);
}
function validationMerge(existing,incoming){
  const rows=new Map(existing.map(r=>[validationKey(r),r]));
  for(const r of incoming){
    const key=validationKey(r),old=rows.get(key);
    if(!old){rows.set(key,r);continue}
    // Identical forecasts can be merged without replacing their first saved time.
    const {saved:a,observations:ao,...at}=old,{saved:b,observations:bo,...bt}=r;
    if(JSON.stringify(at)!==JSON.stringify(bt))throw Error("同一預報內容衝突，未匯入");
    const obs={...ao};
    for(const kind of Object.keys(bo)){
      if(!bo[kind])continue;
      if(obs[kind]&&obs[kind].state!==bo[kind].state)throw Error("觀測結果衝突，未匯入");
      if(!obs[kind]){obs[kind]=bo[kind];continue}
      const before=obs[kind],incoming=bo[kind];
      if(before.observed!==null&&incoming.observed!==null&&before.observed!==incoming.observed||
        before.evidence!=="unknown"&&incoming.evidence!=="unknown"&&before.evidence!==incoming.evidence)
        throw Error("觀測時間或證據來源衝突，未匯入");
      obs[kind]={state:before.state,logged:Math.min(before.logged,incoming.logged),
        observed:before.observed??incoming.observed,evidence:before.evidence==="unknown"?incoming.evidence:before.evidence};
    }
    rows.set(key,{...old,saved:Math.min(a,b),observations:obs});
  }
  if(rows.size>VALIDATION_MAX)throw Error("最多 "+VALIDATION_MAX+" 筆；未匯入");
  return [...rows.values()].sort((a,b)=>b.saved-a.saved);
}
function validationParse(text,now=Date.now()){
  if(typeof text!=="string"||new TextEncoder().encode(text).length>VALIDATION_BYTES)throw Error("檔案過大");
  let data;try{data=JSON.parse(text)}catch{throw Error("不是有效 JSON")}
  if(data?.schema!==VALIDATION_SCHEMA||!Array.isArray(data.records)||data.records.length>VALIDATION_MAX)throw Error("紀錄格式或筆數不符");
  const rows=data.records.map(r=>validationRecord(r,now));
  if(rows.some(r=>!r))throw Error("紀錄含無效日期、機位、分數或觀測時間");
  return validationMerge([],rows);
}
function validationStringify(rows){return JSON.stringify({schema:VALIDATION_SCHEMA,records:rows},null,2)}

// One first-saved snapshot per event, kind and source, even if not yet observed.
// Do not pick a later forecast merely because it has a known outcome.
function validationSummary(rows,now=Date.now()){
  const chosen=new Map();
  for(const raw of rows){
    const r=validationRecord(raw,now);
    if(!r)continue;
    for(const kind of validationKinds(r)){
      const event=[r.spot,r.date,r.period,r.period==="night"?r.minute:"",kind,r.source,r.method].join("|");
      const old=chosen.get(event);
      if(!old||r.saved<old.r.saved||(r.saved===old.r.saved&&r.received<old.r.received)){
        chosen.set(event,{r,kind});
      }
    }
  }
  const groups=new Map();
  for(const {r,kind} of chosen.values()){
    const window=validationWindow(r.date,r.minute,r.period);
    // Group by when the forecast was obtained, not when the user saved it.
    const lead=window.start-r.received<=24*3600000?"within-day":"over-day";
    const key=[kind,r.source,r.method,lead].join("|");
    if(!groups.has(key)){
      const counts=()=>({seen:0,unseen:0,uncertain:0,unlogged:0,future:0});
      groups.set(key,{kind,source:r.source,method:r.method,lead,high:counts(),low:counts(),risk:counts()});
    }
    const group=groups.get(key);
    const bucket=r.risk!=="none"?"risk":r[kind]>=80?"high":"low";
    const state=r.observations[kind]?.state;
    const outcome=window.end>now?"future":state==="seen"?"seen":state==="not-seen"?"unseen":state==="uncertain"?"uncertain":"unlogged";
    group[bucket][outcome]++;
  }
  return [...groups.values()].sort((a,b)=>[a.kind,a.source,a.method,a.lead].join("|").localeCompare([b.kind,b.source,b.method,b.lead].join("|")));
}
