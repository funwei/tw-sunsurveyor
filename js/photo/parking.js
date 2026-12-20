// Projected data from the opt-in private parking relay. Distance is straight-line only.
const PARKING_CATALOG="parking/catalog/Tourism";
const parkingId=id=>typeof id==="string"&&/^[A-Za-z0-9_:-][A-Za-z0-9_.:-]{0,79}$/.test(id);
const parkingAge=(t,now,max)=>Number.isFinite(t)&&t<=now&&now-t<max;
const parkingCoord=(lat,lon)=>Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=20&&lat<=28&&lon>=115&&lon<=125;
function parkingValid(v,kind,now=Date.now()){
  const catalog=kind===PARKING_CATALOG,id=catalog?null:kind.slice(21),max=catalog?604800000:300000;
  if(!catalog&&(!kind.startsWith("parking/live/Tourism/")||!parkingId(id)))return false;
  if(v?.kind!==kind||typeof v.authority!=="string"||!v.authority||!parkingAge(v.received,now,catalog?21600000:30000)||
    !parkingAge(v.updated,now,max)||!parkingAge(v.sourceUpdated,now,max)||!Array.isArray(v.rows)||!Number.isSafeInteger(v.count)||v.count<v.rows.length)return false;
  if(catalog)return Number.isSafeInteger(v.omitted)&&v.omitted>=0&&v.rows.length+v.omitted<=300&&v.count>=v.rows.length+v.omitted&&
    v.limited===(v.rows.length+v.omitted===300||v.count>v.rows.length+v.omitted)&&new Set(v.rows.map(r=>r?.id)).size===v.rows.length&&
    v.rows.every(r=>parkingId(r?.id)&&typeof r.name==="string"&&!!r.name&&parkingCoord(r.lat,r.lon)&&[null,0,1].includes(r.live));
  return v.rows.length<=1&&v.count===v.rows.length&&v.rows.every(r=>r?.id===id&&[null,0,1,2,3].includes(r.service)&&
    (r.collected===null||Number.isFinite(r.collected))&&[r.available,r.total].every(x=>x===null||Number.isSafeInteger(x)&&x>=0&&x<=100000)&&
    ((r.available===null&&r.total===null)||(r.service===1&&r.available!==null&&r.total!==null&&r.available<=r.total)));
}
function parkingNearby(rows,spot){
  if(!parkingCoord(spot?.lat,spot?.lon))return [];
  const rad=Math.PI/180;
  return rows.map(r=>{
    const a=Math.sin((r.lat-spot.lat)*rad/2)**2+Math.cos(spot.lat*rad)*Math.cos(r.lat*rad)*Math.sin((r.lon-spot.lon)*rad/2)**2;
    return {...r,km:12742*Math.asin(Math.sqrt(Math.min(1,Math.max(0,a))))};
  }).filter(r=>r.km<=5).sort((a,b)=>a.km-b.km||a.id.localeCompare(b.id));
}
function parkingLiveLabel(v,id,now=Date.now()){
  if(!v)return "未查詢即時車位";
  if(!parkingValid(v,"parking/live/Tourism/"+id,now))return "即時資料過期或無效；小客車空位未知";
  const r=v.rows[0];if(!r)return "來源未回報此場；小客車空位未知";
  const service=({0:"休息",1:"營業",2:"暫停營業",3:"非營業"})[r.service]??"營業狀態未知";
  if(r.service!==1||!parkingAge(r.collected,now,300000)||r.available===null)return service+" · 小客車空位未知";
  return service+" · 小客車空位 "+r.available+" / "+r.total+"（來源回報）";
}
