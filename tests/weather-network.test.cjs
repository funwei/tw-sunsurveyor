const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
function harness(){
  const c=vm.createContext({console,AbortController,URL,Response,setTimeout,clearTimeout,localStorage:{getItem:()=>null,setItem(){}},STORAGE_KEY_WX_CACHE:"test",isBrowserOnline:true});
  vm.runInContext(fs.readFileSync("js/api/cache.js","utf8")+"\n"+fs.readFileSync("js/api/openmeteo.js","utf8"),c);
  return {c,run:s=>vm.runInContext(s,c)};
}
test("offline accepts only fresh same-point cache and makes zero requests",async()=>{
  const {c,run}=harness();let calls=0;c.fetch=async()=>{calls++;throw Error("network")};
  c.isBrowserOnline=false;
  run('wxCache.set(weatherPointKey(25,121),{time:["2026-12-20T05:00"],_received:Date.now()})');
  assert.ok(await run("fetchHourlyWithFallback(25,121)"));
  await assert.rejects(run("fetchHourlyWithFallback(25.01,121)"),/離線/);
  await assert.rejects(run('safeOpenMeteoFetch("https://example.invalid")'),/離線/);
  await assert.rejects(run("fetchMetNorwayHourly(25,121)"),/離線/);
  run('wxCache.get(weatherPointKey(25,121))._received=Date.now()-31*60000');
  await assert.rejects(run("fetchHourlyWithFallback(25,121)"),/離線/);
  assert.equal(calls,0);
});
test("MET timeout applies to fetch and releases in-flight task; no retry loop",async()=>{
  const {c,run}=harness();let calls=0;
  c.setTimeout=(fn,n)=>setTimeout(fn,Math.min(n,5));
  c.fetch=async(url,{signal})=>{
    calls++;
    if(String(url).includes("open-meteo"))return new Response(null,{status:503});
    return new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(Error("abort")),{once:true}));
  };
  await assert.rejects(run("fetchHourlyWithFallback(25,121)"),/逾時/);
  assert.equal(calls,2);assert.equal(run("wxInFlight.size"),0);assert.equal(run("wxCache.has(weatherPointKey(25,121))"),false);
});
test("fallback rejects empty and invalid-date datasets; valid degraded model preserves absent layers",async()=>{
  const {c,run}=harness();
  c.fetch=async()=>Response.json({properties:{timeseries:[]}});
  await assert.rejects(run("fetchMetNorwayHourly(25,121)"),/暫無資料/);
  c.fetch=async()=>Response.json({properties:{timeseries:[{time:"invalid"}]}});
  await assert.rejects(run("fetchMetNorwayHourly(25,121)"),/暫無有效預報/);
  c.fetch=async()=>Response.json({properties:{timeseries:[{time:"2026-12-19T21:00:00Z",data:{instant:{details:{air_temperature:12,relative_humidity:90,wind_speed:2,cloud_area_fraction:70}}}}]}});
  const w=await run("fetchMetNorwayHourly(25,121)");
  assert.equal(w.time[0],"2026-12-20T05:00");assert.equal(w.wind_speed_10m[0],7.2);
  assert.equal(w.cloud_cover_low[0],null);assert.equal(w.visibility[0],null);
});
