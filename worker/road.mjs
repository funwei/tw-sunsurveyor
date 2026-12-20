// Fixed official TDX V1 road event routes; no coordinates, arbitrary query, or route safety inference.
const root="https://tdx.transportdata.tw/api/basic/v1/Traffic/RoadEvent/";
const routes={
  "road/live/Highway":{type:"live",network:"Highway",endpoint:"LiveEvent/Highway",ttl:120},
  "road/planned/Highway":{type:"planned",network:"Highway",endpoint:"Event/Highway",ttl:900},
  "road/live/Freeway":{type:"live",network:"Freeway",endpoint:"LiveEvent/Freeway",ttl:120}
};
export function roadRoute(path){
  const r=Object.hasOwn(routes,path)?routes[path]:null;
  return r?{...r,path,url:root+r.endpoint+"?"+new URLSearchParams({"$top":"100","$count":"true","$format":"JSON"})}:null;
}
function parseTime(value){
  if(typeof value!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|\+08:00)$/.test(value))return null;
  const t=Date.parse(value),off=value.endsWith("Z")?0:28800000;
  return Number.isFinite(t)&&new Date(t+off).toISOString().slice(0,19)===value.slice(0,19)?t:null;
}
const str=(v,max=160)=>typeof v==="string"&&v.trim()&&v.length<=max?v.trim():null;
const choice=(v,values)=>Number.isInteger(v)&&values.includes(v)?v:null;
function event(r){
  if(!r||typeof r!=="object"||Array.isArray(r)||!str(r.EventID,180)||!str(r.EventTitle,400))throw Error("Invalid event identity");
  const loc=r.Location?.FreeExpressHighway||{},impact=r.Impact||{};
  const regulations=Array.isArray(impact.Regulations)?[...new Set(impact.Regulations.map(x=>choice(x,[-99,0,1,2,3,4,5,6,7,8,9,254,255])))] : null;
  if(regulations&&regulations.length>14)throw Error("Invalid regulation array");
  const duration=impact.Duration||{};
  return {id:str(r.EventID,180),title:str(r.EventTitle,400),description:str(r.Description,3000),type:choice(r.EventType,[1,2,3,4,5,6,7,8]),
    subtype:Number.isInteger(r.EventSubType)&&r.EventSubType>=100&&r.EventSubType<=899?r.EventSubType:null,
    step:Number.isInteger(r.EventStep)&&r.EventStep>=0?r.EventStep:null,begin:parseTime(r.EffectiveTime),end:parseTime(r.ExpireTime),
    published:parseTime(r.PublishTime),updated:parseTime(r.LastUpdateTime),source:str(r.Source,250),
    road:str(loc.Road),direction:typeof loc.Direction==="string"&&["北向","南向","東向","西向","雙向"].includes(loc.Direction)?loc.Direction:null,
    startKM:str(loc.StartKM),endKM:str(loc.EndKM),start:str(loc.SectionStart),endSection:str(loc.SectionEnd),interchange:str(loc.Interchange),
    other:str(r.Location?.Other),impact:str(impact.Description,2000),severity:choice(impact.Severity,[-99,0,1,2,254,255]),
    regulations,block:choice(impact.BlockWay,[-99,0,1,2,254,255]),lanes:str(impact.BlockedLanes,300),
    durationStart:parseTime(duration.DurationStartTime),durationEnd:parseTime(duration.DurationEndTime),
    plannedStart:str(duration.StartTime),plannedEnd:str(duration.EndTime),plannedDates:Array.isArray(duration.OccurDates)?duration.OccurDates.slice(0,31).map(x=>str(x,40)).filter(Boolean):[],
    plannedDays:Array.isArray(duration.OccurDays)?duration.OccurDays.slice(0,7).filter(x=>Number.isInteger(x)&&x>=0&&x<=7):[],
    plannedType:Number.isInteger(duration.OccurType)?duration.OccurType:null,detour:str(impact.Detour?.Description,2000)};
}
export function projectRoad(payload,spec,now=Date.now()){
  const update=parseTime(payload?.UpdateTime),sourceUpdate=parseTime(payload?.SrcUpdateTime),authority=str(payload?.AuthorityCode,40),
    limit=spec.type==="live"?600000:86400000;
  if(!authority||update===null||sourceUpdate===null||update>now||sourceUpdate>now||now-update>=limit||now-sourceUpdate>=limit||
    !Array.isArray(payload.Items)||payload.Items.length>100||!Number.isSafeInteger(payload.Count)||payload.Count<payload.Items.length)throw Error("Invalid/stale road dataset");
  const rows=payload.Items.map(event);
  // Count may be the returned page count rather than total: the cap is always disclosed.
  return {kind:spec.path,authority,received:now,updated:update,sourceUpdated:sourceUpdate,count:payload.Count,
    limited:rows.length===100||payload.Count>rows.length,rows};
}
