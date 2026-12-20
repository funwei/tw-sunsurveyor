// CWA F-A0021-001: official high/low events, not a continuous tide curve.
// Metadata documents cm for all three reference datums. Retain them independently.
// https://opendata.cwa.gov.tw/dataset/forecast/F-A0021-001
const TIDE_DATASET="F-A0021-001";
const TIDE_DATUMS=Object.freeze({msl:"當地平均海平面",chart:"海圖基準面",twvd:"台灣高程基準"});
const tideArray=v=>Array.isArray(v)?v:v&&typeof v==="object"?[v]:[];
const tideProp=(o,k)=>o?.[k]??o?.[k[0].toLowerCase()+k.slice(1)];
function tideNumber(v,min,max){
  if(typeof v!=="number"&&(typeof v!=="string"||!/^[-+]?\d+(?:\.\d+)?$/.test(v.trim())))return null;
  const n=Number(v);return Number.isFinite(n)&&n>=min&&n<=max&&![-999,-9999].includes(n)?n:null;
}
function tideTaiwanTime(raw){
  if(typeof raw!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?\+08:00$/.test(raw))return null;
  const stamp=Date.parse(raw);
  if(!Number.isFinite(stamp))return null;
  const local=new Date(stamp+28800000).toISOString().slice(0,19);
  const expected=raw.slice(0,-6);
  if(local!==(expected.length===16?expected+":00":expected))return null;
  return {stamp,date:local.slice(0,10),clock:local.slice(11,16)};
}
function tideEvent(raw,day){
  const date=tideProp(day,"Date"),time=tideTaiwanTime(tideProp(raw,"DateTime"));
  const kind=tideProp(raw,"Tide"), range=tideProp(day,"TideRange");
  if(!time||time.date!==date||!["滿潮","乾潮"].includes(kind))return null;
  // A duplicated object/unknown unit must not become a fabricated height.
  const rawHeights=tideProp(raw,"TideHeights");
  const heights=Array.isArray(rawHeights)?(rawHeights.length===1?rawHeights[0]:null):rawHeights??raw;
  return {...time,kind,range:["大","中","小"].includes(range)?range:null,
    twvd:tideNumber(tideProp(heights,"AboveTWVD"),-1000,1000),
    msl:tideNumber(tideProp(heights,"AboveLocalMSL"),-1000,1000),
    chart:tideNumber(tideProp(heights,"AboveChartDatum"),-1000,1000)};
}
function tideLocationRows(records){
  if(Array.isArray(records))return records;
  const container=tideProp(records,"TideForecasts")??records;
  return tideArray(container).flatMap(group=>tideArray(tideProp(group,"Location")));
}
function normalizeTideDataset(records){
  const result=new Map(),invalid=new Set();
  for(const loc of tideLocationRows(records)){
    const id=tideProp(loc,"LocationId"), name=tideProp(loc,"LocationName");
    const lat=tideNumber(tideProp(loc,"Latitude"),20,28),lon=tideNumber(tideProp(loc,"Longitude"),115,124);
    // Preserve the eight-character official ID, including a leading zero.
    // Never guess coordinates from a name or station code in legacy responses.
    if(typeof id!=="string"||!/^\d{8}$/.test(id)||typeof name!=="string"||!name.trim()||lat===null||lon===null)continue;
    if(invalid.has(id))continue;
    let entry=result.get(id);
    if(entry&&(entry.name!==name.trim()||entry.lat!==lat||entry.lon!==lon)){result.delete(id);invalid.add(id);continue}
    if(!entry){entry={id,name:name.trim(),lat,lon,events:new Map(),conflicts:new Set()};result.set(id,entry)}
    const days=tideArray(tideProp(loc,"TimePeriods")).flatMap(p=>tideArray(tideProp(p,"Daily")));
    const events=days.length?days.flatMap(day=>tideArray(tideProp(day,"Time")).map(t=>tideEvent(t,day))):[tideEvent(loc,loc)];
    for(const e of events){
      if(!e||entry.conflicts.has(e.stamp))continue;
      const old=entry.events.get(e.stamp);
      if(old&&JSON.stringify(old)!==JSON.stringify(e)){entry.events.delete(e.stamp);entry.conflicts.add(e.stamp);continue}
      entry.events.set(e.stamp,e);
    }
  }
  return [...result.values()].map(({id,name,lat,lon,events})=>({id,name,lat,lon,events:[...events.values()].sort((a,b)=>a.stamp-b.stamp)})).filter(x=>x.events.length);
}
function tideDistanceKm(a,b){
  if(![a?.lat,a?.lon,b?.lat,b?.lon].every(Number.isFinite))return Infinity;
  const r=Math.PI/180,dlat=(b.lat-a.lat)*r,dlon=(b.lon-a.lon)*r;
  const h=Math.sin(dlat/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(dlon/2)**2;
  return 6371*2*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
}
function tideNearbyLocations(locations,spot){
  if(!spot||Number.isFinite(spot.elev)&&spot.elev>100)return [];
  const limit=Number.isFinite(spot.elev)?15:5; // conservative initial relevance filter, not shoreline or safety model
  return locations.map(x=>({...x,distance:tideDistanceKm(spot,x)})).filter(x=>x.distance<=limit)
    .sort((a,b)=>a.distance-b.distance).slice(0,5);
}
function tideEventsOnDate(location,date){
  return (location?.events||[]).filter(e=>e.date===date);
}
function tideClosestEvent(events,minute){
  if(!Number.isFinite(minute))return null;
  let best=null;
  for(const event of events){
    const [h,m]=event.clock.split(":").map(Number),diff=h*60+m-minute;
    if(!best||Math.abs(diff)<Math.abs(best.diff))best={event,diff};
  }
  return best;
}
function tideHeightText(event,datum){
  if(!Object.hasOwn(TIDE_DATUMS,datum)||!Number.isFinite(event?.[datum]))return "暫無資料";
  return event[datum]+" cm";
}

// Absolute Taiwan-local timestamps, including actual adjacent-day events.
// No interpolation and no assumption that missing nearby events mean no tides.
function tideClosestEventAtDate(location,date,minute,maxDelta=120){
  const base=tideTaiwanTime(date+"T00:00:00+08:00");
  if(!base||!Number.isInteger(minute)||minute<0||minute>1440||!Number.isFinite(maxDelta)||maxDelta<0||maxDelta>1440)return null;
  const target=base.stamp+minute*60000;
  let best=null;
  for(const event of location?.events||[]){
    if(!Number.isSafeInteger(event?.stamp)||!["滿潮","乾潮"].includes(event.kind))continue;
    const diff=(event.stamp-target)/60000;
    if(Math.abs(diff)>maxDelta)continue;
    if(!best||Math.abs(diff)<Math.abs(best.diff)||Math.abs(diff)===Math.abs(best.diff)&&event.stamp<best.event.stamp)best={event,diff};
  }
  return best;
}
function tideAstronomyMatches(location,date,sun,moon){
  return [["日出",sun?.rise],["日落",sun?.set],["月出",moon?.rise],["月落",moon?.set]].map(([label,event])=>{
    if(!Number.isInteger(event?.min)||event.min<0||event.min>1440)return {label,clock:null,match:null};
    const minute=event.min;
    const clock=minute===1440?"翌日 00:00":String(Math.floor(minute/60)).padStart(2,"0")+":"+String(minute%60).padStart(2,"0");
    return {label,clock,match:tideClosestEventAtDate(location,date,minute,120)};
  });
}
