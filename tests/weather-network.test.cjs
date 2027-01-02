const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
function metTime(offset=0){return new Date(Math.floor(Date.now()/3600000)*3600000+offset*3600000).toISOString().replace(".000Z","Z");}
function harness(storage){
  const c=vm.createContext({console,AbortController,URL,URLSearchParams,Response,setTimeout,clearTimeout,localStorage:storage??{getItem:()=>null,setItem(){}},STORAGE_KEY_WX_CACHE:"test",isBrowserOnline:true});
  vm.runInContext(fs.readFileSync("js/api/forecast-schema.js","utf8")+"\n"+fs.readFileSync("js/api/cache.js","utf8")+"\n"+fs.readFileSync("js/api/openmeteo.js","utf8"),c);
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
  c.fetch=async()=>Response.json({properties:{timeseries:[{time:metTime(),data:{instant:{details:{air_temperature:12,relative_humidity:90,wind_speed:2,cloud_area_fraction:70}}}}]}});
  const w=await run("fetchMetNorwayHourly(25,121)");
  assert.equal(w.time[0],new Date(Date.parse(metTime())+28800000).toISOString().slice(0,16));assert.equal(w.wind_speed_10m[0],7.2);
  assert.equal(w.cloud_cover_low[0],null);assert.equal(w.visibility[0],null);
});

const NOW=Date.parse("2026-12-20T11:00:00+08:00");
const f=(lat=25,lon=121,day="2026-12-20")=>({latitude:lat,longitude:lon,utc_offset_seconds:28800,
  hourly_units:{temperature_2m:"°C",cloud_cover_low:"%",wind_speed_10m:"km/h",weather_code:"wmo code",precipitation:"mm"},
  hourly:{time:[day+"T05:00",day+"T06:00"],temperature_2m:[18,19],cloud_cover_low:[0,98],wind_speed_10m:[10,20],weather_code:[0,51],precipitation:[0,0.1]}});
test("strict Open-Meteo grid/timezone/date/time identity and projected units",()=>{
  const {c,run}=harness();c.now=NOW;c.v=f();const parse=()=>run("normalizeOpenMeteo(v,25,121,now)");
  let w=parse();assert.equal(w._source,"Open-Meteo");assert.equal(w._received,NOW);assert.equal(w.cloud_cover_low[0],0);assert.equal(w.precipitation[0],0);
  assert.equal(w.cloud_cover_high[0],null);assert.equal(w._requestLat,25);
  c.v={...f(),hourly_units:{...f().hourly_units,temperature_2m:"°F"},hourly:{...f().hourly,cloud_cover_low:[-1,101],wind_speed_10m:[17],weather_code:[4,51],precipitation:["0",-1]}};
  w=parse();assert.equal(w.temperature_2m[0],null);assert.equal(w.cloud_cover_low[1],null);
  assert.equal(w.wind_speed_10m[0],null);assert.equal(w.weather_code[0],null);assert.equal(w.weather_code[1],51);assert.equal(w.precipitation[0],null);
  for(const v of [{...f(),latitude:25.3},{...f(),latitude:"25"},{...f(),utc_offset_seconds:0},{...f(),hourly_units:{}},f(25,121,"2026-12-19"),
    {...f(),hourly:{...f().hourly,time:["2026-12-20T05:00","2026-12-20T05:00"]}},
    {...f(),hourly:{...f().hourly,time:["2026-12-20T06:00","2026-12-20T05:00"]}},
    {...f(),hourly:{...f().hourly,time:["2026-12-20T25:00"]}},
    {...f(),hourly:{...f().hourly,time:"2026-12-20T05:00"}}]){
      c.v=v;assert.throws(parse);
  }
});
test("unvalidated persisted records rejected; verified exact point and zero restored",()=>{
  const {c,run}=harness();c.v=f();c.now=NOW;
  run("const normalized=normalizeOpenMeteo(v,25,121,now)");
  assert.equal(run('validStoredWeather(weatherPointKey(25,121),normalized,now)'),true);
  assert.equal(run('validStoredWeather(weatherPointKey(25.001,121),normalized,now)'),false);
  assert.equal(run('validStoredWeather(weatherPointKey(25,121),{...normalized,_forecastSchema:0},now)'),false);
  assert.equal(run('validStoredWeather(weatherPointKey(25,121),{...normalized,cloud_cover_low:[101,5]},now)'),false);
});
test("force refresh bypasses valid cache, coalesces requests, and leaves it intact when both models fail",async()=>{
  const {c,run}=harness();let calls=0;
  run('wxCache.set(weatherPointKey(25,121),{time:["2026-12-20T05:00"],_received:Date.now(),temperature_2m:[20]})');
  c.fetch=async()=>{calls++;return new Response(null,{status:503})};
  await assert.rejects(Promise.all([run("fetchHourlyWithFallback(25,121,{force:true})"),run("fetchHourlyWithFallback(25,121,{force:true})")]),/503/);
  assert.equal(calls,2);assert.equal(run("wxCache.get(weatherPointKey(25,121)).temperature_2m[0]"),20);
  assert.equal(run("wxInFlight.size"),0);
});
test("batch identity and revision guard: obsolete request cannot start fallback; exact duplicate joins",async()=>{
  const {c,run}=harness();
  run(`let weatherRevision=0,currentWxData=null,remoteWxData=null,lastWxErrorMsg="";
  const planner={spot:{lat:25,lon:121},date:"2026-12-20",minutes:300,clock:"05:00"};
  const renderCompactWeather=()=>{},updateDataModeBanner=()=>{},renderHourlyWeather=()=>{};
  getRemoteProbePoint=(lat,lon)=>({lat:lat+.5,lon,key:weatherPointKey(lat+.5,lon)});
  `);
  vm.runInContext(fs.readFileSync("js/ui/weather.js","utf8"),c);
  let requests=[];
  c.fetch=(url,opts)=>new Promise((resolve,reject)=>{requests.push({url,resolve,reject});opts.signal.addEventListener("abort",()=>reject(Error("aborted")),{once:true})});
  const a=run("fetchWeatherForecast(25,121,true)"),b=run("fetchWeatherForecast(25,121,true)");
  assert.equal(a,b);assert.equal(requests.length,1);
  run("planner.spot={lat:24,lon:121}");
  const next=run("fetchWeatherForecast(24,121,true)");
  // Use today's client time for the normalized forecast.
  const today=new Date(Date.now()+28800000).toISOString().slice(0,10);
  requests[1].resolve(Response.json([f(24,121,today),f(24.5,121,today)]));
  await Promise.all([a,next]);
  assert.equal(requests.length,2);assert.equal(run("currentWxData._requestLat"),24);
  assert.equal(run("wxCache.has(weatherPointKey(25,121))"),false);
  assert.equal(run("activeWeatherRequest"),null);
});

test("forced refresh preserves effective IFS instead of fetching a reduced fallback",async()=>{
  const {c,run}=harness();
  const today=new Date(Date.now()+28800000).toISOString().slice(0,10);
  c.v=f(25,121,today);run('const primary=normalizeOpenMeteo(v,25,121,Date.now()-60000);wxCache.set(weatherPointKey(25,121),primary)');
  const timestamp=run("primary._received");let calls=[];
  c.fetch=async url=>{calls.push(String(url));return new Response(null,{status:503})};
  await assert.rejects(run("fetchHourlyWithFallback(25,121,{force:true})"),/保留原有效預報/);
  assert.equal(calls.length,1);assert.match(calls[0],/open-meteo/);
  assert.equal(run("wxCache.get(weatherPointKey(25,121))===primary"),true);
  assert.equal(run("primary._received"),timestamp);
  assert.equal(run("primary.cloud_cover_low[1]"),98);
  // A different point or an expired forecast must not inherit that snapshot.
  run("primary._received=Date.now()-31*60000");
  calls=[];
  c.fetch=async url=>{
    calls.push(String(url));
    if(String(url).includes("open-meteo"))return new Response(null,{status:503});
    return Response.json({properties:{timeseries:[{time:metTime(),data:{instant:{details:{air_temperature:12,relative_humidity:90,wind_speed:2,cloud_area_fraction:70}}}}]}});
  };
  const fallback=await run("fetchHourlyWithFallback(25,121,{force:true})");
  assert.equal(calls.length,2);assert.equal(fallback._source,"MET Norway");
  assert.equal(fallback.cloud_cover_low[0],null);
});
test("failed update never retains another location forecast",async()=>{
  const {c,run}=harness();
  run(`let weatherRevision=0,currentWxData={_requestLat:24,_requestLon:121,_source:"Open-Meteo",_received:Date.now()},remoteWxData=null,lastWxErrorMsg="";
  const planner={spot:{lat:25,lon:121},date:"2026-12-20",minutes:300,clock:"05:00"};
  const renderCompactWeather=()=>{},updateDataModeBanner=()=>{},renderHourlyWeather=()=>{};
  getRemoteProbePoint=()=>null;`);
  vm.runInContext(fs.readFileSync("js/ui/weather.js","utf8"),c);
  c.fetch=async()=>new Response(null,{status:503});
  await run("fetchWeatherForecast(25,121,true,true)");
  assert.equal(run("currentWxData"),null);
  assert.ok(run("lastWxErrorMsg"));
});

test("MET backup rejects past-only and remote-future timelines; accepts upcoming sparse samples",async()=>{
  const {c,run}=harness();
  const item=offset=>({time:metTime(offset),data:{instant:{details:{air_temperature:12,relative_humidity:90}}}});
  for(const offsets of [[-48,-24],[-3,-1],[25,48]]){
    c.fetch=async()=>Response.json({properties:{timeseries:offsets.map(item)}});
    await assert.rejects(run("fetchMetNorwayHourly(25,121)"),/近期預報/);
  }
  c.fetch=async()=>Response.json({properties:{timeseries:[item(0),item(6),item(30)]}});
  const w=await run("fetchMetNorwayHourly(25,121)");
  assert.equal(w.time.length,3);
  c.w=w;
  assert.equal(run("validStoredWeather(weatherPointKey(25,121),w)"),true);
  c.w={...w,time:[metTime(-48),metTime(-24),metTime(-1)].map(t=>new Date(Date.parse(t)+28800000).toISOString().slice(0,16))};
  assert.equal(run("validStoredWeather(weatherPointKey(25,121),w)"),false);
});

test("IFS rejects a new response when today's timestamps contain no usable readings",()=>{
  const {c,run}=harness();
  c.now=Date.parse("2026-12-22T00:05:00+08:00");
  c.v=f(25,121,"2026-12-22");
  c.v.hourly.time=["2026-12-22T00:00","2026-12-23T00:00"];
  for(const k of Object.keys(c.v.hourly).filter(k=>k!=="time"))
    c.v.hourly[k]=[null,c.v.hourly[k][1]];
  assert.throws(()=>run("normalizeOpenMeteo(v,25,121,now)"),/今日/);
});

test("IFS day coverage expires consistently across display, point and compare caches at Taiwan midnight",async()=>{
  const {c,run}=harness();
  let now=Date.parse("2026-12-21T23:55:00+08:00"),calls=0;
  c.Date=class extends Date{ static now(){return now} };
  c.v=f(25,121,"2026-12-21");
  c.v.hourly.time=["2026-12-21T23:00","2026-12-22T00:00"];
  for(const k of Object.keys(c.v.hourly).filter(k=>k!=="time"))
    c.v.hourly[k]=[c.v.hourly[k][0],null];
  run(`const old=normalizeOpenMeteo(v,25,121);
  const compareSpotKey=s=>s.lat+"_"+s.lon;
  wxCache.set(weatherPointKey(25,121),old);
  spotWeekCache.set(compareSpotKey({lat:25,lon:121}),{hourly:old,receivedAt:old._received});`);
  assert.equal(run("freshForecast(old)"),true);
  assert.equal(run("freshForecast(old,NaN)"),false);
  assert.equal(run("validStoredWeather(weatherPointKey(25,121),old)"),true);
  now+=10*60000;
  assert.equal(run("freshForecast(old)"),false,"an age-fresh but unusable IFS day must not remain displayable");
  assert.equal(run("wxCache.has(weatherPointKey(25,121))"),false);
  assert.equal(run("validStoredWeather(weatherPointKey(25,121),old)"),false);
  c.isBrowserOnline=false;
  c.fetch=async(url)=>{if(String(url).includes("air-quality"))return new Response("{}",{status:500});calls++;return Response.json(f(25,121,"2026-12-22"))};
  await assert.rejects(run("fetchHourlyWithFallback(25,121)"),/離線/);
  await assert.rejects(run("loadCompareOpenMeteo({lat:25,lon:121})"),/離線/);
  assert.equal(calls,0);
  c.isBrowserOnline=true;
  const next=await run("fetchHourlyWithFallback(25,121)");
  assert.equal(calls,1);assert.equal(next.temperature_2m[0],18);
  const comparison=await run("loadCompareOpenMeteo({lat:25,lon:121})");
  assert.equal(calls,2);assert.equal(comparison.hourly.time[0],"2026-12-22T05:00");
  await run("fetchHourlyWithFallback(25,121)");
  await run("loadCompareOpenMeteo({lat:25,lon:121})");
  assert.equal(calls,2,"still-valid caches must not cause repeated queries");
});

test("a hanging optional aerosol request does not delay the forecast",{timeout:5000},async()=>{
  const {c,run}=harness();
  c.isBrowserOnline=true;
  c.fetch=url=>String(url).includes("air-quality")?new Promise(()=>{}):Promise.resolve(Response.json(f(25,121,new Date(Date.now()+28800000).toISOString().slice(0,10))));
  const h=await run("fetchHourlyWithFallback(25,121,{force:true})");
  assert.equal(h._source,"Open-Meteo");
  assert.equal(h.temperature_2m[0],18);
});

test("identical Open-Meteo requests share one flight and the longest 429 survives tabs and reloads",async()=>{
  const items=new Map(),storage={getItem:k=>items.get(k),setItem:(k,v)=>items.set(k,v)};
  const a=harness(storage),b=harness(storage);
  let calls=0,now=Date.now();
  const clock=class extends Date { static now(){return now} };
  const fetch=async url=>{
    calls++;
    if(url==="ok")return Response.json({ok:true});
    return new Response(null,{status:429,headers:{"Retry-After":url==="long"?"300":"60"}});
  };
  for(const tab of [a,b])Object.assign(tab.c,{fetch,Date:clock});
  const requests=["long","long","short"].map(url=>a.c.safeOpenMeteoFetch(url));
  for(const outcome of await Promise.allSettled(requests))assert.equal(outcome.reason.status,429);
  assert.equal(calls,2);
  assert.equal(a.run("openMeteoPending.size"),0);
  now+=61000;
  const reloaded=harness(storage);
  Object.assign(reloaded.c,{fetch,Date:clock});
  for(const tab of [a,b,reloaded])await assert.rejects(tab.c.safeOpenMeteoFetch("ok"),{status:429});
  assert.equal(calls,2);
  now+=239000;
  assert.ok((await reloaded.c.safeOpenMeteoFetch("ok")).ok);
  assert.equal(calls,3);
});

test("private storage failure keeps cooldown in memory, independent aborts stay isolated",async()=>{
  const blocked=()=>{throw Error("disabled")};
  const {c,run}=harness({getItem:blocked,setItem:blocked});
  let calls=0;
  c.fetch=async (url,{signal})=>{
    calls++;
    if(calls===1)return new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(Error("cancelled"))));
    if(calls===2)return Response.json({ok:true});
    return new Response(null,{status:429});
  };
  const controller=new AbortController();
  const one=c.safeOpenMeteoFetch("same",7000,controller.signal),two=c.safeOpenMeteoFetch("same");
  controller.abort();
  await assert.rejects(one,/cancelled/);
  assert.ok((await two).ok);
  await assert.rejects(c.safeOpenMeteoFetch("same"),/429/);
  await assert.rejects(c.safeOpenMeteoFetch("other"),/冷卻/);
  assert.equal(calls,3);
  assert.equal(run("openMeteoPending.size"),0);
});

test("rate-limited map uses only exact cached forecasts or labelled MET, never invented layers",async()=>{
  const {c,run}=harness();
  c.document={getElementById:()=>({getContext:()=>({})})};
  c.WIND_FIELD_TTL=600000;
  vm.runInContext(fs.readFileSync("js/map/clouds.js","utf8"),c);
  const utc=metTime(),stamp=new Date(Date.parse(utc)+28800000).toISOString().slice(0,16);
  c.v=f(25,121,stamp.slice(0,10));
  run("wxCache.set(weatherPointKey(25,121),normalizeOpenMeteo(v,25,121))");
  let primary=0,backup=0;
  c.fetch=async url=>{
    if(String(url).includes("open-meteo")){
      primary++;
      return new Response(null,{status:429,headers:{"Retry-After":"90"}});
    }
    backup++;
    return Response.json({properties:{timeseries:[{time:utc,data:{instant:{details:{air_temperature:14,wind_speed:2,cloud_area_fraction:80}}}}]}});
  };
  const cached=await c.loadWeatherPointData(25,121,stamp.slice(0,10)+"T05:00");
  assert.equal(cached.values.cloud_cover_low,0);
  assert.match(cached.model,/快取/);
  assert.equal(backup,0);
  const read=()=>c.loadWeatherPointData(25.01,121,stamp);
  const [point]=await Promise.all([read(),read()]);
  assert.equal(point.source,"MET Norway");
  assert.match(point.model,/備援/);
  assert.equal(point.primaryLimited,true);
  assert.ok(point.retryAt > Date.now());
  assert.match(run('openMeteoLimitLabel(Date.parse("2027-01-02T08:05:00+08:00"),Date.parse("2027-01-02T08:00:00+08:00"))'),/HTTP 429.*08:05/);
  assert.equal(point.values.wind_speed_10m,7.2);
  assert.equal(point.values.cloud_cover_low,null);
  assert.equal(point.values.visibility,null);
  await assert.rejects(c.loadWeatherPointData(25.01,121,"2030-01-01T00:00"),{status:429});
  assert.deepEqual([primary,backup],[1,1]);
});

test("late CWA data cancels the map retry and notice, but a coverage gap preserves both",async()=>{
  for(const gap of [false,true]){
    const {c,run}=harness();
    const timers=new Map();
    let finishTown,calls=0,remove;
    const popup={
      setLatLng(){return this},openOn(){return this},
      setContent(node){this.html=node.innerHTML;return this},
      once(event,fn){if(event==="remove")remove=fn}
    };
    Object.assign(c,{
      document:{
        getElementById:()=>({getContext:()=>({}),classList:{add(){},remove(){}}}),
        createElement:()=>({style:{},addEventListener(){},appendChild(){}})
      },
      L:{popup:()=>popup},map:{getSize:()=>({x:375,y:520}),hasLayer:()=>true},
      mapPickRevision:1,windFieldHour:()=>"2027-01-02T07:00",cwaAvailable:()=>true,
      setTimeout:(fn,ms)=>{timers.set(ms,fn);return ms},clearTimeout:id=>timers.delete(id),
      escapeHtmlStr:String,WIND_FIELD_TTL:600000
    });
    run(fs.readFileSync("js/map/clouds.js","utf8"));
    c.mapTownForecast=()=>new Promise(resolve=>{finishTown=resolve});
    c.loadWeatherPointData=async()=>{calls++;throw Error("HTTP 429")};
    const work=c.showWeatherPointPopup(25,121,1);
    timers.get(1500)();
    await work;
    assert.match(popup.html,/自動更新/);
    assert.equal(timers.size,1);
    finishTown(gap?{gap:"此時段無資料"}:"中央氣象署｜瑞芳區");
    await new Promise(resolve=>setImmediate(resolve));
    if(gap){
      assert.match(popup.html,/此時段無資料.*自動更新/);
      assert.equal(timers.size,1);
    }else{
      assert.match(popup.html,/瑞芳區/);
      assert.doesNotMatch(popup.html,/已排定|自動更新/);
      assert.equal(timers.size,0);
    }
    remove();
    assert.equal(timers.size,0);
    assert.equal(calls,1);
  }
});


test("rate limit retry label includes Taiwan date after midnight",()=>{
  const {run}=harness();
  run("globalThis.document={getElementById:()=>({getContext(){}})}");
  run(fs.readFileSync("js/map/clouds.js","utf8"));
  assert.match(run('openMeteoLimitLabel(Date.parse("2027-01-03T00:05:00+08:00"),Date.parse("2027-01-02T23:55:00+08:00"))'),/2027-01-03 00:05/);
  assert.doesNotMatch(run('openMeteoLimitLabel(Date.parse("2027-01-02T08:05:00+08:00"),Date.parse("2027-01-02T08:00:00+08:00"))'),/2027-01-02/);
});
