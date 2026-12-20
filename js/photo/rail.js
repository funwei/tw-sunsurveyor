// Browser checks on the narrow, projected private relay result.
const RAIL_DAY=86400000;
const railToday=(now=Date.now())=>new Date(now+28800000).toISOString().slice(0,10);
function railDateValid(date,now=Date.now()){
  if(typeof date!=="string"||!/^\d{4}-\d\d-\d\d$/.test(date))return false;
  const t=Date.parse(date+"T00:00:00+08:00");
  const today=Date.parse(railToday(now)+"T00:00:00+08:00");
  return Number.isFinite(t)&&railToday(t)===date&&t>=today&&t<=today+6*RAIL_DAY;
}
function railTrainValid(no){return typeof no==="string"&&/^\d{1,6}$/.test(no)}
function railResultValid(v,kind,no,date,now=Date.now()){
  const live=kind==="live",max=live?5*60000:RAIL_DAY,ttl=live?30*1000:900000;
  const age=(t,limit)=>Number.isFinite(t)&&t<=now&&now-t<limit;
  if(!["timetable","live"].includes(kind)||!railTrainValid(no)||!railDateValid(date,now)||live&&date!==railToday(now)||
    v?.kind!==kind||v.trainNo!==no||v.date!==(live?null:date)||
    !age(v.received,ttl)||!age(v.updated,max)||!age(v.sourceUpdated,max)||
    !Array.isArray(v.rows)||v.rows.length>1)return false;
  return v.rows.every(r=>r.trainNo===no&&(live?
    typeof r.stationId==="string"&&/^\d{4}$/.test(r.stationId)&&age(r.updated,5*60000):
    Array.isArray(r.stops)&&r.stops.length>=2&&r.stops.length<=300&&
    r.stops.every((s,i)=>Number.isInteger(s.sequence)&&s.sequence>(r.stops[i-1]?.sequence??0)&&typeof s.id==="string"&&/^\d{4}$/.test(s.id)&&
      [s.arrival,s.departure].every(x=>x===null||typeof x==="string"&&/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(x)))));
}
function railHasClockRollover(stops){
  let prev="";
  for(const s of stops)for(const t of [s.arrival,s.departure]){
    if(!t)continue;
    if(t==="24:00"||prev&&t<prev)return true;
    prev=t;
  }
  return false;
}
