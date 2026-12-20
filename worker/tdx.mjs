// Narrow TDX relay for the existing road camera datasets. No public/general
// proxy, arbitrary URLs, user-provided tokens, or persistent bearer storage.
import {reservePrivateQuota,utcQuotaRetryAfter} from "./quota.mjs";
import {railRoute,projectRail} from "./rail.mjs";
import {roadRoute,projectRoad} from "./road.mjs";
import {parkingRoute,projectParking} from "./parking.mjs";
const root="https://tdx.transportdata.tw";
const tokenUrl=root+"/auth/realms/TDXConnect/protocol/openid-connect/token";
const cities=new Set(["Taipei","NewTaipei","Keelung","Taoyuan","Hsinchu","HsinchuCounty","MiaoliCounty","Taichung","ChanghuaCounty","NantouCounty","YunlinCounty","Chiayi","ChiayiCounty","Tainan","Kaohsiung","PingtungCounty","YilanCounty","HualienCounty","TaitungCounty","PenghuCounty","KinmenCounty","LienchiangCounty"]);
export function isTdxCameraPath(path){
  return path==="Freeway"||path==="Highway"||(path.startsWith("City/")&&cities.has(path.slice(5)));
}
export const validSecret=v=>typeof v==="string"&&v.length>=8&&v.length<=256&&!/\s|[\x00-\x1f]/.test(v);
const fields=["CCTVID","VideoStreamURL","VideoImageURL","ImageURL","RoadName","SurveillanceDescription","LocationDescription","Milepost"];
function projectRows(payload){
  const rows=Array.isArray(payload)?payload:payload?.CCTVs??payload?.cctvs;
  if(!Array.isArray(rows)||rows.length>15000)throw Error("Invalid dataset");
  const out=[];
  for(const row of rows){
    if(!row||typeof row!=="object")continue;
    const num=v=>typeof v==="number"?v:typeof v==="string"&&/^[-+]?\d+(?:\.\d+)?$/.test(v.trim())?Number(v):NaN;
    const lat=num(row.PositionLat??row.Position?.PositionLat),lon=num(row.PositionLon??row.Position?.PositionLon);
    if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat<20||lat>28||lon<115||lon>125)continue;
    const item={PositionLat:lat,PositionLon:lon};
    for(const k of fields){
      const v=row[k];if(typeof v==="string"&&v.length<=2048||typeof v==="number"&&Number.isFinite(v))item[k]=v;
    }
    if(![item.VideoStreamURL,item.VideoImageURL,item.ImageURL].some(v=>typeof v==="string"&&/^https?:\/\//i.test(v)))continue;
    out.push(item);
  }
  if(rows.length&&!out.length)throw Error("No valid camera rows");
  return out;
}
function containsSecret(body,secrets){
  return secrets.some(v=>typeof v==="string"&&v&&(body.includes(v)||body.includes(encodeURIComponent(v))||body.includes(JSON.stringify(v).slice(1,-1))));
}
export function createTdxRelay({boundedText,headers,deny}){
  // Per-isolate token, shared concurrent token exchange. Never use Cache API
  // or DO storage for bearer tokens; key changes invalidate the local copy.
  let auth=null;
  async function getToken(id,secret){
    if(auth?.id!==id||auth?.secret!==secret)auth={id,secret,token:null,expires:0,flight:null};
    const entry=auth;
    if(entry.token&&Date.now()<entry.expires)return entry.token;
    if(!entry.flight)entry.flight=(async()=>{
      const r=await fetch(tokenUrl,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded","Accept":"application/json"},body:new URLSearchParams({grant_type:"client_credentials",client_id:id,client_secret:secret}),signal:AbortSignal.timeout(6500),redirect:"error",cache:"no-store"});
      if(!r.ok){await r.body?.cancel().catch(()=>{});throw Object.assign(Error("Token exchange failed"),{status:r.status})}
      const obj=JSON.parse(await boundedText(r,32*1024)),token=obj?.access_token,seconds=obj?.expires_in;
      if(typeof token!=="string"||!/^[A-Za-z0-9._~+\/-]{20,8192}$/.test(token)||!Number.isFinite(seconds)||seconds<=0||token===id||token===secret)throw Error("Invalid token");
      entry.token=token;
      entry.expires=Date.now()+Math.max(0,Math.min(seconds-60,3600))*1000;
      return token;
    })();
    try{return await entry.flight}finally{entry.flight=null}
  }
  const limited=after=>new Response(null,{status:429,headers:{...headers,"Retry-After":after}});
  return async function serveTdx(req,env,path,account,relayKind="camera"){
    const rail=relayKind==="rail"?railRoute(path):null,road=relayKind==="road"?roadRoute(path):null,parking=relayKind==="parking"?parkingRoute(path):null;
    if((relayKind==="rail"?!rail:relayKind==="road"?!road:relayKind==="parking"?!parking:!isTdxCameraPath(path))||req.method!=="GET")return deny(404);
    // Opt-in after administrator checks actual TDX free plan and limits.
    if(env.TDX_ENABLE!=="1"||rail&&(rail.kind==="afr"?env.TDX_AFR_ENABLE!=="1":env.TDX_RAIL_ENABLE!=="1")||road&&env.TDX_ROAD_ENABLE!=="1"||parking&&env.TDX_PARKING_ENABLE!=="1"||!validSecret(env.TDX_CLIENT_ID)||!validSecret(env.TDX_CLIENT_SECRET))return deny(503);
    const id=env.TDX_CLIENT_ID,secret=env.TDX_CLIENT_SECRET;
    try {
      const {success}=await env.LIMIT.limit({key:"tdx:"+account});
      if(success!==true)return success===false?limited("60"):deny(503);
    } catch{return deny(503)}
    const budget=await reservePrivateQuota(env,account,"tdx");
    if(budget!==200)return budget===429?limited(utcQuotaRetryAfter()):deny(budget);
    const cacheKey=new Request(new URL((parking?"/_internal-cache/tdx-parking-v1/":road?"/_internal-cache/tdx-road-v1/":rail?"/_internal-cache/tdx-rail-v1/":"/_internal-cache/tdx-camera-v1/")+path,req.url));
    try{
      const hit=await caches.default.match(cacheKey);
      if(hit)return new Response(hit.body,{headers:{...headers,"Content-Type":"application/json"}});
    }catch{}
    try{
      const token=await getToken(id,secret);
      const r=await fetch(parking?parking.url:road?road.url:rail?rail.url:root+"/api/basic/v2/Road/Traffic/CCTV/"+path+"?$format=JSON",{method:"GET",headers:{"Authorization":"Bearer "+token,"Accept":"application/json"},signal:AbortSignal.timeout(10000),redirect:"error",cache:"no-store"});
      if(r.status===401||r.status===403){
        if(auth?.token===token){auth.token=null;auth.expires=0}
        await r.body?.cancel().catch(()=>{});return deny(503);
      }
      if(r.status===429){await r.body?.cancel().catch(()=>{});return limited("60")}
      if(!r.ok){await r.body?.cancel().catch(()=>{});return deny(503)}
      const raw=await boundedText(r,parking||road||rail?512*1024:8*1024*1024);
      if(containsSecret(raw,[id,secret,token]))return deny(502);
      let body;
      try{body=JSON.stringify(parking?projectParking(JSON.parse(raw),parking):road?projectRoad(JSON.parse(raw),road):rail?projectRail(JSON.parse(raw),rail):projectRows(JSON.parse(raw)))}catch{return deny(502)}
      if(containsSecret(body,[id,secret,token]))return deny(502);
      try{await caches.default.put(cacheKey,new Response(body,{headers:{"Content-Type":"application/json","Cache-Control":"public,max-age="+(parking?parking.ttl:road?road.ttl:rail?rail.ttl:1800)}}))}catch{}
      return new Response(body,{headers:{...headers,"Content-Type":"application/json"}});
    }catch(error){return error?.status===429?limited("60"):deny(503)}
  };
}
