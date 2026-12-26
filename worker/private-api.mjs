// Direct Worker invocation only. Cloudflare's Static Assets router does not
// propagate ctx.access. The private build embeds only browser assets instead.
import { handleBrief } from "./brief.mjs";
import {createTdxRelay,validSecret} from "./tdx.mjs";
import { reservePrivateQuota,utcQuotaRetryAfter } from "./quota.mjs";

const cwaIds = new Set(["O-A0001-001","O-A0003-001","F-A0021-001","F-D0047-095",
  ...Array.from({length:22},(_,i)=>"F-D0047-"+String(i*4+3).padStart(3,"0"))]);
const publicData = new Set(["/data/photo-outlook.json","/data/thb-cameras.json"]);
const publicRoot = "https://funwei.github.io/tw-sunsurveyor";
const cwaRoot = "https://opendata.cwa.gov.tw/api/v1/rest/datastore/";
const encoder = new TextEncoder();
const responseHeaders = {"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};
const deny = (status) => new Response(null,{status,headers:responseHeaders});
const emailPattern = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

async function verifiedAccount(env, ctx) {
  // Trust only the runtime Access identity, never user-supplied JWT or email headers.
  if (!ctx?.access || typeof ctx.access.getIdentity !== "function") return {status:403};
  try {
    const list = JSON.parse(env.ALLOWED_EMAILS);
    if (!Array.isArray(list) || !list.length || list.length>50 ||
        !list.every(x=>typeof x==="string" && x.length<=254 && emailPattern.test(x.trim())))
      return {status:503};
    const identity = await ctx.access.getIdentity();
    const email = typeof identity?.email === "string" ? identity.email.trim().toLowerCase() : "";
    if (!emailPattern.test(email) || !list.some(x=>x.trim().toLowerCase()===email)) return {status:403};
    if (typeof env.ACCOUNT_HASH_KEY!=="string" || encoder.encode(env.ACCOUNT_HASH_KEY).length<32) return {status:503};
    const key=await crypto.subtle.importKey("raw",encoder.encode(env.ACCOUNT_HASH_KEY),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    const digest=new Uint8Array(await crypto.subtle.sign("HMAC",key,encoder.encode(email)));
    return {account:Array.from(digest,b=>b.toString(16).padStart(2,"0")).join("")};
  } catch { return {status:503}; }
}

async function boundedText(response, maxBytes) {
  if (!response.body) throw Error("No body");
  const size=response.headers.get("Content-Length");
  if (size!==null && (!/^\d+$/.test(size)||Number(size)>maxBytes)) {
    await response.body.cancel().catch(()=>{});
    throw Error("Too large");
  }
  const read=response.body.getReader(), chunks=[];
  let bytes=0;
  try {
    for (;;) {
      const {done,value}=await read.read();
      if(done) break;
      bytes+=value.byteLength;
      if(bytes>maxBytes){read.cancel().catch(()=>{});throw Error("Too large")}
      chunks.push(value);
    }
    const joined=new Uint8Array(bytes);
    let offset=0;
    for(const chunk of chunks){joined.set(chunk,offset);offset+=chunk.byteLength}
    return new TextDecoder("utf-8",{fatal:true}).decode(joined);
  } finally {read.releaseLock()}
}

// Reject empty (or unsupported) tide datasets before caching. The browser
// additionally checks coordinates, dates, conflicts and datum heights.
function tideHasEvents(records) {
  const array=v=>Array.isArray(v)?v:v&&typeof v==="object"?[v]:[];
  const prop=(o,k)=>o?.[k]??o?.[k[0].toLowerCase()+k.slice(1)];
  const rows=Array.isArray(records)?records:array(prop(records,"TideForecasts")??records)
    .flatMap(g=>array(prop(g,"Location")));
  const validEvent=e=>["滿潮","乾潮"].includes(prop(e,"Tide"))&&
    typeof prop(e,"DateTime")==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?\+08:00$/.test(prop(e,"DateTime"));
  return rows.some(l=>typeof prop(l,"LocationId")==="string"&&/^\d{8}$/.test(prop(l,"LocationId"))&&
    prop(l,"Latitude")!=null&&prop(l,"Longitude")!=null&&
    (validEvent(l)||array(prop(l,"TimePeriods")).flatMap(p=>array(prop(p,"Daily")))
      .some(d=>array(prop(d,"Time")).some(validEvent))));
}

// Reject unsupported coastal response formats/empty lists before caching.
// The client also verifies exact timestamps, coordinates and field values.
function marineHasSamples(records) {
  const list=v=>Array.isArray(v)?v:v&&typeof v==="object"?[v]:[];
  const prop=(o,k)=>o?.[k]??o?.[k[0].toLowerCase()+k.slice(1)];
  const numeric=(v,lo,hi)=>
    (typeof v==="number"||typeof v==="string"&&/^[+-]?\d+(?:\.\d+)?$/.test(v.trim()))&&Number.isFinite(Number(v))&&Number(v)>=lo&&Number(v)<=hi;
  const direction=v=>typeof v==="string"&&/^(?:(?:正?[東南西北]|東北|東南|西北|西南)(?:風|浪)?|N|NE|E|SE|S|SW|W|NW)$/.test(v.trim());
  const timestamp=v=>{
    if(typeof v!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:00(?::00)?\+08:00$/.test(v)||Number(v.slice(11,13))%3!==0)return false;
    const time=Date.parse(v);
    return Number.isFinite(time)&&new Date(time+28800000).toISOString().slice(0,16)===v.slice(0,16);
  };
  return list(prop(records,"Locations")).flatMap(g=>list(prop(g,"Location"))).some(l=>
    typeof prop(l,"Geocode")==="string"&&/^\d{8}$/.test(prop(l,"Geocode"))&&
    numeric(prop(l,"Latitude"),20,28)&&numeric(prop(l,"Longitude"),115,124)&&
    list(prop(l,"WeatherElement")).flatMap(e=>list(prop(e,"Time"))).some(t=>
      timestamp(prop(t,"DataTime"))&&list(prop(t,"ElementValue")).some(v=>
        numeric(prop(v,"WaveHeight"),0,30)||numeric(prop(v,"WavePeriod"),0,40)||
        numeric(prop(v,"WindSpeed"),0,100)||direction(prop(v,"WaveDirection"))||direction(prop(v,"WindDirection")))));
}
const cwaKey=key=>typeof key==="string"?key.trim():"";
const cwaKeyConfigured=key=>/^CW[AB]-[A-Za-z0-9-]{20,100}$/.test(cwaKey(key));
// Fixed codes only: distinguish provider failures from Cloudflare Access denial.
const cwaUnavailable=code=>new Response(null,{status:503,headers:{...responseHeaders,"X-CWA-Error":code}});
function cwaCacheTTL(id,requestedAt,now=Date.now()){
  if(id==="F-A0021-001")return 3600;
  if(!/^F-D0047-\d+$/.test(id)||id==="F-D0047-095")return 300;
  // Never cache the previous township forecast across a scheduled CWA release.
  const cycle=21600000,offset=12600000;
  const next=(Math.floor((requestedAt-offset)/cycle)+1)*cycle+offset;
  return Math.max(0,Math.min(300,Math.floor((next-now)/1000)));
}
// Read-only configuration snapshot for an already verified invited account.
// No secret values, identity, quota balance, network requests or token exchange.
function privateConfigStatus(env){
  const limited=typeof env.LIMIT?.limit==="function"&&typeof env.QUOTA?.idFromName==="function"&&typeof env.QUOTA?.get==="function";
  const tdx=env.TDX_ENABLE!=="1"?"disabled":validSecret(env.TDX_CLIENT_ID)&&validSecret(env.TDX_CLIENT_SECRET)&&limited?"configured":"incomplete";
  const mode=flag=>tdx==="disabled"||flag!=="1"?"disabled":tdx;
  return {version:1,cwa:limited&&cwaKeyConfigured(env.CWA_API_KEY)?"configured":"incomplete",
    ai:limited&&typeof env.AI?.run==="function"?"configured":"incomplete",tdx};
}
async function serveCwa(req,env,id,account) {
  const key=cwaKey(env.CWA_API_KEY);
  if(!cwaKeyConfigured(key)) return cwaUnavailable("key-config");
  try {
    const {success}=await env.LIMIT.limit({key:"cwa:"+account});
    if(success!==true)return success===false?new Response(null,{status:429,headers:{...responseHeaders,"Retry-After":"60"}}):deny(503);
  } catch {return deny(503)}
  const budget=await reservePrivateQuota(env,account,"cwa");
  if(budget!==200)return budget===429?new Response(null,{status:429,headers:{...responseHeaders,"Retry-After":utcQuotaRetryAfter()}}):deny(budget);
  // The cache is shared only after account verification and quota. Dataset ID
  // is allow-listed; no client-provided URL, authorization, or query parameters.
  const cacheKey=new Request(new URL("/_internal-cache/cwa-v2/"+id,req.url));
  try {
    const hit=await caches.default.match(cacheKey);
    if(hit) return new Response(hit.body,{headers:{...responseHeaders,"Content-Type":"application/json"}});
  } catch {/* A cache outage is not permission to bypass the quota. */}
  try {
    const requestedAt=Date.now();
    const upstream=await fetch(cwaRoot+id+"?format=JSON",{
      method:"GET",headers:{"Authorization":key,"Accept":"application/json"},
      redirect:"error",signal:AbortSignal.timeout(12000),cache:"no-store"
    });
    if(upstream.status===429){
      await upstream.body?.cancel().catch(()=>{});
      return new Response(null,{status:429,headers:{...responseHeaders,"Retry-After":"60"}});
    }
    if(!upstream.ok){
      await upstream.body?.cancel().catch(()=>{});
      return [401,403].includes(upstream.status)?cwaUnavailable("upstream-auth"):deny(503);
    }
    const raw=await boundedText(upstream,12*1024*1024);
    const data=JSON.parse(raw), records=data?.records;
    const rows=id.startsWith("O-")?records?.Station??records?.station:records?.Locations??records?.locations;
    const nonempty=id==="F-A0021-001"?tideHasEvents(records):id==="F-D0047-095"?marineHasSamples(records):Array.isArray(rows)&&rows.length>0;
    if(!(data?.success===true||data?.success==="true")||!nonempty) return deny(502);
    const body=JSON.stringify({success:"true",records});
    // The service should never echo the credential, even in a malformed payload.
    if(body.includes(key))return deny(502);
    const safeHeaders={"Content-Type":"application/json"};
    try {
      const ttl=cwaCacheTTL(id,requestedAt);
      if(ttl>0)await caches.default.put(cacheKey,new Response(body,{headers:{...safeHeaders,"Cache-Control":"public,max-age="+ttl}}));
    } catch {}
    return new Response(body,{headers:{...safeHeaders,...responseHeaders}});
  } catch { return deny(503); }
}

export function privateWorker(assets) {
  const serveTdx=createTdxRelay({boundedText,headers:responseHeaders,deny});
  return {
    async fetch(req,env,ctx) {
      const url=new URL(req.url);
      if(url.protocol!=="https:")return deny(403);
      const {status,account}=await verifiedAccount(env,ctx);
      if(status)return deny(status);
      const path=url.pathname;
      if(path.startsWith("/api/")){
        // Same-origin APIs; a cross-origin caller cannot use a logged-in browser
        // as the application. There is deliberately no Access-Control-Allow-Origin override.
        const origin=req.headers.get("Origin"),site=req.headers.get("Sec-Fetch-Site");
        if((origin && origin!==url.origin)||(site && !["same-origin","none"].includes(site)))return deny(403);
        if(url.search)return deny(400);
        if(path==="/api/status"){
          if(req.method!=="GET")return deny(405);
          return new Response(JSON.stringify(privateConfigStatus(env)),{headers:{...responseHeaders,"Content-Type":"application/json"}});
        }
        if(path==="/api/brief") {
          return handleBrief(req,env,{
            allowedOrigin:url.origin,pathname:path,
            authorize:()=>reservePrivateQuota(env,account,"brief"),cors:false,rateKey:"brief:"+account
          });
        }
        if(path.startsWith("/api/tdx/cctv/"))return serveTdx(req,env,path.slice("/api/tdx/cctv/".length),account);
        const id=path.slice("/api/cwa/".length);
        if(path.startsWith("/api/cwa/") && cwaIds.has(id) && req.method==="GET")
          return serveCwa(req,env,id,account);
        return deny(404);
      }
      if(req.method!=="GET" && req.method!=="HEAD")return deny(405);
      // No HTTP proxy for application code or arbitrary resources: only these two
      // public, dynamically refreshed JSON files are fetched from the existing Pages site.
      if(publicData.has(path)){
        try {
          const r=await fetch(publicRoot+path,{method:req.method,redirect:"error",signal:AbortSignal.timeout(6500),headers:{"Accept":"application/json"}});
          if(!r.ok)return deny(503);
          if(req.method==="HEAD")return new Response(null,{headers:{...responseHeaders,"Content-Type":"application/json"}});
          const raw=await boundedText(r,8*1024*1024);
          JSON.parse(raw);
          return new Response(raw,{headers:{...responseHeaders,"Content-Type":"application/json"}});
        } catch{return deny(503)}
      }
      const asset=Object.hasOwn(assets,path==="/"?"/index.html":path)?assets[path==="/"?"/index.html":path]:null;
      if(!asset)return deny(404);
      return new Response(req.method==="HEAD"?null:asset[1],{headers:{...responseHeaders,"Content-Type":asset[0],"X-Frame-Options":"DENY","Vary":"Cookie"}});
    }
  };
}
