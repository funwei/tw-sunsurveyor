// Fixed TDX V3 TRA routes, checked against the official Swagger (2026-12-20).
// Daily timetable: only one requested numeric train; live board: last reported
// station, not GPS, next-station ETA, or proof of presence of a particular livery.
const root="https://tdx.transportdata.tw/api/basic/v3/Rail/TRA/";
const DAY=86400000,TAIWAN=28800000;
const trainNo=v=>typeof v==="string"&&/^\d{1,6}$/.test(v);
function dateMs(date){
  if(typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
  const t=Date.parse(date+"T00:00:00+08:00");
  return Number.isFinite(t)&&new Date(t+TAIWAN).toISOString().slice(0,10)===date?t:null;
}
export function railRoute(path,now=Date.now()){
  const afr=/^rail\/afr\/(\d{1,6})$/.exec(path);
  if(afr)return {kind:"afr",no:afr[1],path,url:"https://tdx.transportdata.tw/api/basic/v3/Rail/AFR/GeneralTrainTimetable/TrainNo/"+afr[1]+"?$top=5&$format=JSON",ttl:900};
  const match=/^rail\/timetable\/(\d{4}-\d{2}-\d{2})\/(\d{1,6})$/.exec(path);
  if(match){
    const [,date,no]=match,base=dateMs(date),today=dateMs(new Date(now+TAIWAN).toISOString().slice(0,10));
    if(base===null||base<today||base>today+6*DAY)return null;
    const query=new URLSearchParams({"$filter":"TrainInfo/TrainNo eq '"+no+"'","$top":"5","$format":"JSON"});
    return {kind:"timetable",date,no,path,url:root+"DailyTrainTimetable/TrainDate/"+date+"?"+query,ttl:900};
  }
  const live=/^rail\/live\/(\d{1,6})$/.exec(path);
  return live?{kind:"live",no:live[1],path,url:root+"TrainLiveBoard/TrainNo/"+live[1]+"?$format=JSON",ttl:30}:null;
}
function timestamp(value){
  if(typeof value!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|\+08:00)$/.test(value))return null;
  const ms=Date.parse(value),offset=value.endsWith("Z")?0:TAIWAN;
  return Number.isFinite(ms)&&new Date(ms+offset).toISOString().slice(0,19)===value.slice(0,19)?ms:null;
}
const trimmed=(v,max=100)=>typeof v==="string"&&v.trim()&&v.length<=max?v.trim():null;
const name=v=>trimmed(v?.Zh_tw);
const flag=v=>[0,1].includes(v)?v:null;
const stationId=v=>typeof v==="string"&&/^\d{4}$/.test(v);
function clock(value){
  if(value==null||value==="")return null;
  if(typeof value!=="string"||!(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)||value==="24:00"))throw Error("Invalid stop time");
  return value;
}
function projectTimetable(row,no){
  const info=row?.TrainInfo,raw=row?.StopTimes;
  if(info?.TrainNo!==no||!Array.isArray(raw)||raw.length<2||raw.length>300)throw Error("Invalid train/stop data");
  const stops=raw.map(s=>{
    if(!Number.isInteger(s?.StopSequence)||s.StopSequence<1||s.StopSequence>300||!stationId(s.StationID))throw Error("Invalid stop");
    return {sequence:s.StopSequence,id:s.StationID,name:name(s.StationName),arrival:clock(s.ArrivalTime),departure:clock(s.DepartureTime),suspended:flag(s.SuspendedFlag)};
  }).sort((a,b)=>a.sequence-b.sequence);
  if(new Set(stops.map(s=>s.sequence)).size!==stops.length||!stops.some(s=>s.arrival||s.departure))throw Error("Invalid stop sequence");
  return {trainNo:no,type:name(info.TrainTypeName),start:name(info.StartingStationName),end:name(info.EndingStationName),
    extra:flag(info.ExtraTrainFlag),suspended:flag(info.SuspendedFlag),note:trimmed(info.Note,300),
    overnight:stationId(info.OverNightStationID)?info.OverNightStationID:null,stops};
}
function projectLive(row,no,now){
  if(!trainNo(row?.TrainNo)||row.TrainNo!==no||!stationId(row.StationID))throw Error("Wrong train/station");
  const updated=timestamp(row.UpdateTime);
  if(updated===null||updated>now||now-updated>5*60000)throw Error("Stale/missing event timestamp");
  const delay=Number.isInteger(row.DelayTime)&&row.DelayTime>=-120&&row.DelayTime<=1440?row.DelayTime:null;
  return {trainNo:no,type:name(row.TrainTypeName),stationId:row.StationID,station:name(row.StationName),delay,updated,
    status:Number.isInteger(row.TrainStationStatus)&&row.TrainStationStatus>=0&&row.TrainStationStatus<=20?row.TrainStationStatus:null};
}
const afrDayKeys=["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday","NationalHolidays","DayBeforeHoliday","DayAfterHoliday","TyphoonDay"];
function afrDate(value){
  if(dateMs(value)!==null)return value;
  const ms=timestamp(value);
  return ms===null?null:new Date(ms+TAIWAN).toISOString().slice(0,10);
}
function projectAfr(payload,spec,now){
  const rows=payload?.TrainTimetables,updated=timestamp(payload?.UpdateTime),sourceUpdated=timestamp(payload?.SrcUpdateTime);
  const effective=afrDate(payload?.EffectiveDate),expire=afrDate(payload?.ExpireDate);
  const today=new Date(now+TAIWAN).toISOString().slice(0,10);
  if(payload?.AuthorityCode!=="AFR"||!Array.isArray(rows)||rows.length>5||payload.Count!==rows.length||
    updated===null||sourceUpdated===null||updated>now||sourceUpdated>now||!effective||!expire||effective>expire||expire<today)
    throw Error("Invalid AFR general timetable metadata");
  return {kind:"afr",trainNo:spec.no,received:now,updated,sourceUpdated,effective,expire,
    title:trimmed(payload.TimetableName,200),validity:trimmed(payload.ValidityDesciption,300),
    rows:rows.map(row=>{
      const info=row?.TrainInfo,raw=row?.StopTimes,days=row?.ServiceDay;
      if(info?.TrainNo!==spec.no||!Array.isArray(raw)||raw.length<2||raw.length>100||!days||typeof days!=="object"||Array.isArray(days))throw Error("Invalid AFR train");
      const stops=raw.map(s=>{
        if(!Number.isInteger(s?.StopSequence)||s.StopSequence<1||s.StopSequence>100||typeof s.StationID!=="string"||! /^[A-Za-z0-9_-]{1,24}$/.test(s.StationID))throw Error("Invalid AFR stop");
        return {sequence:s.StopSequence,id:s.StationID,name:name(s.StationName),arrival:clock(s.ArrivalTime),departure:clock(s.DepartureTime)};
      }).sort((a,b)=>a.sequence-b.sequence);
      if(new Set(stops.map(s=>s.sequence)).size!==stops.length||!stops.some(s=>s.arrival||s.departure))throw Error("Invalid AFR stop sequence");
      return {trainNo:spec.no,type:name(info.TrainTypeName),start:name(info.StartingStationName),end:name(info.EndingStationName),
        note:trimmed(info.Note,300),serviceTag:trimmed(days.ServiceTag,100),days:afrDayKeys.map(k=>flag(days[k])),stops};
    })};
}
export function projectRail(payload,spec,now=Date.now()){
  if(spec.kind==="afr")return projectAfr(payload,spec,now);
  const live=spec.kind==="live",rows=payload?.[live?"TrainLiveBoards":"TrainTimetables"];
  if(payload?.AuthorityCode!=="TRA"||!Array.isArray(rows)||rows.length>1||payload.Count!==rows.length||
    !live&&payload.TrainDate!==spec.date)throw Error("Invalid or ambiguous TDX dataset");
  const updated=timestamp(payload.UpdateTime),sourceUpdated=timestamp(payload.SrcUpdateTime),max=live?5*60000:DAY;
  if(updated===null||sourceUpdated===null||updated>now||sourceUpdated>now||now-updated>max||now-sourceUpdated>max)throw Error("Stale/missing dataset timestamp");
  return {kind:spec.kind,date:spec.date??null,trainNo:spec.no,received:now,updated,sourceUpdated,
    rows:rows.map(r=>live?projectLive(r,spec.no,now):projectTimetable(r,spec.no))};
}
