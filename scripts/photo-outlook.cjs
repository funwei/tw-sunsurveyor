// Generate one shared snapshot from public built-in locations only.
// A failed or incomplete refresh must never replace the last successful file.
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const {randomUUID} = require("node:crypto");
const root = path.resolve(__dirname,"..");
const maxBodyBytes = 4_000_000;
const units = {
  temperature_2m:"°C",relative_humidity_2m:"%",dew_point_2m:"°C",
  precipitation_probability:"%",cloud_cover_low:"%",cloud_cover_mid:"%",cloud_cover_high:"%",
  wind_speed_10m:"km/h",wind_direction_10m:"°"
};

function loadContext() {
  const ctx = vm.createContext({URLSearchParams,
    RAD:Math.PI/180, DEG:180/Math.PI, astroThemeMode:"day",
    fmtMinToHHMM:m=>String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0")
  });
  for(const p of ["data/spots","map/astronomy","photo/scoring","photo/outlook-data"])
    vm.runInContext(fs.readFileSync(path.join(root,"js",p+".js"),"utf8"),ctx);
  return ctx;
}

async function boundedJson(response) {
  const size=Number(response.headers.get("content-length"));
  if(size>maxBodyBytes) {
    await response.body?.cancel().catch(()=>{});
    throw Error("Forecast body exceeds limit");
  }
  if(!response.body)throw Error("Empty forecast body");
  const reader=response.body.getReader();
  const chunks=[];let total=0;
  try {
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>maxBodyBytes){
        await reader.cancel().catch(()=>{});
        throw Error("Forecast body exceeds limit");
      }
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks,total).toString("utf8"));
  }finally{reader.releaseLock()}
}

async function fetchBatch(url,{fetchImpl=fetch,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}) {
  // One bounded retry for network/timeout and server 5xx only. Do not retry
  // 429, 4xx, invalid JSON or malformed forecast payloads in this execution.
  for(let attempt=0;attempt<2;attempt++){
    let response;
    try{
      response=await fetchImpl(url,{signal:AbortSignal.timeout(30000),redirect:"error"});
    }catch(error){
      if(attempt===0 && (error instanceof TypeError || ["TimeoutError","AbortError"].includes(error?.name))){
        await sleep(1000);continue;
      }
      throw error;
    }
    if(response.ok)return boundedJson(response);
    await response.body?.cancel().catch(()=>{});
    if(attempt===0 && [500,502,503,504].includes(response.status)){
      await sleep(1000);continue;
    }
    throw Error("Open-Meteo HTTP "+response.status);
  }
  throw Error("Open-Meteo retry exhausted");
}

function validateBatch(ctx,batch,data,days) {
  if(batch.length===1 && data && !Array.isArray(data))data=[data];
  if(!Array.isArray(data)||data.length!==batch.length)throw Error("Unexpected forecast count");
  const times=days.flatMap(d=>Array.from({length:24},(_,h)=>d+"T"+String(h).padStart(2,"0")+":00"));
  for(const [index,spot] of batch.entries()){
    const sample=data[index];
    if(!sample || sample.utc_offset_seconds!==28800 ||
       !Number.isFinite(sample.latitude)||!Number.isFinite(sample.longitude) ||
       Math.abs(sample.latitude-spot.lat)>=.25||Math.abs(sample.longitude-spot.lon)>=.25)
      throw Error("Unexpected forecast grid or time zone");
    const hourly=sample.hourly;
    if(!Array.isArray(hourly?.time)||hourly.time.length!==times.length ||
       !hourly.time.every((t,i)=>t===times[i]))throw Error("Unexpected forecast date or hour sequence");
    for(const key of ctx.photoWeatherKeys()){
      if(sample.hourly_units?.[key]!==units[key])throw Error("Unexpected forecast unit: "+key);
      if(!Array.isArray(hourly[key])||hourly[key].length!==times.length)throw Error("Incomplete forecast field: "+key);
      if(hourly[key].some(v=>v!==null&&!ctx.validPhotoWeatherValue(key,v)))throw Error("Invalid forecast value: "+key);
    }
  }
  return data;
}

async function exportOutlook({ctx=loadContext(),spots=vm.runInContext("TAIWAN_SPOTS",ctx),dest=path.join(root,"data/photo-outlook.json"),clock=Date.now,fetchImpl=fetch,sleep}={}) {
  const unique=new Set(spots.map(s=>s.lat+"_"+s.lon));
  if(!spots.length||unique.size!==spots.length)throw Error("Empty or duplicate built-in locations");
  // received is the start of acquisition (earliest possible sample age).
  const result=ctx.newOutlook(clock());
  for(let start=0;start<spots.length;start+=20){
    const batch=spots.slice(start,start+20);
    const raw=await fetchBatch(ctx.outlookQuery(batch),{fetchImpl,sleep});
    ctx.addOutlookBatch(result,batch,validateBatch(ctx,batch,raw,result.days));
  }
  if(Object.keys(result.points).length!==unique.size||
     ![...unique].every(k=>result.points[k]?.periods?.length===14&&
       result.points[k].periods.some(e=>Number.isFinite(e.fire)||e.warning)))
    throw Error("Forecast snapshot incomplete or contains unusable locations");
  const finished=clock();
  if(!Number.isFinite(finished)||finished<result.received||finished-result.received>=30*60000||
    new Date(finished+28800000).toISOString().slice(0,10)!==result.days[0])
    throw Error("Forecast refresh expired or crossed Taiwan civil day");
  result.updatedAt=new Date(finished).toISOString();
  result.expectedPointCount=spots.length;
  result.pointCount=Object.keys(result.points).length;
  const temp=dest+"."+randomUUID()+".tmp";
  try{
    fs.writeFileSync(temp,JSON.stringify(result)+"\n",{flag:"wx"});
    fs.renameSync(temp,dest);
  }finally{if(fs.existsSync(temp))fs.unlinkSync(temp)}
  return result;
}

module.exports={loadContext,fetchBatch,validateBatch,exportOutlook};
if(require.main===module){
  exportOutlook().then(result=>console.log(result.pointCount,"locations",result.days,"updatedAt",result.updatedAt))
    .catch(err=>{console.error("Forecast snapshot not replaced:",err.message);process.exitCode=1});
}
