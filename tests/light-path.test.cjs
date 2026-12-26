const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const read=p=>fs.readFileSync(p,"utf8");
function harness(){
  let crossings=0,requests=0;
  const ctx=vm.createContext({console,localStorage:{getItem:()=>null},STORAGE_KEY_WX_CACHE:"fixture",
    document:{getElementById:()=>({getContext:()=>({})})},
    findDailyCrossing:(lat,lon,date)=>{crossings++;return date==="2026-12-21"?{rise:{az:110},set:{az:250}}:date==="2026-12-22"?{}:{rise:{az:100},set:{az:260}}},
    getSunPosition:()=>null,projectDestination:(lat,lon,az)=>[lat+az/1000,lon-az/1000],
    fetch:()=>{requests++;throw Error("Unexpected API request")},astroThemeMode:"day"
  });
  for(const p of ["js/api/cache.js","js/api/openmeteo.js","js/map/clouds.js","js/photo/scoring.js"])vm.runInContext(read(p),ctx);
  return {ctx,run:s=>vm.runInContext(s,ctx),crossings:()=>crossings,requests:()=>requests};
}
test("50 km cache never crosses sunrise/sunset, date bearing or location; timeline is cache-only",()=>{
  const {run,crossings,requests}=harness();
  run('const rise=getRemoteProbePoint(25,121,"2026-12-20",359),set=getRemoteProbePoint(25,121,"2026-12-20",1080);wxCache.set(rise.key,{time:["2026-12-20T06:00"],cloud_cover_low:[12]});');
  assert.equal(run("rise.phase"),"rise");assert.equal(run("set.phase"),"set");
  assert.notEqual(run("rise.key"),run("set.key"));assert.equal(crossings(),1);
  assert.equal(run("getRemoteProbeForecast(rise).cloud_cover_low[0]"),12);
  assert.equal(run("getRemoteProbeForecast(set)"),null);
  assert.equal(run('getRemoteProbeForecast(getRemoteProbePoint(25,121,"2026-12-21",359))'),null);
  assert.equal(run('getRemoteProbeForecast(getRemoteProbePoint(25.01,121,"2026-12-20",359))'),null);
  assert.equal(run('getRemoteProbePoint(25,121,"2026-12-22",359)'),null);
  assert.equal(run('getRemoteProbePoint(25,121,"bad",359)'),null);
  run("wxCache.get(rise.key)._received=Date.now()-30*60000");
  assert.equal(run("getRemoteProbeForecast(rise)"),null);
  assert.equal(requests(),0);
});
test("150 km low cloud prevents a favourable verdict even when closer samples look clear",()=>{
  const {run}=harness();
  const base=[[10,20,40],[10,20,40],[10,20,40],[10,20,40]];
  const evaluate=a=>run("fireCloudVerdict("+JSON.stringify(a)+")");
  assert.match(evaluate(base),/條件較有利/);
  for (const far of [75,90,100]) {
    assert.match(evaluate([...base.slice(0,3),[far,20,40]]),/150 km 遠端低雲偏多/);
  }
  assert.doesNotMatch(evaluate([...base.slice(0,3),[70,20,40]]),/條件較有利/);
});
test("unknown/invalid required path samples cannot suggest a favourable sky; known near obstruction is retained",()=>{
  const {run}=harness();
  const evaluate=a=>run("fireCloudVerdict("+JSON.stringify(a)+")");
  for(const bad of [null,-1,101,"10"]){
    assert.match(evaluate([[10,20,40],[10,20,40],[10,20,40],[bad,20,40]]),/樣本不足/);
    assert.match(evaluate([[10,20,40],[10,20,40],[10,20,40],[10,20,bad]]),/樣本不足/);
  }
  assert.match(evaluate([[10,20,40],[70,20,40]]),/潛勢偏低/);
  assert.match(evaluate([]),/樣本不足/);
});
test("out-of-range far cloud is not a bonus or penalty, zero is valid and threshold is consistent",()=>{
  const {run}=harness();
  run('const w={time:["2026-12-20T06:00"],temperature_2m:[15],relative_humidity_2m:[60],dew_point_2m:[10],precipitation_probability:[0],cloud_cover_low:[10],cloud_cover_mid:[35],cloud_cover_high:[45],wind_speed_10m:[10],wind_direction_10m:[100]};const score=v=>computePhotographyScore(w,"2026-12-20","06",20,v,-3).fireScore');
  const missing=run("score(null)");
  for(const bad of ["-1","101","NaN","Infinity",'"19"'])assert.equal(run("score("+bad+")"),missing);
  assert.ok(run("score(0)")>missing);
  assert.ok(run("score(65)")<missing);
});

test("multi-point path flags high middle cloud and refuses missing middle cloud",()=>{
  const {run}=harness(),evaluate=a=>run("fireCloudVerdict("+JSON.stringify(a)+")");
  assert.match(evaluate([[10,20,40],[10,80,40],[10,20,40],[10,20,40]]),/中雲偏多/);
  assert.match(evaluate([[10,20,40],[10,null,40],[10,20,40],[10,20,40]]),/樣本不足/);
});
