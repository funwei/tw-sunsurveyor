// Road event coverage is not driving safety or proof of the absence of closures.
const roadKinds=new Set(["road/live/Highway","road/planned/Highway","road/live/Freeway"]);
function roadResultValid(v,kind,now=Date.now()){
  const planned=kind==="road/planned/Highway",max=planned?86400000:600000,ttl=planned?900000:120000;
  const age=(x,t)=>Number.isFinite(x)&&x<=now&&now-x<t;
  return roadKinds.has(kind)&&v?.kind===kind&&typeof v.authority==="string"&&v.authority.length>0&&age(v.received,ttl)&&age(v.updated,max)&&age(v.sourceUpdated,max)&&
    Array.isArray(v.rows)&&v.rows.length<=100&&Number.isSafeInteger(v.count)&&v.count>=v.rows.length&&v.limited===(v.rows.length===100||v.count>v.rows.length)&&
    v.rows.every(r=>typeof r.id==="string"&&typeof r.title==="string"&&r.id.length>0&&r.title.length>0&&Array.isArray(r.plannedDates)&&Array.isArray(r.plannedDays)&&(r.regulations===null||Array.isArray(r.regulations))&&[r.begin,r.end,r.updated,r.published,r.durationStart,r.durationEnd].every(t=>t===null||Number.isFinite(t)));
}
const roadTypeLabel=v=>({1:"交通事故",2:"施工",3:"壅塞",4:"特殊管制",5:"天氣",6:"災害",7:"活動",8:"其他異常"})[v]??"類別未提供";
const roadSeverityLabel=v=>({0:"官方標記無影響",1:"部分阻斷",2:"完全阻斷",254:"其他",255:"未知","-99":"來源未提供"})[v]??"未提供";
const roadRegLabel=v=>({0:"官方標記無管制",1:"全封閉",2:"部分封閉",3:"高乘載管制",4:"調撥車道",5:"開放路肩",6:"匝道儀控",7:"號誌管控",8:"現場交管",9:"特定車種管制",254:"其他",255:"未知","-99":"未提供"})[v]??"未提供";
const roadSubLabel=v=>({402:"預警性封閉",501:"濃霧",502:"豪雨",503:"強風",506:"颱風天氣",603:"落石",604:"坍方",605:"淹水",606:"山崩",607:"土石流",611:"颱風災害",804:"路面積水"})[v]??(Number.isInteger(v)?"代碼 "+v:"");
function roadStatusLabel(row,planned,now=Date.now()){
  if(Number.isFinite(row.end)&&row.end<=now)return "事件標示已到期；不代表恢復通行";
  if(Number.isFinite(row.begin)&&row.begin>now)return "事件尚未開始；請核對公告";
  if(planned)return "預告事件；不推算本刻是否封閉";
  return "即時事件回報；現場狀態須核對";
}
function roadMatches(row,query){
  const q=String(query||"").trim().toLowerCase();
  return !q||[row.road,row.title,row.start,row.endSection,row.other,row.interchange].some(x=>typeof x==="string"&&x.toLowerCase().includes(q));
}
