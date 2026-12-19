import { utcQuotaRetryAfter } from "./quota.mjs";

// Source synchronized with the deployed structured-response worker (brief-v4).
// Keep the UI response contract at version 2. Origin is a browser CORS check,
// not authentication; account authorization and global quota remain separate work.
const origin = "https://funwei.github.io";
const maxBodyBytes = 1024;
const limits = {hour:[0,23],low:[0,100],mid:[0,100],high:[0,100],rain:[0,100],wind:[0,500],sun:[-90,90],moon:[-90,90],illumination:[0,100],galaxy:[-90,90],spread:[-10,90],altitude:[-500,9000]};

async function readInput(req) {
  // Content-Length may be absent (streamed requests) and is not a substitute
  // for measuring the actual body. Never buffer more than the accepted limit.
  const declared = req.headers.get("Content-Length");
  if (declared !== null) {
    if (!/^\d+$/.test(declared)) return {status:400};
    if (Number(declared)>maxBodyBytes) return {status:413};
  }
  if (!req.body) return {status:400};
  const reader = req.body.getReader();
  const bytes = new Uint8Array(maxBodyBytes);
  let length=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      if (length+value.byteLength>maxBodyBytes) {
        reader.cancel().catch(()=>{});
        return {status:413};
      }
      bytes.set(value,length);
      length+=value.byteLength;
    }
    const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,length)));
    if (!data || typeof data!=="object" || Array.isArray(data) ||
        Object.keys(data).length!==Object.keys(limits).length) return {status:400};
    const input={};
    for (const [k,[min,max]] of Object.entries(limits)) {
      if (!Object.hasOwn(data,k)) return {status:400};
      const n=data[k];
      if (k==="altitude" && n===null) {input[k]=null;continue}
      if (!Number.isFinite(n) || n<min || n>max || (k==="hour" && !Number.isInteger(n))) return {status:400};
      input[k]=Math.round(n*10)/10;
    }
    return {input};
  } catch {
    return {status:400};
  } finally {
    reader.releaseLock();
  }
}

export async function handleBrief(req,env,{allowedOrigin=origin,pathname="/brief",authorize=null,cors=true,rateKey=null}={}) {
    if (req.headers.get("Origin")!==allowedOrigin || new URL(req.url).pathname!==pathname) return new Response(null,{status:403});
    const headers={"Cache-Control":"no-store",...(cors?{"Access-Control-Allow-Origin":allowedOrigin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type"}:{})};
    const reply=(status,body={},extra={})=>Response.json(body,{status,headers:{...headers,...extra}});
    if (req.method==="OPTIONS") return new Response(null,{status:204,headers});
    if (req.method!=="POST" || req.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase()!=="application/json") return reply(405);
    const {input,status}=await readInput(req);
    if (status) return reply(status);
    try {
      // Every valid POST counts, even a cache hit. OPTIONS and rejected
      // input do not consume the rate limit. This is only a per-IP,
      // per-location approximate limit, not authorization or a global quota.
      const {success}=await env.LIMIT.limit({key:rateKey||req.headers.get("CF-Connecting-IP")||"unknown"});
      if (success===false) return authorize?reply(429,{code:"rate_limited"},{"Retry-After":"60"}):reply(429);
      if (success!==true) return reply(503);
      if (authorize) {
        const status=await authorize();
        if(status!==200)return status===429?reply(429,{code:"daily_quota"},{"Retry-After":utcQuotaRetryAfter()}):reply(503);
      }
      // Version the cache independently of the publicly consumed response shape.
      const key=new Request(allowedOrigin+"/tw-sunsurveyor/brief-v5?"+new URLSearchParams(input));
      const cached=await caches.default.match(key);
      if (cached) return reply(200,await cached.json());
      const themes={wait:"暫緩出發，先看最新雲況"};
      if (input.sun>=-6) themes.landscape="一般風景，可留意雲層變化";
      if (Math.abs(input.sun)<=8) themes.twilight="晨昏光景，需確認地平線雲層";
      if (input.sun<=-18 && input.galaxy>0 && input.moon<=0) themes.galaxy="可評估銀河拍攝，仍需確認雲況及光害";
      if (input.sun<=-18) themes.night="可評估夜景拍攝";
      if (input.altitude!==null && input.altitude>=600 && input.low>=45) themes.sea="可觀察雲海條件，需確認雲底與逆溫";
      const factors={
        cloud:`低雲 ${input.low}%、中雲 ${input.mid}%、高雲 ${input.high}%`,
        rain:`降雨機率 ${input.rain}%`,
        wind:`風速 ${input.wind} km/h`,
        moisture:`露點差 ${input.spread}°C`
      };
      if (input.moon>0) factors.moon=`月面照明 ${input.illumination}%、月亮仰角 ${input.moon}°`;
      const result=await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast",{
        messages:[
          {role:"system",content:'You are a Taiwan landscape photography advisor. Select the most appropriate theme and the most important limiting factor using only the provided allowed keys and weather values. Prefer wait when conditions are unfavorable. Output only JSON: {"theme":"allowed theme key","factor":"allowed factor key"}. No other content.'},
          {role:"user",content:JSON.stringify({input,themes,factors})}
        ],
        max_tokens:120,temperature:0.1,
        response_format:{type:"json_schema",json_schema:{type:"object",properties:{
          theme:{type:"string",enum:Object.keys(themes)},factor:{type:"string",enum:Object.keys(factors)}
        },required:["theme","factor"],additionalProperties:false}}
      });
      let choice;
      try {
        choice=typeof result?.response==="object"?result.response:JSON.parse(result?.response?.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,""));
      } catch {return reply(502)}
      if (!choice || typeof choice!=="object" || Array.isArray(choice) ||
          Object.keys(choice).length!==2 || typeof choice.theme!=="string" || typeof choice.factor!=="string" ||
          !Object.hasOwn(themes,choice.theme) || !Object.hasOwn(factors,choice.factor)) return reply(502);
      const facts=input.sun>=0?"白天，無法觀測銀河":input.sun>-18?"晨昏暮光，天空尚未完全黑暗":input.galaxy<=0?"銀心在地平線下":input.moon>0?"月亮在地平線上":"銀心在地平線上、月亮在地平線下";
      const body={version:2,text:`AI 建議｜${themes[choice.theme]}。
優先留意｜${factors[choice.factor]}。
天文條件｜${facts}。
請出發前確認即時雲圖、現場能見度及安全。`};
      await caches.default.put(key,Response.json(body,{headers:{"Cache-Control":"public,max-age=1800"}})).catch(()=>{});
      return reply(200,body);
    } catch {return reply(503)}
}
export default {fetch:(req,env)=>handleBrief(req,env)};
