const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const ctx=vm.createContext({localStorage:{getItem:()=>null}});
for(const path of ["js/api/cache.js","js/api/cwa.js","js/photo/cloud-sea.js"])vm.runInContext(fs.readFileSync(path,"utf8"),ctx);
const profiles=vm.runInContext("CLOUD_SEA_PROFILES",ctx);
const now=Date.parse("2026-12-19T10:30:00+08:00");
const spot={lat:23.5089,lon:120.8167,elev:2450};
const prof=profiles[3];
const obs=(candidate,{rh=65,temp=15,age=10,weather="晴",visibility=">30",dataset="O-A0003-001",wind=2,dir=45,offset=0,altOffset=0}={})=>{
  const [id,name,lat,lon,elev]=candidate;
  return ctx.normalizeCwaStationObservation({StationId:id,StationName:name,GeoInfo:{StationAltitude:elev+altOffset,Coordinates:[
    {CoordinateName:"WGS84",StationLatitude:lat+offset,StationLongitude:lon}]},
    ObsTime:{DateTime:new Date(now-age*60000).toISOString()},
    WeatherElement:{AirTemperature:temp,RelativeHumidity:rh,WindSpeed:wind,WindDirection:dir,Weather:weather,VisibilityDescription:visibility}},dataset,now);
};
const model=(patch={})=>({_source:"Open-Meteo",_received:now-1000,time:["2026-12-19T10:00","2026-12-20T10:00"],temperature_2m:[20,20],dew_point_2m:[12,12],relative_humidity_2m:[60,60],visibility:[20000,20000],cloud_cover_low:[60,60],cloud_cover_mid:[20,20],cloud_cover_high:[30,30],wind_speed_10m:[5,5],wind_direction_10m:[45,45],...patch});
const pair=(h={},l={})=>[obs(prof.high[0],h),obs(prof.low[0],{rh:92,...l})];
const evaluate=(patch={})=>ctx.evaluateCloudSeaStatus({spot,stations:pair(),forecast:model(),date:"2026-12-19",minutes:630,now,...patch});
test("official profiles are geographic; do not use radar station or old station IDs",()=>{
  assert.equal(ctx.cloudSeaProfile({lat:25.0805,lon:121.7812}).high[0][0],"C0AH30");
  assert.equal(ctx.cloudSeaProfile({lat:25.0805,lon:121.7812}).low[0][0],"C2A660");
  assert.equal(ctx.cloudSeaProfile({lat:23.4182,lon:120.6698}),null);
  assert.equal(ctx.cloudSeaProfile({lat:24.137,lon:121.2758}).low[0][0],"C0H990");
});
test("green only for verified geometry, complete fresh evidence; explicitly not calibrated probability",()=>{
  const r=evaluate();
  assert.equal(r.level,"green");assert.match(r.confidence,/觀測資料/);assert.match(r.caution,/未做出景命中率校準/);
  assert.equal(evaluate({stations:pair({dataset:"O-A0001-001"})}).level,"yellow");
  assert.equal(evaluate({stations:pair({visibility:"-99"})}).level,"yellow");
  assert.equal(evaluate({forecast:model({cloud_cover_high:[null,30]})}).level,"yellow");
  assert.equal(evaluate({spot:{...spot,elev:null}}).level,"yellow");
  assert.equal(evaluate({stations:pair({wind:9})}).level,"yellow");
  assert.equal(evaluate({stations:pair({wind:null})}).level,"yellow");
});
test("white wall indicators override positive ranking even if low station is missing",()=>{
  for(const h of [{rh:90},{weather:"濃霧"},{rh:92,temp:15}]){
    const r=evaluate({stations:[obs(prof.high[0],h)]});assert.equal(r.level,"orange");assert.match(r.status,/白牆風險/);
  }
  assert.equal(evaluate({forecast:model({dew_point_2m:[19,12]})}).level,"orange");
  assert.equal(evaluate({forecast:model({visibility:[500,20000]})}).level,"orange");
});
test("missing, old, future, wrong location, wrong height, and skew cannot yield favorable ranking",()=>{
  for(const stations of [[],pair({rh:null}),pair({age:61}),pair({age:-1}),pair({offset:0.1}),pair({altOffset:300}),pair({age:10},{age:31})]){
    const r=evaluate({stations});assert.equal(r.level,"orange");assert.equal(r.confidence,"低");
  }
  const delayed=evaluate({stations:pair({age:35},{age:35})});
  assert.equal(delayed.level,"yellow");assert.equal(delayed.confidence,"低");assert.match(delayed.reason,/延遲 35 分鐘/);
  assert.equal(evaluate({stations:pair({rh:75})}).level,"yellow");
  assert.equal(evaluate({stations:pair({}, {rh:85})}).level,"yellow");
});
test("separate future and past selection from observations; do not apply current RH to another hour",()=>{
  const future=evaluate({date:"2026-12-20",stations:pair({rh:99})});
  assert.equal(future.level,"neutral");assert.equal(future.nearNow,false);assert.match(future.reason,/不套用/);
  assert.equal(evaluate({minutes:500}).nearNow,false);
  assert.equal(evaluate({forecast:model({dew_point_2m:[12,19]}),date:"2026-12-20"}).level,"orange");
});
test("LCL relative-height estimate only from fresh valid model values; missing is not zero",()=>{
  assert.equal(evaluate({stations:[]}).model.lcl,1000);
  assert.equal(evaluate({forecast:model({dew_point_2m:[null,12]})}).model.lcl,null);
  assert.equal(evaluate({forecast:model({dew_point_2m:[21,12]})}).model.lcl,null);
  assert.equal(evaluate({forecast:model({dew_point_2m:[20,12]})}).model.lcl,0);
  assert.equal(evaluate({forecast:model({_received:now-1800000})}).model,null);
  assert.equal(evaluate({forecast:model({_source:"MET Norway"})}).model,null);
});
test("Hehuan relative lower station has limited elevation contrast, never green; low-altitude unrelated location has no card",()=>{
  const p=profiles[2],r=evaluate({spot:{lat:p.lat,lon:p.lon,elev:3275},stations:[obs(p.high[0]),obs(p.low[0],{rh:92})]});
  assert.equal(r.level,"yellow");assert.equal(r.relief,326);
  assert.equal(evaluate({spot:{lat:25,lon:121,elev:20}}),null);
  assert.equal(evaluate({spot:{lat:23.4182,lon:120.6698,elev:1450}}).level,"orange");
});
test("Datun backup station only used if primary lacks usable RH/time and cannot falsely imply high confidence",()=>{
  const p=profiles[1],base={spot:{lat:p.lat,lon:p.lon,elev:1076}};
  const primary=obs(p.high[0],{age:61}),backup=obs(p.high[1]),low=obs(p.low[0],{rh:92});
  const r=evaluate({...base,stations:[primary,backup,low]});
  assert.equal(r.high.id,"466910");assert.equal(r.level,"yellow");
  const missing=evaluate({...base,stations:[low]});assert.equal(missing.high,null);assert.equal(missing.level,"orange");
});

test("official current terrain contrasts for Qingjing, Fushoushan and Tataka; never high-confidence",()=>{
  const extra=profiles.slice(4);
  assert.deepEqual(Array.from(extra,p=>p.high[0][0]),["C0I480","C2F860","C0H9Z0"]);
  assert.deepEqual(Array.from(extra,p=>p.low[0][0]),["C0I390","C0FB40","C0H9A0"]);
  for(const p of extra){
    const spot={lat:p.lat,lon:p.lon,elev:p.name==="塔塔加遊客中心"?2610:p.high[0][4]-100};
    const high=obs(p.high[0]),low=obs(p.low[0],{rh:92});
    assert.equal(ctx.cloudSeaProfile(spot).name,p.name);
    const result=evaluate({spot,stations:[high,low]});
    assert.equal(result.level,"yellow",p.name);assert.equal(result.confidence,"低");
    assert.match(result.reason,/地形代表性未經實地驗證/);
    assert.equal(evaluate({spot,stations:[high]}).level,"orange");
    assert.equal(evaluate({spot,stations:[obs(p.high[0],{rh:99}),low]}).confidence,"低");
    assert.equal(evaluate({spot,date:"2026-12-20",stations:[high,low]}).level,"neutral");
  }
  const f=extra[1],old=obs(["C0F861","梨山",24.247522,121.243669,2215]);
  assert.equal(evaluate({spot:{lat:f.lat,lon:f.lon,elev:2300},stations:[old,obs(f.low[0],{rh:92})]}).high,null);
});
test("new Tataka public preset uses official visitor center point, no duplicate identity",()=>{
  const c=vm.createContext({});vm.runInContext(fs.readFileSync("js/data/spots.js","utf8"),c);
  const rows=vm.runInContext("TAIWAN_SPOTS",c),tataka=rows.find(x=>x.name.includes("塔塔加遊客中心"));
  assert.equal(tataka.lat,23.487451);assert.equal(tataka.lon,120.891665);assert.equal(tataka.elev,2610);
  assert.equal(new Set(rows.map(x=>x.lat+"_"+x.lon)).size,rows.length);
  assert.equal(ctx.cloudSeaProfile(tataka).name,"塔塔加遊客中心");
});
