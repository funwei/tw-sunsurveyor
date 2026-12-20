// Geometry only. A station-to-station timetable window is NOT a train ETA.
function railClockMinute(t){
  if(typeof t!=="string"||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t))return null;
  return Number(t.slice(0,2))*60+Number(t.slice(3));
}
function railLightDay(date){
  if(typeof date!=="string"||!/^\d{4}-\d\d-\d\d$/.test(date))return null;
  const t=Date.parse(date+"T00:00:00+08:00");
  return Number.isFinite(t)&&new Date(t+28800000).toISOString().slice(0,10)===date?t:null;
}
function railScheduleSections(row){
  if(!row||row.suspended!==0||row.overnight||!Array.isArray(row.stops)||railHasClockRollover(row.stops))return [];
  const out=[];
  for(let i=0;i<row.stops.length-1;i++){
    const a=row.stops[i],b=row.stops[i+1],begin=railClockMinute(a.departure),end=railClockMinute(b.arrival);
    if(a.suspended!==0||b.suspended!==0||b.sequence!==a.sequence+1||begin===null||end===null||end<=begin||end-begin>360)continue;
    out.push({key:String(a.sequence),begin:a.departure,end:b.arrival,from:a.name||a.id,to:b.name||b.id});
  }
  return out;
}
function railAngularDifference(a,b){
  return Number.isFinite(a)&&Number.isFinite(b)&&a>=0&&a<=360&&b>=0&&b<=360?Math.abs(((a-b+540)%360)-180):null;
}
function railLightClass(delta,nose=false){
  if(delta===null)return "方位未知";
  if(delta<=30)return nose?"車頭受光":"逆光";
  if(delta>=150)return nose?"車尾受光":"順光";
  if(delta>=60&&delta<=120)return nose?"車側受光":"側光";
  return delta<60?(nose?"車頭側受光":"側逆光"):(nose?"車尾側受光":"側順光");
}
function railSunSample(spot,date,minute,aim,travel,position=getSunPosition){
  const base=railLightDay(date);
  if(base===null||!Number.isInteger(minute)||minute<0||minute>=1440||!Number.isFinite(spot?.lat)||!Number.isFinite(spot?.lon)||
    Math.abs(spot.lat)>90||Math.abs(spot.lon)>180||railAngularDifference(aim,0)===null)return null;
  const sun=position(spot.lat,spot.lon,new Date(base+minute*60000));
  if(!sun||!Number.isFinite(sun.alt)||sun.alt< -90||sun.alt>90||railAngularDifference(sun.az,0)===null)return null;
  const angle=railAngularDifference(sun.az,aim),travelAngle=railAngularDifference(sun.az,travel);
  return {minute,az:sun.az,alt:sun.alt,angle,light:sun.alt<=0?"太陽低於地平線":railLightClass(angle),
    train:travelAngle===null?null:sun.alt<=0?"無直接日照":railLightClass(travelAngle,true),low:sun.alt>0&&sun.alt<3};
}
function railLightSamples(spot,date,begin,end,aim,travel,confirmed,position=getSunPosition){
  const a=railClockMinute(begin),b=railClockMinute(end);
  if(!confirmed||a===null||b===null||b<=a||b-a>360)return [];
  return [...new Set([a,Math.round((a+b)/2),b])].map(m=>railSunSample(spot,date,m,aim,travel,position)).filter(Boolean);
}
