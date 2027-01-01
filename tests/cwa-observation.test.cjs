const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const ctx=vm.createContext({});
vm.runInContext(fs.readFileSync("js/api/cwa.js","utf8"),ctx);
const now=Date.parse("2026-12-19T10:30:00+08:00");
const fixture=(patch={})=>({
  StationName:"測試站",StationId:"C0TEST",
  GeoInfo:{StationAltitude:"850",Coordinates:[
    {CoordinateName:"TWD67",StationLatitude:25,StationLongitude:121},
    {CoordinateName:"WGS84",StationLatitude:"25.1",StationLongitude:"121.5"}]},
  ObsTime:{DateTime:"2026-12-19T10:20:00+08:00"},
  WeatherElement:{AirTemperature:"14.5",RelativeHumidity:"90",WindSpeed:"2",WindDirection:0,Weather:"霧",VisibilityDescription:"1公里",Now:{Precipitation:"T"}},
  ...patch
});
const norm=(s,d="O-A0001-001")=>ctx.normalizeCwaStationObservation(s,d,now);
const fulfilled=value=>({status:"fulfilled",value});
test("strict numeric reading preserves zero and rejects malformed or missing observations",()=>{
  const a=norm(fixture());assert.equal(a.GeoInfo.Coordinates[0].StationLatitude,25.1);
  assert.equal(a.GeoInfo.StationAltitude,850);assert.equal(a.WeatherElement.RelativeHumidity,90);
  assert.equal(a.WeatherElement.WindDirection,0);assert.equal(a.WeatherElement.Now.Precipitation,"T");
  for(const v of [null,""," ","80abc","-99","-999",false,101,-1,Infinity]){
    const s=fixture();s.WeatherElement.RelativeHumidity=v;
    assert.equal(norm(s).WeatherElement.RelativeHumidity,null,String(v));
  }
  const s=fixture();s.WeatherElement.AirTemperature="-3.2";s.WeatherElement.Now.Precipitation=0;
  assert.equal(norm(s).WeatherElement.AirTemperature,-3.2);assert.equal(norm(s).WeatherElement.Now.Precipitation,0);
});
test("only WGS84 and complete coordinates may enter station candidates",()=>{
  for(const bad of [null,{},[],fixture({StationName:""}),fixture({GeoInfo:{Coordinates:[null]}}),fixture({GeoInfo:{Coordinates:[{CoordinateName:"TWD67",StationLatitude:25,StationLongitude:121}]}})]){
    assert.equal(norm(bad),null);
  }
  const s=fixture();s.GeoInfo.Coordinates[1].StationLatitude="25foo";assert.equal(norm(s),null);
});
test("age distinguishes fresh delayed expired future and unknown observation",()=>{
  const a=norm(fixture());assert.match(ctx.cwaObservationAgeText(a,now),/距今 10 分鐘$/);
  assert.match(ctx.cwaObservationAgeText(a,now+21*60000),/觀測延遲/);
  assert.match(ctx.cwaObservationAgeText(a,now+51*60000),/觀測過期/);
  // Rule boundaries use actual elapsed time, not rounded display minutes.
  assert.doesNotMatch(ctx.cwaObservationAgeText(a,now+20*60000),/觀測延遲/);
  assert.match(ctx.cwaObservationAgeText(a,now+20*60000+1),/觀測延遲/);
  assert.doesNotMatch(ctx.cwaObservationAgeText(a,now+50*60000),/觀測過期/);
  assert.match(ctx.cwaObservationAgeText(a,now+50*60000+1),/觀測過期/);
  for(const dateTime of ["","not a date","2026-12-19T11:00:00+08:00",null]){
    const st=norm(fixture({ObsTime:{DateTime:dateTime}}));
    assert.equal(st._obsMs,null);assert.equal(st.ObsTime.DateTime,null);assert.match(ctx.cwaObservationAgeText(st,now),/待確認/);
  }
});
test("dedup by station ID, prefer newest and A0003 for equal time, no mixing readings",()=>{
  const a=fixture(),b=fixture({WeatherElement:{RelativeHumidity:20,VisibilityDescription:"20公里"}});
  let rows=ctx.combineCwaStationReports([fulfilled([a]),fulfilled([b])],now);
  assert.equal(rows.length,1);assert.equal(rows[0]._dataset,"O-A0003-001");assert.equal(rows[0].WeatherElement.RelativeHumidity,20);assert.equal(rows[0].WeatherElement.AirTemperature,null);
  b.ObsTime.DateTime="2026-12-19T10:00:00+08:00";
  rows=ctx.combineCwaStationReports([fulfilled([a]),fulfilled([b])],now);
  assert.equal(rows[0]._dataset,"O-A0001-001");assert.equal(rows[0].WeatherElement.RelativeHumidity,90);
  assert.equal(ctx.combineCwaStationReports([{status:"rejected"},fulfilled([null,b])],now).length,1);
});
test("unknown IDs never become a verified code; duplicate unverified display rows are collapsed",()=>{
  const a=fixture({StationId:undefined}),b=fixture({StationId:undefined});
  const rows=ctx.combineCwaStationReports([fulfilled([a]),fulfilled([b])],now);
  assert.equal(rows.length,1);assert.equal(rows[0].StationId,null);
});

test("source diagnostics distinguish invalid station rows from rejected datasets without inventing station coverage",()=>{
  const good=fulfilled([fixture(),null]),bad=fulfilled([null,{}]);
  const result=ctx.inspectCwaStationReports([good,bad],now);
  assert.equal(result.stations.length,1);
  assert.equal(result.sources[0].dataset,"O-A0001-001");
  assert.equal(result.sources[0].count,1);
  assert.equal(result.sources[0].warning,"");
  assert.match(result.sources[1].warning,/無有效測站/);
  const failed=ctx.inspectCwaStationReports([{status:"rejected",reason:Error("HTTP 503")},good],now);
  assert.equal(failed.stations.length,1);
  assert.equal(failed.sources[0].warning,"HTTP 503");
  assert.equal(failed.sources[1].count,1);
});
test("station cache age uses acquisition time and rejects future acquisition",()=>{
  vm.runInContext("cwaStationsCache=[]; cwaLastFetchTime=1000000;",ctx);
  assert.equal(ctx.cwaStationCacheFresh(1000000),true);
  assert.equal(ctx.cwaStationCacheFresh(1299999),true);
  assert.equal(ctx.cwaStationCacheFresh(1300000),false);
  assert.equal(ctx.cwaStationCacheFresh(999999),false);
});

test("weather source cards keep CWA and Open-Meteo separate and hide expired or wrong-point data",()=>{
  const c=vm.createContext({});
  vm.runInContext(fs.readFileSync("js/ui/common.js","utf8")+"\n"+fs.readFileSync("js/api/forecast-schema.js","utf8")+"\n"+fs.readFileSync("js/ui/cwa.js","utf8"),c);
  vm.runInContext(`const planner={spot:{lat:25,lon:121}};
    const freshForecast=w=>!!w?.fresh,twStamp=()=>"取得時間";
    const escapeHtmlStr=s=>String(s);
    let currentWxData={fresh:true,_source:"Open-Meteo",_requestLat:25,_requestLon:121,_received:1,time:["2026-12-25T08:00"],precipitation_probability:[90],temperature_2m:[12],relative_humidity_2m:[0],wind_speed_10m:[0],wind_direction_10m:[null]};
    const draw=()=>renderTownForecastSources("2026-12-25","08:30","12 小時降雨機率 30%");
  `,c);
  const run=s=>vm.runInContext(s,c);
  let html=run("draw()");
  assert.match(html,/中央氣象署 CWA/);assert.match(html,/12 小時降雨機率 30%/);
  assert.match(html,/Open-Meteo · ECMWF IFS/);assert.match(html,/整點 2026-12-25 08:00/);
  assert.match(html,/逐時降雨機率 90%/);assert.match(html,/2026-12-25 07:00 至 2026-12-25 08:00/);assert.match(html,/濕度 0%/);assert.match(html,/風速 0 km\/h · 風向 近靜風/);assert.match(html,/不直接相減或平均/);
  assert.match(run("currentWxData.time=['2026-12-25T00:00'];renderTownForecastSources('2026-12-25','00:15','12 小時降雨機率 15%')"),/2026-12-24 23:00 至 2026-12-25 00:00/);
  for(const patch of ['{_requestLat:24}','{fresh:false}','{_source:"MET Norway"}','{time:[]}']){
    html=run("currentWxData={...currentWxData,_requestLat:25,fresh:true,_source:'Open-Meteo',time:['2026-12-25T08:00'],..."+patch+"};draw()");
    assert.doesNotMatch(html,/降雨機率 90%/);assert.match(html,/12 小時降雨機率 30%/);
  }
});

function cwaNetworkHarness(){
  const c=vm.createContext({AbortController,AbortSignal,setTimeout,clearTimeout,privateMode:true,isBrowserOnline:true,TIDE_DATASET:"TIDE",MARINE_DATASET:"MARINE"});
  vm.runInContext(fs.readFileSync("js/api/cwa.js","utf8"),c);
  vm.runInContext('const compareSpotKey=s=>s.lat+"_"+s.lon;',c);
  return {c,run:s=>vm.runInContext(s,c)};
}
test("CWA missing county or town rows do not block a valid town or trigger a false network cooldown",async()=>{
  const {c,run}=cwaNetworkHarness();
  let requests=0;
  c.fetch=async()=>{
    requests++;
    return {ok:true,json:async()=>({success:true,records:{Locations:[
      null,{LocationsName:"台北市",Location:[null,{LocationName:"信義區"}]}
    ]}})};
  };
  run(`const spot={lat:25,lon:121},signal=new AbortController().signal,id="F-D0047-063";
    districts.set(compareSpotKey(spot),{id,county:"台北市",town:"信義區"});`);
  const entry=await run("loadCwaWeekForecast(spot,signal)");
  assert.equal(entry.list.length,1);
  assert.equal(entry.list[0].locationName,"信義區");
  assert.equal(run("cwaFailures.has(id)"),false);
  assert.equal(await run("loadCwaWeekForecast(spot,signal)"),entry);
  assert.equal(requests,1);
});

test("CWA all-null town rows report missing data and never populate the forecast cache",async()=>{
  const {c,run}=cwaNetworkHarness();
  c.fetch=async()=>({ok:true,json:async()=>({success:true,records:{Locations:[
    {LocationsName:"台北市",Location:[null]}
  ]}})});
  run(`const spot={lat:25,lon:121},signal=new AbortController().signal,id="F-D0047-063";
    districts.set(compareSpotKey(spot),{id,county:"台北市",town:"信義區"});`);
  await assert.rejects(run("loadCwaWeekForecast(spot,signal)"),/暫無資料/);
  assert.equal(run("weeks.has(id)"),false);
});

test("CWA rapid A-B-A switch does not join a cancelled county request",async()=>{
  const {c,run}=cwaNetworkHarness(),requests=[];
  c.fetch=(url,{signal})=>new Promise(resolve=>requests.push({url,signal,resolve}));
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const response=marker=>({ok:true,json:async()=>({success:true,records:{Locations:[{LocationsName:"台北市",Location:[{LocationName:"信義區",marker}]}]}})});
  run(`const a={lat:25,lon:121},b={lat:24,lon:120};
    districts.set(compareSpotKey(a),{id:"F-D0047-063",county:"台北市",town:"信義區"});
    districts.set(compareSpotKey(b),{id:"F-D0047-075",county:"台中市",town:"西區"});
    const a1=new AbortController(),b1=new AbortController(),a2=new AbortController();`);
  const first=run("loadCwaWeekForecast(a,a1.signal)").catch(()=>null);
  await tick();
  run("a1.abort()");
  const middle=run("loadCwaWeekForecast(b,b1.signal)").catch(()=>null);
  await tick();
  run("b1.abort()");
  const last=run("loadCwaWeekForecast(a,a2.signal)");
  await tick();
  const count=requests.length;
  // Transport/body delivery may lag cancellation. Finish latest then obsolete jobs.
  if(requests[2])requests[2].resolve(response("new"));
  requests[0].resolve(response("obsolete"));
  requests[1].resolve(response("other"));
  const result=await last;
  await Promise.all([first,middle]);
  assert.equal(count,3,"a cancelled county request cannot serve a new selection");
  assert.equal(result.list[0].marker,"new");
  assert.equal(run('weeks.get("F-D0047-063").list[0].marker'),"new");
  assert.equal(run("cwaPending.size"),0);
});
test("CWA offline unknown district must not launch an administrative boundary request",async()=>{
  const {c,run}=cwaNetworkHarness();let calls=0;
  c.isBrowserOnline=false;
  c.fetch=async()=>{calls++;throw Error("unexpected network request")};
  await assert.rejects(run("loadCwaWeekForecast({lat:25,lon:121},new AbortController().signal)"),/離線/);
  assert.equal(calls,0);
});

test("CWA active and timed-out jobs still coalesce until the cooldown is registered",async()=>{
  const {c,run}=cwaNetworkHarness();let calls=0,finish;
  c.fetch=()=>{calls++;return new Promise(resolve=>finish=resolve)};
  const a=run('fetchCwaDataset("O-A0001-001")');
  assert.equal(run('fetchCwaDataset("O-A0001-001")'),a);
  run('cwaPending.get("O-A0001-001").controller.abort("timeout")');
  assert.equal(run('fetchCwaDataset("O-A0001-001")'),a);
  finish({ok:true,json:async()=>({success:true,records:{Station:[fixture()]}})});
  await assert.rejects(a,/連線逾時/);
  await assert.rejects(run('fetchCwaDataset("O-A0001-001")'),/連線逾時/);
  assert.equal(calls,1);
  assert.equal(run("cwaPending.size"),0);
});
test("CWA offline can still reuse an already verified district and unexpired local forecast",async()=>{
  const {c,run}=cwaNetworkHarness();let calls=0;c.isBrowserOnline=false;
  c.fetch=async()=>{calls++;throw Error("unexpected network request")};
  run(`const spot={lat:25,lon:121};
    districts.set(compareSpotKey(spot),{id:"F-D0047-063",county:"台北市",town:"信義區"});
    weeks.set("F-D0047-063",{list:[{county:"台北市",locationName:"信義區"}],received:Date.now(),expires:Date.now()+10000});`);
  const entry=await run("loadCwaWeekForecast(spot,new AbortController().signal)");
  assert.equal(entry.list[0].locationName,"信義區");
  assert.equal(calls,0);
});

test("CWA town forecast expires at the four official Taiwan release times",()=>{
  for(const [before,after] of [
    ["2026-12-26T05:29:59+08:00","2026-12-26T05:30:00+08:00"],
    ["2026-12-26T05:30:00+08:00","2026-12-26T11:30:00+08:00"],
    ["2026-12-26T11:30:00+08:00","2026-12-26T17:30:00+08:00"],
    ["2026-12-26T17:30:00+08:00","2026-12-26T23:30:00+08:00"],
    ["2026-12-26T23:30:00+08:00","2026-12-27T05:30:00+08:00"]
  ]) assert.equal(ctx.nextCwaIssue(Date.parse(before)),Date.parse(after));
});

test("CWA selects actual 12-hour probability independently of unrelated shorter weather slots",()=>{
  const c=vm.createContext({});
  for(const p of ["js/api/cwa.js","js/ui/cwa.js"])vm.runInContext(fs.readFileSync(p,"utf8"),c);
  const run=s=>vm.runInContext(s,c);
  run(`const compareSpotKey=()=> "point", cwaAvailable=()=>true,escapeHtmlStr=String;
    const spot={lat:25,lon:121};
    const slot=(start,end,value)=>({StartTime:start,EndTime:end,ElementValue:[value]});
    const day="2026-12-26", t=h=>day+"T"+h+":00:00+08:00";
    const loc={county:"台北市",locationName:"信義區",WeatherElement:[
      {ElementName:"平均溫度",Time:[slot(t("06"),t("12"),{Temperature:"18"})]},
      {ElementName:"降雨機率",Time:[slot(t("06"),t("18"),{ProbabilityOfPrecipitation:"90"})]},
      {ElementName:"12小時降雨機率",Time:[slot(t("06"),t("18"),{ProbabilityOfPrecipitation:"15"})]}]};
    districts.set("point",{id:"F-D0047-063",county:"台北市",town:"信義區"});
    weeks.set("F-D0047-063",{list:[loc],received:Date.now(),expires:Date.now()+60000});
    const pop=loc.WeatherElement[2].Time[0].ElementValue[0];
    const draw=()=>renderCwaPeriodSummary(spot,day,8*60);`);
  assert.match(run("draw()"),/12 小時降雨機率 15%/);
  assert.match(run("draw()"),/06:00:00.*18:00:00/);
  for(const value of [null,"", "-99","101","0x10", false]){
    c.bad=value;
    assert.match(run("pop.ProbabilityOfPrecipitation=bad;draw()"),/12 小時降雨機率 暫無資料/);
  }
  assert.match(run("pop.ProbabilityOfPrecipitation='0';draw()"),/12 小時降雨機率 0%/);
  assert.match(run("loc.WeatherElement[2].Time[0].EndTime=t('12');draw()"),/時段降雨機率 0%.*CWA 資料有效時段 6 小時/);
  assert.equal(run("getCwaPeriod(loc,spot,day,12*60,CWA_POP12_KEYS,CWA_POP12_DURATIONS)"),null);
  assert.match(run("loc.WeatherElement[2].Time[0].EndTime=t('09');draw()"),/時段降雨機率 暫無資料/);
});

test("weekly CWA PoP accepts a shortened first validity interval and preserves exact boundaries",()=>{
  const c=vm.createContext({});
  for(const p of ["js/api/cwa.js","js/ui/cwa.js"])vm.runInContext(fs.readFileSync(p,"utf8"),c);
  const run=s=>vm.runInContext(s,c);
  // Synthetic values; the interval pattern follows the public weekly town product.
  run(`const compareSpotKey=()=> "point", cwaAvailable=()=>true,escapeHtmlStr=String;
    const spot={lat:25,lon:121};
    const day="2026-12-26", next="2026-12-27";
    const t=(date,h)=>date+"T"+h+":00:00+08:00";
    const slot=(start,end,value)=>({StartTime:start,EndTime:end,ElementValue:[value]});
    const a=t(day,"12"),b=t(day,"18"),d=t(next,"06"),e=t(next,"18"),f=t("2026-12-28","06");
    const loc={county:"測試縣市",locationName:"測試區",WeatherElement:[
      {ElementName:"平均溫度",Time:[slot(a,b,{Temperature:"18"}),slot(b,d,{Temperature:"12"}),slot(d,e,{Temperature:"15"}),slot(e,f,{Temperature:"10"})]},
      {ElementName:"12小時降雨機率",Time:[
        slot(a,b,{ProbabilityOfPrecipitation:"81"}),
        slot(b,d,{ProbabilityOfPrecipitation:"31"}),
        slot(d,e,{ProbabilityOfPrecipitation:"0"}),
        slot(e,f,{ProbabilityOfPrecipitation:"-"})]}]};
    districts.set("point",{id:"F-D0047-071",county:"測試縣市",town:"測試區"});
    weeks.set("F-D0047-071",{list:[loc],received:Date.now(),expires:Date.now()+60000});
    const draw=(date,min)=>renderCwaPeriodSummary(spot,date,min);`);
  assert.match(run("draw(day,12*60)"),/時段降雨機率 81%.*有效時段 6 小時：.*12:00:00.*18:00:00/);
  assert.match(run("draw(day,18*60-1)"),/時段降雨機率 81%/);
  assert.match(run("draw(day,18*60)"),/12 小時降雨機率 31%.*18:00:00.*06:00:00/);
  assert.match(run("draw(next,0)"),/12 小時降雨機率 31%/);
  assert.match(run("draw(next,6*60)"),/12 小時降雨機率 0%/);
  assert.match(run("draw(next,18*60)"),/12 小時降雨機率 暫無資料/);
  assert.match(run("draw(day,11*60+59)"),/所選時間暫無資料/);
  assert.match(run("loc.WeatherElement[1].Time[0].StartTime=t(day,'11');draw(day,15*60)"),/時段降雨機率 暫無資料/);
});

test("CWA town card skips null rows across midnight without filling missing periods",()=>{
  const c=vm.createContext({});
  for(const p of ["js/api/cwa.js","js/ui/cwa.js"])vm.runInContext(fs.readFileSync(p,"utf8"),c);
  const run=s=>vm.runInContext(s,c);
  run(`const compareSpotKey=()=> "point", cwaAvailable=()=>true,escapeHtmlStr=String;
    const night={StartTime:"2027-01-01T18:00:00+08:00",EndTime:"2027-01-02T06:00:00+08:00"};
    const loc={county:"測試縣市",locationName:"測試區",WeatherElement:[
      null,{ElementName:"天氣現象",Time:[null]},
      {ElementName:"平均溫度",Time:[{...night,ElementValue:[{Temperature:"12"}]}]},
      {ElementName:"12小時降雨機率",Time:[null,{...night,ElementValue:[{ProbabilityOfPrecipitation:"0"}]}]}]};
    districts.set("point",{id:"F-D0047-071",county:loc.county,town:loc.locationName});
    weeks.set("F-D0047-071",{list:[loc],received:Date.now(),expires:Date.now()+60000});
    const draw=min=>renderCwaPeriodSummary({lat:25,lon:121},"2027-01-02",min);`);
  assert.match(run("draw(0)"),/平均溫度 12°C.*12 小時降雨機率 0%/);
  assert.match(run("draw(360)"),/所選時間暫無資料/);
  assert.match(run("loc.WeatherElement[3].Time=[null];draw(0)"),/平均溫度 12°C.*降雨機率 暫無資料/);
  assert.match(run("loc.WeatherElement=[null];draw(0)"),/所選時間暫無資料/);
});

test("private browser distinguishes upstream CWA authorization from login failure, config and generic failure",async()=>{
  const {c,run}=cwaNetworkHarness();
  for(const [status,code,expected] of [
    [503,"upstream-auth",/CWA 上游授權被拒/],
    [503,"key-config",/Worker 授權碼未設定/],
    [503,"unexpected",/私人服務暫無法取得資料/],
    [403,null,/登入或帳號授權失效/],
  ]){
    c.fetch=async()=>({ok:false,status,headers:{get:()=>code}});
    run("cwaFailures.clear()");
    await assert.rejects(run('fetchCwaDataset("F-D0047-063")'),expected);
  }
});

test("town forecast revalidates on demand during the delayed open-data publication window",()=>{
  const at=h=>Date.parse("2026-12-26T"+h+":00+08:00");
  assert.equal(ctx.cwaWeekExpiry(at("05:20"),at("05:20")),at("05:30"));
  assert.equal(ctx.cwaWeekExpiry(at("05:29"),at("05:30")),at("05:45"));
  assert.equal(ctx.cwaWeekExpiry(at("05:30"),at("05:30")),at("05:45"));
  assert.equal(ctx.cwaWeekExpiry(at("06:14"),at("06:14")),at("06:29"));
  assert.equal(ctx.cwaWeekExpiry(at("06:44"),at("06:44")),at("06:59"));
  assert.equal(ctx.cwaWeekExpiry(at("06:45"),at("06:45")),at("07:15"));
});

test("manual CWA refresh bypasses fresh county cache, joins normal reads and preserves cache on failure",async()=>{
  const {c,run}=cwaNetworkHarness(),requests=[];
  c.fetch=(url,{signal})=>new Promise(resolve=>requests.push(resolve));
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  run(`const spot={lat:25,lon:121},signal=new AbortController().signal,id="F-D0047-063";
    districts.set(compareSpotKey(spot),{id,county:"台北市",town:"信義區"});
    weeks.set(id,{list:[{county:"台北市",locationName:"信義區",marker:"old"}],received:Date.now(),expires:Date.now()+600000});`);
  assert.equal((await run("loadCwaWeekForecast(spot,signal)")).list[0].marker,"old");
  assert.equal(requests.length,0);
  const first=run("loadCwaWeekForecast(spot,signal,true)");await tick();
  const join=run("loadCwaWeekForecast(spot,signal)");await tick();
  assert.equal(requests.length,1);
  requests[0]({ok:true,json:async()=>({success:true,records:{Locations:[{LocationsName:"台北市",Location:[{LocationName:"信義區",marker:"new"}]}]}})});
  for(const entry of await Promise.all([first,join]))assert.equal(entry.list[0].marker,"new");
  const failure=run("loadCwaWeekForecast(spot,signal,true)");await tick();
  requests[1]({ok:false,status:503});
  await assert.rejects(failure,/503/);
  assert.equal((await run("loadCwaWeekForecast(spot,signal)")).list[0].marker,"new");
  assert.equal(requests.length,2);
});
