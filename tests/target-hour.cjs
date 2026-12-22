const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");
async function targetHourRegression(){
  const ctx=vm.createContext({console,AbortController,URLSearchParams,setTimeout,clearTimeout,
    localStorage:{getItem:()=>null,setItem:()=>{}},STORAGE_KEY_WX_CACHE:"test",isBrowserOnline:true});
  for(const file of ["js/api/forecast-schema.js","js/api/cache.js","js/api/openmeteo.js"])
    vm.runInContext(fs.readFileSync(path.join(__dirname,"..",file),"utf8"),ctx);
  await vm.runInContext(`(async()=>{
    const insist=(value,message)=>{if(!value)throw Error(message)};
    const today=new Date(Date.now()+28800000).toISOString().slice(0,10);
    const tomorrow=new Date(Date.parse(today+"T00:00Z")+86400000).toISOString().slice(0,10);
    const first=today+"T12:00", target=tomorrow+"T17:00";
    const lat=25.1805,lon=121.4212,key=weatherPointKey(lat,lon);
    const make=(times,values)=>({latitude:lat,longitude:lon,utc_offset_seconds:28800,
      hourly:{time:times,temperature_2m:values},hourly_units:{temperature_2m:"°C"}});
    const sparse=normalizeOpenMeteo(make([first],[10]),lat,lon);
    wxCache.set(key,sparse);
    let calls=0;
    safeOpenMeteoFetch=async()=>{calls++;return make([first,target],[10,0])};
    insist(await fetchHourlyWithFallback(lat,lon,{targetHour:first})===sparse&&calls===0,"present hour must reuse cache");
    const [a,b]=await Promise.all([fetchHourlyWithFallback(lat,lon,{targetHour:target}),fetchHourlyWithFallback(lat,lon,{targetHour:target})]);
    insist(calls===1&&a===b&&a.temperature_2m[1]===0,"missing target hour must recover exactly once, zero valid");
    insist(hasForecastHour(a,target)&&!hasForecastHour(a,tomorrow+"T16:00"),"must not substitute adjacent time");
    wxCache.set(key,sparse);
    insist(await fetchHourlyWithFallback(lat,lon,{targetHour:target})===sparse&&calls===1,"point retry budget");
    missingHourAttempts.clear();
    const met={...sparse,_source:"MET Norway"};
    wxCache.set(key,met);
    isBrowserOnline=false;
    insist(await fetchHourlyWithFallback(lat,lon,{targetHour:target})===met&&calls===1,"offline no request");
    isBrowserOnline=true;openMeteoCooldownUntil=Date.now()+60000;
    insist(await fetchHourlyWithFallback(lat,lon,{targetHour:target})===met&&calls===1,"429 cooldown no request");
    openMeteoCooldownUntil=0;
    safeOpenMeteoFetch=async()=>{calls++;throw Error("503")};
    fetchMetNorwayHourly=async()=>{throw Error("must not retry fallback for cached gap")};
    let failure=false;
    try{await fetchHourlyWithFallback(lat,lon,{targetHour:target})}catch(e){failure=e.message.includes("保留原有效預報")}
    insist(failure&&wxCache.get(key)===met&&calls===2,"failed gap recovery retains sparse MET");
    insist(await fetchHourlyWithFallback(lat,lon,{targetHour:target})===met&&calls===2,"failed gap recovery is bounded");
    missingHourAttempts.clear();
    safeOpenMeteoFetch=async()=>{calls++;return make([first,target],[10,null])};
    const missing=await fetchHourlyWithFallback(lat,lon,{targetHour:target});
    insist(!hasForecastHour(missing,target)&&calls===3,"all-null row stays missing");
    insist(await fetchHourlyWithFallback(lat,lon,{targetHour:target})===missing&&calls===3,"no loop on unavailable hour");
    missingHourAttempts.clear();
    insist(await fetchHourlyWithFallback(lat,lon,{targetHour:"2099-01-01T17:00"})===missing&&calls===3,"outside range no request");
  })()`,ctx);
  assert.ok(true);
  console.log("PASS: missing forecast hour recovery, exact values, single-flight, offline, cooldown and bounded retry");
}
module.exports=targetHourRegression;
if(require.main===module)targetHourRegression().catch(e=>{console.error(e);process.exitCode=1});
