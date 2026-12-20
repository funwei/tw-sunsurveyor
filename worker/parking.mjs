// Official tourism off-street parking only; no geolocation leaves the browser.
const root="https://tdx.transportdata.tw/api/basic/v1/Parking/OffStreet/";
const catalogFields="CarParkID,CarParkName,CarParkPosition,Address,FareDescription,VehicleRestriction,CarParkRegNo,IsPublic,OvernightPermitted,LiveOccuppancyAvailable,CarParkType,City,TownName";
const validId=id=>typeof id==="string"&&/^[A-Za-z0-9_:-][A-Za-z0-9_.:-]{0,79}$/.test(id);
export function parkingRoute(path){
  const catalog=path==="parking/catalog/Tourism",id=path.startsWith("parking/live/Tourism/")?path.slice(21):null;
  if(!catalog&&!validId(id))return null;
  const q=new URLSearchParams({"$format":"JSON","$count":"true","$top":catalog?"300":"2"});
  if(catalog)q.set("$select",catalogFields);else q.set("$filter","CarParkID eq '"+id+"'");
  return {path,catalog,id,ttl:catalog?21600:30,url:root+(catalog?"CarPark/Tourism":"ParkingAvailability/Tourism")+"?"+q};
}
const str=(v,n=400)=>typeof v==="string"&&v.trim()&&v.length<=n?v.trim():null;
const coords=(lat,lon)=>Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=20&&lat<=28&&lon>=115&&lon<=125;
function timestamp(v){
  if(typeof v!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|\+08:00)$/.test(v))return null;
  const t=Date.parse(v),off=v.endsWith("Z")?0:28800000;
  return Number.isFinite(t)&&new Date(t+off).toISOString().slice(0,19)===v.slice(0,19)?t:null;
}
const fresh=(t,now,max)=>Number.isFinite(t)&&t<=now&&now-t<max;
const flag=v=>v===0||v===1?v:null;
const spaces=v=>Number.isSafeInteger(v)&&v>=0&&v<=100000?v:null;
function catalogRow(r){
  const lat=r?.CarParkPosition?.PositionLat,lon=r?.CarParkPosition?.PositionLon,name=str(r?.CarParkName?.Zh_tw,200);
  if(!validId(r?.CarParkID)||!name||!coords(lat,lon))return null;
  return {id:r.CarParkID,name,lat,lon,address:str(r.Address),fare:str(r.FareDescription,1200),restriction:str(r.VehicleRestriction,1200),
    registration:str(r.CarParkRegNo,160),publicOwnership:flag(r.IsPublic),overnight:flag(r.OvernightPermitted),live:flag(r.LiveOccuppancyAvailable)};
}
function liveRow(r,now){
  const collected=timestamp(r.DataCollectTime),service=[0,1,2,3].includes(r.ServiceStatus)?r.ServiceStatus:null;
  const rows=Array.isArray(r.Availabilities)?r.Availabilities.filter(x=>x?.SpaceType===1):[];
  let total=null,available=null;
  if(service===1&&fresh(collected,now,300000)&&rows.length===1){
    total=spaces(rows[0].NumberOfSpaces);available=spaces(rows[0].AvailableSpaces);
    if(total===null||available===null||available>total){total=null;available=null}
  }
  return {id:r.CarParkID,collected,service,total,available};
}
export function projectParking(payload,spec,now=Date.now()){
  const updated=timestamp(payload?.UpdateTime),sourceUpdated=timestamp(payload?.SrcUpdateTime),authority=str(payload?.AuthorityCode,40);
  const raw=payload?.[spec.catalog?"CarParks":"ParkingAvailabilities"],max=spec.catalog?604800000:300000;
  if(!authority||!fresh(updated,now,max)||!fresh(sourceUpdated,now,max)||!Array.isArray(raw)||raw.length>(spec.catalog?300:1)||
    !Number.isSafeInteger(payload.Count)||payload.Count<raw.length)throw Error("Invalid/stale parking dataset");
  const base={kind:spec.path,authority,received:now,updated,sourceUpdated,count:payload.Count};
  if(!spec.catalog){
    if(payload.Count!==raw.length||raw.some(r=>r?.CarParkID!==spec.id))throw Error("Ambiguous parking identity");
    return {...base,rows:raw.map(r=>liveRow(r,now))};
  }
  const rows=raw.map(catalogRow).filter(Boolean);
  if(new Set(rows.map(r=>r.id)).size!==rows.length)throw Error("Duplicate parking identity");
  return {...base,rows,omitted:raw.length-rows.length,limited:raw.length===300||payload.Count>raw.length};
}
