const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");
async function targetHourRegression(){
  const ctx=vm.createContext({console,AbortController,URL,URLSearchParams,setTimeout,clearTimeout,
    localStorage:{getItem:()=>null,setItem:()=>{}},STORAGE_KEY_WX_CACHE:"test",isBrowserOnline:true});
  for(const file of ["js/api/forecast-schema.js","js/api/cache.js","js/api/openmeteo.js","js/ui/weather.js"])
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
  await vm.runInContext("(async()=>{\n  const insist=(value,message)=>{if(!value)throw Error(message)};\n  const today=new Date(Date.now()+28800000).toISOString().slice(0,10);\n  const tomorrow=new Date(Date.parse(today+\"T00:00Z\")+86400000).toISOString().slice(0,10);\n  const first=today+\"T12:00\",target=tomorrow+\"T17:00\",lat=25.1805,lon=121.4212,rlat=25.2,rlon=121.45;\n  const point=(a,b,times,values)=>({latitude:a,longitude:b,utc_offset_seconds:28800,hourly:{time:times,temperature_2m:values},hourly_units:{temperature_2m:\"°C\"}});\n  wxCache.clear();wxInFlight.clear();missingHourAttempts.clear();openMeteoCooldownUntil=0;\n  let calls=0;\n  safeOpenMeteoFetch=async url=>{\n    calls++;const u=new URL(url);\n    if(u.searchParams.get(\"latitude\").includes(\",\"))return [point(lat,lon,[first],[10]),point(rlat,rlon,[first],[12])];\n    const a=Number(u.searchParams.get(\"latitude\")),b=Number(u.searchParams.get(\"longitude\"));\n    return point(a,b,[first,target],[a===lat?11:13,0]);\n  };\n  planner={date:tomorrow,clock:\"17:00\",minutes:1020,spot:{lat,lon}};weatherRevision=1;\n  currentWxData=null;remoteWxData=null;lastWxErrorMsg=\"\";\n  renderCompactWeather=()=>{};updateDataModeBanner=()=>{};renderHourlyWeather=()=>{};\n  const probe={lat:rlat,lon:rlon,key:weatherPointKey(rlat,rlon)};\n  await runWeatherForecast(lat,lon,probe,weatherPointKey(lat,lon),1,new AbortController().signal,false,false);\n  insist(calls===3,\"batched gaps must each use a single exact-hour recovery request\");\n  insist(hasForecastHour(currentWxData,target)&&currentWxData.temperature_2m[1]===0,\"local batch gap must recover selected exact hour including zero\");\n  insist(hasForecastHour(remoteWxData,target)&&remoteWxData.temperature_2m[1]===0,\"light-path batch gap must recover selected exact hour including zero\");\n})()",ctx);
  assert.ok(true);
  console.log("PASS: missing forecast hour recovery, exact values, single-flight, offline, cooldown and bounded retry");
}
module.exports=targetHourRegression;
if(require.main===module)targetHourRegression().catch(e=>{console.error(e);process.exitCode=1});
