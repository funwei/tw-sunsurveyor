const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
function harness(){
 const c=vm.createContext({AbortController,URLSearchParams,setTimeout,clearTimeout,console,document:{getElementById:()=>null},isBrowserOnline:true});
 vm.runInContext('let openMeteoCooldownUntil=0;const retryDeadline=r=>Date.now()+Math.max(60000,Number(r.headers.get("Retry-After"))*1000||0);const planner={spot:{lat:25.17,lon:121.44},date:new Date(Date.now()+28800000).toISOString().slice(0,10),clock:"13:00"};const weatherPointKey=(a,b)=>a+","+b,freshForecast=w=>!!w&&Date.now()-w._received<1800000,escapeHtmlStr=s=>String(s),twStamp=()=>"時間";',c);
 for(const p of ["js/ui/common.js","js/api/forecast-schema.js","js/ui/jma.js"])vm.runInContext(fs.readFileSync(p,"utf8"),c);
 return {c,run:s=>vm.runInContext(s,c)};
}
const fixture=()=>({latitude:25.15,longitude:121.4375,utc_offset_seconds:28800,
 hourly_units:{temperature_2m:"°C",precipitation:"mm",cloud_cover_low:"%",cloud_cover_mid:"%",cloud_cover_high:"%",wind_speed_10m:"km/h",wind_direction_10m:"°"},
 hourly:{time:[new Date(Date.now()+28800000).toISOString().slice(0,10)+"T13:00"],temperature_2m:[15.8],precipitation:[0],cloud_cover_low:[39],cloud_cover_mid:[59],cloud_cover_high:[0],wind_speed_10m:[18.6],wind_direction_10m:[46]}});
test("JMA validates point, timezone and native time; zero retained and absent probability stays null",()=>{
 const {c,run}=harness();c.v=fixture();
 let w=run("normalizeJmaComparison(v,25.17,121.44)");
 assert.equal(w._source,"JMA MSM");assert.equal(w.cloud_cover_high[0],0);assert.equal(w.precipitation[0],0);assert.equal(w.precipitation_probability[0],null);
 for(const patch of [{latitude:26},{utc_offset_seconds:0},{hourly:{...fixture().hourly,time:["2020-01-01T13:00"]}}]){c.v={...fixture(),...patch};assert.throws(()=>run("normalizeJmaComparison(v,25.17,121.44)"))}
 assert.equal(run("jmaDomain(22,120.74)"),false);
});
test("JMA query is manual, coalesced, cached, exact-point, and never silently switches models",async()=>{
 const {c,run}=harness();let calls=0;let finish;
 c.fetch=(url)=>{calls++;assert.match(url,/models=jma_msm/);return new Promise(r=>finish=r)};
 assert.match(run("jmaPanelHtml(planner.date,planner.clock)"),/尚未查詢/);assert.equal(calls,0);
 const first=run("loadJmaComparison()");await run("loadJmaComparison()");assert.equal(calls,1);
 finish({ok:true,json:async()=>fixture()});await first;
 let html=run("jmaPanelHtml(planner.date,planner.clock)");assert.match(html,/降水量 0 mm/);assert.match(html,/39%／59%／0%/);assert.match(html,/降雨機率 —/);
 await run("loadJmaComparison()");assert.equal(calls,1);
 run("planner.spot={lat:22,lon:120.74}");assert.match(run("jmaPanelHtml(planner.date,planner.clock)"),/範圍外/);await run("loadJmaComparison()");assert.equal(calls,1);
 run("planner.spot={lat:25.2,lon:121.44};isBrowserOnline=false");assert.match(run("jmaPanelHtml(planner.date,planner.clock)"),/尚未查詢/);await run("loadJmaComparison()");assert.equal(calls,1);
});

test("JMA HTTP 429 cooldown spans points without mutating IFS, while respecting IFS cooldown",async()=>{
 const {c,run}=harness();let calls=0;
 c.fetch=async()=>{calls++;return {status:429,headers:{get:()=>"120"}}};
 await run("loadJmaComparison()");
 assert.equal(calls,1);assert.equal(run("openMeteoCooldownUntil"),0);
 assert.ok(run("jmaCooldownUntil-Date.now()")>110000);
 run("planner.spot={lat:25.2,lon:121.44}");
 assert.match(run("jmaPanelHtml(planner.date,planner.clock)"),/限流冷卻中/);
 await run("loadJmaComparison()");assert.equal(calls,1);
 run("jmaCooldownUntil=0;openMeteoCooldownUntil=Date.now()+60000");
 await run("loadJmaComparison()");assert.equal(calls,1);
 run("openMeteoCooldownUntil=0");
 c.fetch=async()=>{calls++;return {ok:true,json:async()=>({...fixture(),latitude:25.2})}};
 await run("loadJmaComparison()");assert.equal(calls,2);
});
test("JMA abort propagates and invalid or missing readings are never fabricated",async()=>{
 const {c,run}=harness();c.fetch=async(url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener("abort",()=>reject(Error("abort")),{once:true}));
 await assert.rejects(run("safeJmaFetch('test',10)"),/abort/);
 c.v={...fixture(),hourly:{...fixture().hourly,wind_direction_10m:[null],wind_speed_10m:[null],cloud_cover_low:[101]}};
 run("jmaCompareCache.set(weatherPointKey(planner.spot.lat,planner.spot.lon),normalizeJmaComparison(v,25.17,121.44))");
 assert.match(run("jmaPanelHtml(planner.date,planner.clock)"),/風速 — · 風向 無資料/);
 assert.match(run("jmaPanelHtml(planner.date,planner.clock)"),/—／59%／0%/);
});

test("JMA cache without current Taiwan day coverage cannot block manual refresh",async()=>{
 const {c,run}=harness();let calls=0;
 c.v=fixture();
 run("jmaCompareCache.set(weatherPointKey(planner.spot.lat,planner.spot.lon),{...normalizeJmaComparison(v,25.17,121.44),time:['2020-01-01T23:00']})");
 assert.match(run("jmaPanelHtml(planner.date,planner.clock)"),/快取過期/);
 c.fetch=async()=>{calls++;return {ok:true,json:async()=>fixture()}};
 await run("loadJmaComparison()");assert.equal(calls,1);
 await run("loadJmaComparison()");assert.equal(calls,1);
 assert.equal(run("freshJmaComparison(jmaCompareCache.get(weatherPointKey(planner.spot.lat,planner.spot.lon)))"),true);
});
