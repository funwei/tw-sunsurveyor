const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const vm=require("node:vm");
const {loadContext,fetchBatch,validateBatch,exportOutlook}=require("../scripts/photo-outlook.cjs");
const NOW=Date.parse("2026-12-19T01:00:00+08:00");
const unit={
  temperature_2m:"°C",relative_humidity_2m:"%",dew_point_2m:"°C",precipitation_probability:"%",
  cloud_cover_low:"%",cloud_cover_mid:"%",cloud_cover_high:"%",wind_speed_10m:"km/h",wind_direction_10m:"°"};
const values={
  temperature_2m:20,relative_humidity_2m:60,dew_point_2m:10,precipitation_probability:0,
  cloud_cover_low:10,cloud_cover_mid:25,cloud_cover_high:50,wind_speed_10m:8,wind_direction_10m:45};
const ctx=loadContext(),spots=vm.runInContext("TAIWAN_SPOTS",ctx),days=ctx.newOutlook(NOW).days;
const hourlyTimes=days.flatMap(d=>Array.from({length:24},(_,h)=>d+"T"+String(h).padStart(2,"0")+":00"));
const fixture=(lat,lon)=>({
  latitude:lat,longitude:lon,utc_offset_seconds:28800,elevation:800,hourly_units:{...unit},
  hourly:{time:[...hourlyTimes],...Object.fromEntries(Object.entries(values).map(([k,v])=>[k,Array(168).fill(v)]))}
});
function mockData(url){
  const u=new URL(url);
  assert.equal(u.searchParams.get("wind_speed_unit"),"kmh");
  assert.equal(u.searchParams.get("temperature_unit"),"celsius");
  assert.equal(u.searchParams.get("timezone"),"Asia/Taipei");
  const lat=u.searchParams.get("latitude").split(",").map(Number),lon=u.searchParams.get("longitude").split(",").map(Number);
  const payload=lat.map((x,i)=>fixture(x,lon[i]));
  return payload.length===1?payload[0]:payload;
}
const reply=data=>Response.json(data);
const noSleep=async()=>{};
const fakeUrl="https://example.invalid/forecast";

test("retry one transient 503; no repeat on 429 or invalid JSON",async()=>{
  let count=0;
  const data=await fetchBatch(fakeUrl,{sleep:noSleep,fetchImpl:async()=>++count===1?new Response("",{status:503}):reply({ok:true})});
  assert.deepEqual(data,{ok:true});assert.equal(count,2);
  count=0;
  await assert.rejects(fetchBatch(fakeUrl,{sleep:noSleep,fetchImpl:async()=>{count++;return new Response("",{status:429})}}),/429/);
  assert.equal(count,1);
  count=0;
  await assert.rejects(fetchBatch(fakeUrl,{sleep:noSleep,fetchImpl:async()=>{count++;return new Response("{")}}),SyntaxError);
  assert.equal(count,1);
});

test("network failure retries once, second transient failure stops",async()=>{
  let count=0;
  await assert.rejects(fetchBatch(fakeUrl,{sleep:noSleep,fetchImpl:async()=>{count++;throw new TypeError("network error")}}),/network/);
  assert.equal(count,2);
  count=0;
  await assert.rejects(fetchBatch(fakeUrl,{sleep:noSleep,fetchImpl:async()=>{count++;return new Response("",{status:502})}}),/502/);
  assert.equal(count,2);
});

test("reject oversized body even with no Content-Length",async()=>{
  const tooBig=new Uint8Array(4_000_001);
  await assert.rejects(fetchBatch(fakeUrl,{sleep:noSleep,fetchImpl:async()=>new Response(tooBig)}),/exceeds limit/);
});

test("strict batch validates units, 168 hours, coordinates, fields, bounds; null remains missing",()=>{
  const a=spots[0],b=spots[1],f=()=>fixture(a.lat,a.lon);
  assert.equal(validateBatch(ctx,[a],f(),days).length,1);
  assert.throws(()=>validateBatch(ctx,[a,b],[f()],days),/count/);
  for(const [change,message] of [
    [x=>x.hourly_units.wind_speed_10m="m/s",/unit/],
    [x=>delete x.hourly_units, /unit/],
    [x=>x.hourly.time[10]=x.hourly.time[9],/hour sequence/],
    [x=>x.utc_offset_seconds=0,/time zone/],
    [x=>x.latitude=null,/grid/],
    [x=>x.latitude=a.lat+1,/grid/],
    [x=>x.hourly.cloud_cover_low.pop(),/Incomplete/],
    [x=>x.hourly.wind_direction_10m[2]=361,/Invalid/],
    [x=>x.hourly.cloud_cover_low[3]=-999,/Invalid/],
    [x=>x.hourly.relative_humidity_2m[4]=101,/Invalid/],
    [x=>x.hourly.wind_speed_10m[2]="12",/Invalid/],
  ]){const x=f();change(x);assert.throws(()=>validateBatch(ctx,[a],x,days),message)}
  const x=f();x.hourly.cloud_cover_low[0]=null;
  assert.equal(validateBatch(ctx,[a],x,days)[0].hourly.cloud_cover_low[0],null);
});

test("successful export: exact count, one-point final batch, truthful timestamps, atomic replacement",async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"outlook-test-")),dest=path.join(dir,"photo-outlook.json");
  try{
    fs.writeFileSync(dest,"old snapshot");
    let count=0,ticks=0;
    const result=await exportOutlook({ctx,spots:spots.slice(0,21),dest,clock:()=>NOW+(ticks++?1200:0),
      sleep:noSleep,fetchImpl:async url=>{count++;return reply(mockData(url))}});
    const saved=JSON.parse(fs.readFileSync(dest,"utf8"));
    assert.equal(count,2);assert.equal(saved.pointCount,21);assert.equal(saved.expectedPointCount,21);
    assert.equal(saved.received,NOW);assert.equal(saved.updatedAt,new Date(NOW+1200).toISOString());
    assert.equal(Object.keys(saved.points).length,21);assert.equal(Object.keys(result.points).length,21);
    assert.deepEqual(fs.readdirSync(dir),["photo-outlook.json"]);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test("failed second batch or completely unavailable location never overwrites previous snapshot",async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"outlook-test-")),dest=path.join(dir,"photo-outlook.json");
  try{
    fs.writeFileSync(dest,"last valid snapshot");let count=0;
    await assert.rejects(exportOutlook({ctx,spots:spots.slice(0,21),dest,clock:()=>NOW,sleep:noSleep,
      fetchImpl:async url=>++count===1?reply(mockData(url)):new Response("",{status:429})}),/429/);
    assert.equal(count,2);assert.equal(fs.readFileSync(dest,"utf8"),"last valid snapshot");
    await assert.rejects(exportOutlook({ctx,spots:spots.slice(0,1),dest,clock:()=>NOW,sleep:noSleep,
      fetchImpl:async url=>{const data=mockData(url);data.hourly.cloud_cover_low.fill(null);return reply(data)}}),/unusable/);
    assert.equal(fs.readFileSync(dest,"utf8"),"last valid snapshot");
    assert.deepEqual(fs.readdirSync(dir),["photo-outlook.json"]);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test("invalid physical values, null, and negative counters are not scored",()=>{
  const x=fixture(spots[0].lat,spots[0].lon);
  for(const [key,value] of [["cloud_cover_low",101],["wind_direction_10m",-1],["wind_speed_10m",-10],["relative_humidity_2m",null],["dew_point_2m",-999]]){
    const copy=structuredClone(x.hourly);copy[key][6]=value;
    const score=ctx.computePhotographyScore(copy,days[0],"06",757,null,-5,0,-10,0);
    assert.equal(score.dataValid,false);assert.equal(score.score,null);
  }
});

test("no export across Taiwan-local midnight or an expired collection interval",async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"outlook-test-")),dest=path.join(dir,"photo-outlook.json");
  try {
    fs.writeFileSync(dest,"old");let ticks=0;
    const almostMidnight=Date.parse("2026-12-19T23:59:59+08:00");
    await assert.rejects(exportOutlook({ctx,spots:spots.slice(0,1),dest,clock:()=>almostMidnight+(ticks++?2000:0),
      sleep:noSleep,fetchImpl:async url=>reply(mockData(url))}),/crossed Taiwan civil day/);
    assert.equal(fs.readFileSync(dest,"utf8"),"old");
    ticks=0;
    await assert.rejects(exportOutlook({ctx,spots:spots.slice(0,1),dest,clock:()=>NOW+(ticks++?30*60000:0),sleep:noSleep,fetchImpl:async url=>reply(mockData(url))}),/expired/);
    assert.equal(fs.readFileSync(dest,"utf8"),"old");
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test("outlook rows fail closed for invalid scores/times and preserve zero, null and warnings",()=>{
  const date=days[1],base={min:360,fire:0,sea:0,warning:""};
  const assess=sample=>JSON.parse(JSON.stringify(ctx.assessOutlookPeriod(sample,date,NOW)));
  assert.deepEqual(assess(base),{min:360,fire:0,sea:0,reason:""});
  assert.equal(assess({...base,sea:null}).sea,null);
  for (const sea of [-1,101,"50",NaN,Infinity]) {
    const row=assess({...base,sea});
    assert.equal(row.fire,0);
    assert.equal(row.sea,null);
  }
  for (const fire of [-1,101,"50",NaN,Infinity,null]) {
    const row=assess({...base,fire});
    assert.equal(row.fire,null);
    assert.equal(row.sea,null);
    assert.ok(row.reason);
  }
  for (const min of [null,-1,1441,360.5,"360"]) {
    const row=assess({...base,min});
    assert.equal(row.min,null);
    assert.equal(row.fire,null);
    assert.ok(row.reason);
  }
  for (const sample of [null,undefined,[],true,{}, {...base,warning:42}]) {
    assert.equal(assess(sample).fire,null);
    assert.ok(assess(sample).reason);
  }
  const warning="山區濃霧風險".repeat(20);
  assert.deepEqual(assess({...base,fire:99,sea:99,warning}),{min:360,fire:null,sea:null,reason:warning});
  assert.equal(ctx.assessOutlookPeriod(base,days[0],NOW+12*3600000).reason,"時段已過");
});
