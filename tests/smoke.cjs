const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('index.html','utf8');
const paths = [...html.matchAll(/<script src="\.\/([^"?]+)(?:\?[^"]*)?"><\/script>/g)].map(m=>m[1]);
assert.ok(paths.length >= 20);
assert.equal((html.match(/<script>/g)||[]).length,0);
assert.equal((html.match(/<style>/g)||[]).length,0);
for(const m of html.matchAll(/<link rel="stylesheet" href="\.\/([^"?]+)(?:\?[^"]*)?"/g))assert.ok(fs.existsSync(m[1]),m[1]);
const src = p=>fs.readFileSync(p,'utf8');
for(const p of paths)new vm.Script(src(p),{filename:p});
new vm.Script(paths.map(src).join('\n'),{filename:'all-classic-scripts.js'});
const mem={getItem:()=>null,removeItem:()=>{}};
const c = vm.createContext({console,URL,localStorage:mem,sessionStorage:mem});
const run = s=>vm.runInContext(s,c);
run('const RAD=Math.PI/180, DEG=180/Math.PI; let astroThemeMode="night";');
for(const p of ['js/data/spots.js','js/photo/scoring.js','js/map/cctv.js','js/map/astronomy.js','js/ui/moonless-calendar.js'])run(src(p));
assert.ok(run('TAIWAN_SPOTS.length')>50);
assert.equal(run('computePhotographyScore(null,"2026-06-01","03",750).score'),null);
assert.equal(run('computePhotographyScore({time:["2026-06-01T03:00"]},"2026-06-01","03",750).dataValid'),false);
run('const w={time:["2026-06-01T03:00"],temperature_2m:[20],relative_humidity_2m:[60],dew_point_2m:[10],precipitation_probability:[0],cloud_cover_low:[0],cloud_cover_mid:[0],cloud_cover_high:[0],wind_speed_10m:[5],wind_direction_10m:[100]}');
assert.equal(run('findHourlyIndex(w,"2026-06-01","04")'),-1);
assert.equal(run('computePhotographyScore(w,"2026-06-01","03",750,null,-17,100,-5,45).astroScore'),0);
assert.equal(run('computePhotographyScore(w,"2026-06-01","03",750,null,-25,100,-5,45).astroScore'),run('computePhotographyScore(w,"2026-06-01","03",750,null,-25,0,-5,45).astroScore'));
assert.equal(run('moonlessMonthWindows(25,121,"2026-12").length'),0);
assert.equal(run('moonlessMonthWindows(25,121,"2026-06").length'),25);
assert.equal(run('hasTdxCredentials()'),false);
assert.equal(run('usableCameraUrl("javascript:alert(1)")'),'');
assert.equal(run('parseTdxCameras([{PositionLat:25,PositionLon:121,VideoImageURL:"https://example.invalid/a.jpg",CCTVID:"one"}]).length'),1);
run('const map={distance:(_c,p)=>p[0]}; roadCameras=Array.from({length:50},(_,i)=>({lat:i/100+25,lon:121,imgUrl:"https://example.invalid/"+i}));');
assert.equal(run('visibleRoadCameras({contains:()=>true},[25,121]).length'),40);
console.log('PASS: script syntax/order, CSS assets, missing/invalid forecast, lunar gates, moonless month, CCTV URL and 40-camera limit');
run(src('js/api/cache.js'));
run('const document={addEventListener(){}},setInterval=()=>{}');
run(src('js/ui/reader.js'));
for(const [width,saved,expected] of [[390,null,true],[1024,null,false],[390,'0',false],[1024,'1',true]]){
 const local={getItem:key=>key==='tw_reader_map_folded'?saved:null,setItem(){}};
 const context=vm.createContext({window:{innerWidth:width},localStorage:local,document:{addEventListener(){}},setInterval(){}});
 vm.runInContext(src('js/ui/reader.js'),context);
 assert.equal(vm.runInContext('readerMapFolded',context),expected,`reader map default ${width}px saved=${saved}`);
}
console.log('PASS: mobile map defaults folded and explicit preference wins');

 // Missing or expired forecast must still render the reading view.
 const readerCtx=vm.createContext({console});
 vm.runInContext(`
 const nodes=new Map();
 const document={body:{dataset:{view:"weather"}},addEventListener(){},getElementById(id){if(!nodes.has(id))nodes.set(id,{style:{},firstElementChild:{insertAdjacentHTML(){}},querySelector(){return null}});return nodes.get(id)}};
 const window={},setInterval=()=>{},planner={date:"2026-06-01",clock:"03:00",spot:{label:"test",lat:25,lon:121}},isBrowserOnline=true,lastWxErrorMsg="";
 let currentWxData=null;
 const freshForecast=w=>!!w?.fresh,renderSpotComparePanel=()=>{},renderMoonlessCalendar=()=>{},renderAdvancedWeatherPanel=()=>{},ensureDailyAstroCache=()=>({sunRS:{}}),getSunPosition=()=>({alt:-20}),getMoonPosition=()=>({illum:0,isWaxing:true}),escapeHtmlStr=s=>s,updateCwaObservationSummary=()=>{},renderCwaTownCache=()=>{},renderTidePanel=()=>{},renderMarinePanel=()=>{},renderParkingPanel=()=>{};
 `,readerCtx);
 vm.runInContext(src('js/ui/common.js'),readerCtx);
 vm.runInContext(src('js/api/forecast-schema.js'),readerCtx);
 vm.runInContext(src('js/api/openmeteo.js'),readerCtx);
 vm.runInContext('let openMeteoCooldownUntil=0;',readerCtx);
 vm.runInContext(src('js/photo/cloud-verdict.js'),readerCtx);
 vm.runInContext(src('js/ui/reader.js'),readerCtx);
 assert.match(vm.runInContext('forecastLayerNote({_source:"MET Norway"})',readerCtx),/缺少分層雲量與能見度/);
 assert.equal(vm.runInContext('forecastLayerNote({_source:"Open-Meteo"})',readerCtx),'');
 assert.equal(vm.runInContext('readerWeatherValue("cloud_cover",42,"%")',readerCtx),'42%');
 vm.runInContext('showReading(true);currentWxData={_received:1};showReading(true)',readerCtx);
 assert.match(vm.runInContext('nodes.get("readingNow").innerHTML',readerCtx),/預報資料過期/);
 console.log('PASS: reader renders missing and expired forecast');
// Elevation-only edits must invalidate the rendered location, including zero and unknown.
 for(const [elev,label] of [[757,"757 m"],[0,"0 m"],[null,"暫無資料"]]){
   vm.runInContext('planner.spot.elev='+JSON.stringify(elev)+';showReading(true)',readerCtx);
   assert.ok(vm.runInContext('nodes.get("readingNow").innerHTML',readerCtx).includes('海拔 '+label),'reader elevation: '+label);
 }
 console.log('PASS: reader invalidates on elevation-only changes');
// Visibility is metres in the model, kilometres in both mobile weather displays.
 for(const [meters,display] of [[30520,"30.52 km"],[1000,"1 km"],[500,"0.5 km"],[5,"0.005 km"],[0,"0 km"],[0.5,"低於 0.001 km"],[null,"—"],[-1,"—"],[200001,"—"],["30520","—"]]){
   readerCtx.testVis=meters;
   vm.runInContext('currentWxData={fresh:true,_source:"Open-Meteo",time:["2026-06-01T03:00"],visibility:[testVis]};showReading(true)',readerCtx);
   assert.equal(vm.runInContext('nodes.get("compactVisibility").textContent',readerCtx),display);
   assert.ok(vm.runInContext('nodes.get("readingNow").innerHTML',readerCtx).includes("<span>能見度</span><b>"+display+"</b>"));
   assert.equal(vm.runInContext('currentWxData.visibility[0]',readerCtx),meters);
 }
 vm.runInContext('currentWxData.fresh=false;showReading(true)',readerCtx);
 assert.equal(vm.runInContext('nodes.get("compactVisibility").textContent',readerCtx),"—");
 console.log('PASS: compact and detailed visibility in km; original metre data unchanged');


// The weekly maximum is a single hourly value, not the daily probability.
// Equal peaks report first time and number of samples, not rain duration.
run('const rainDay={time:Array.from({length:25},(_,i)=>i===24?"2026-06-02T00:00":"2026-06-01T"+String(i).padStart(2,"0")+":00"),precipitation_probability:Array(25).fill(15),precipitation:Array(25).fill(0)};');
run('rainDay.precipitation_probability[18]=99');
assert.equal(run('dayBrief(rainDay,"2026-06-01").pop'),'99%');
assert.equal(run('dayBrief(rainDay,"2026-06-01").peak'),'最高值 18:00');
run('rainDay.precipitation_probability[3]=99');
assert.equal(run('dayBrief(rainDay,"2026-06-01").peak'),'首次最高值 03:00（共 2 筆整點）');
assert.equal(run('dayBrief({...rainDay,precipitation_probability:Array(25).fill(0)},"2026-06-01").peak'),'');
for(const bad of ['null','NaN','-1','101']){
 assert.equal(run('dayBrief({...rainDay,precipitation_probability:[...rainDay.precipitation_probability.slice(0,24),'+bad+']},"2026-06-01").pop'),'—');
}
assert.equal(run('dayBrief({...rainDay,time:[...rainDay.time.slice(0,24),rainDay.time[23]]},"2026-06-01").pop'),'—');
assert.equal(run('dayBrief({...rainDay,time:rainDay.time.slice(0,24)},"2026-06-01").peak'),'');
assert.equal(run('dayBrief(null,"2026-06-01").pop'),'—');
assert.equal(run('dayBrief(rainDay,"2026-06-01").sum'),'0.0 mm');
console.log('PASS: weekly hourly rain peak, ties, missing or invalid data');

run('const now=Date.parse("2026-06-01T00:00:00+08:00")');
for(const minutes of [29,30,31])assert.equal(run('freshForecast({_received:now-'+minutes+'*60000},now)'),minutes<30);
assert.equal(run('freshForecast({},now)'),false);
assert.equal(run('freshForecast({_received:now+1},now)'),false);
run('const fog={...w,dew_point_2m:[20],relative_humidity_2m:[99]};');
assert.ok(run('computePhotographyScore(fog,"2026-06-01","03",750,null,-25,0,-10,45).score')<80);
assert.match(run('computePhotographyScore(w,"2026-06-01","03",750,null,-25,100,45,45).tag'),/月光/);
run('const dawnDusk={rise:{min:390},set:{min:1050}},brief={_received:now,time:["2026-06-01T06:00","2026-06-01T07:00","2026-06-01T17:00","2026-06-01T18:00"],precipitation_probability:[55,55,10,10],cloud_cover_low:[0,0,50,50],relative_humidity_2m:[60,60,60,60],temperature_2m:[20,20,20,20],dew_point_2m:[10,10,10,10]}');
assert.match(run('lightBrief(brief,"2026-06-01",dawnDusk,now)'),/優先考慮夕光/);
assert.doesNotMatch(run('lightBrief(brief,"2026-06-01",dawnDusk,now+1800000)'),/優先考慮/);
assert.match(run('lightBrief(brief,"2026-06-01",dawnDusk,now+86400000)'),/已過/);
run(src('js/photo/outlook-data.js'));
// Missing hourly rows must not abort other spots or bridge a gap at midnight.
run(`
  const gapNight="2026-12-31", gapNow=Date.parse(gapNight+"T22:00:00+08:00");
  const gapSky=()=>({sun:-25,moon:-10,illum:15});
  const gapHours=["2026-12-31T22:00","2026-12-31T23:00","2027-01-01T00:00","2027-01-01T01:00"]
    .map(stamp=>({stamp,cloud:0,rain:0}));
  const gapRows=[gapHours[0],gapHours[1],null,gapHours[3]];
  const gapData={days:[gapNight],received:gapNow,points:{
    "25_121":{nights:{[gapNight]:gapRows}},
    "24_121":{nights:{[gapNight]:gapHours}}
  }};
`);
assert.equal(run('assessStarNight(gapRows,gapSky,gapNow)'),null);
assert.equal(run('assessStarNight(gapHours,gapSky,gapNow+3600001)'),null);
assert.equal(run('findStarRecommendations([{lat:25,lon:121},{lat:24,lon:121}],gapData,gapNight,gapNow,gapSky).map(r=>r.spot.lat+":"+r.win.end).join()'),"24:2027-01-01T01:00");
run('const example=newOutlook(now); const fmtMinToHHMM=n=>String(n)');
// A contradictory midnight must not complete a three-hour window in either input path.
run(`
  const duplicateNight=[...gapHours.slice(0,3),{...gapHours[2],cloud:100,rain:100},gapHours[3]];
  const duplicateData=newOutlook(gapNow);
  const duplicateHourly={
    time:[gapNight+"T00:00",...duplicateNight.map(s=>s.stamp)],
    cloud_cover:[0,...duplicateNight.map(s=>s.cloud)],
    precipitation_probability:[0,...duplicateNight.map(s=>s.rain)]
  };
  addOutlookBatch(duplicateData,[{lat:25,lon:121,elev:50}],
    {latitude:25,longitude:121,utc_offset_seconds:28800,hourly:duplicateHourly});
  const exportedNight=duplicateData.points["25_121"].nights[gapNight];
`);
assert.equal(run('assessStarNight(duplicateNight,gapSky,gapNow)'),null);
assert.equal(run('exportedNight.map(s=>s.stamp).join()'),"2026-12-31T22:00,2026-12-31T23:00,2027-01-01T01:00");
assert.equal(run('assessStarNight(exportedNight,gapSky,gapNow)'),null);
assert.equal(run('assessStarNight(gapHours,gapSky,gapNow).hours'),4);
assert.throws(()=>run('addOutlookBatch(example,[TAIWAN_SPOTS[0]],[])'));
run('const hours={};for(const k of Object.keys(w))hours[k]=Array.from({length:24},(_,i)=>k==="time"?"2026-06-01T"+String(i).padStart(2,"0")+":00":w[k][0]);');
// Duplicate twilight forecasts must not be ranked by whichever row came first.
run(`
  const twilightSpot={lat:25,lon:121,elev:900};
  const twilightCompare=(data,part)=>evaluateSpotCompare(twilightSpot,data,"2026-06-01",part);
  const repeatDawn=Object.fromEntries(Object.entries(hours).map(([key,values])=>[key,[...values,values[5]]]));
  repeatDawn.precipitation_probability[24]=100;
`);
assert.ok(run('Number.isFinite(twilightCompare(hours,"dawn").fireScore) && Number.isFinite(twilightCompare(hours,"dawn").seaScore)'));
assert.equal(run('twilightCompare(repeatDawn,"dawn").fireScore'),null);
assert.equal(run('twilightCompare(repeatDawn,"dawn").seaScore'),null);
assert.match(run('twilightCompare(repeatDawn,"dawn").summary'),/資料不足/);
assert.equal(run('computePhotographyScore(repeatDawn,"2026-06-01","05",900).dataValid'),false);
assert.deepEqual(run('twilightCompare(repeatDawn,"dusk")'),run('twilightCompare(hours,"dusk")'));
// A half-hour row with seconds must never mask the actual 05:00 rain risk.
run(`
  const wetDawn={...hours,precipitation_probability:hours.precipitation_probability.slice()};
  wetDawn.precipitation_probability[5]=100;
  const mixedDawn=Object.fromEntries(Object.entries(wetDawn).map(([k,v])=>[k,[k==="time"?"2026-06-01T05:30:00":hours[k][5],...v]]));
`);
assert.match(run('twilightCompare(mixedDawn,"dawn").warning'),/降雨風險/);
assert.equal(run('twilightCompare(mixedDawn,"dawn").fireScore'),null);
assert.equal(run('twilightCompare(mixedDawn,"dawn").seaScore'),null);
assert.deepEqual(run('twilightCompare(mixedDawn,"dawn")'),run('twilightCompare(wetDawn,"dawn")'));
run('const point=TAIWAN_SPOTS[0];const response={latitude:point.lat,longitude:point.lon,utc_offset_seconds:28800,hourly:hours};addOutlookBatch(example,[point],[response]);');
assert.equal(run('hasOutlookData(example)'),true);
assert.equal(run('Object.values(example.points)[0].periods[2].fire'),null);
run('hours.relative_humidity_2m.fill(99);addOutlookBatch(example,[point],[response])');
assert.match(run('Object.values(example.points)[0].periods[0].warning'),/結露/);
assert.equal(run('Object.values(example.points)[0].periods[0].sea'),null);
console.log('PASS: forecast expiry, fog, moonlight, twilight selection and map data');
run(src("js/photo/framing.js"));
const horizontal=run("lensAngles(24,36,24).horizontal");
assert.ok(Math.abs(horizontal-73.74)<.01);
assert.equal(horizontal,run("lensAngles(24,36,24,true).vertical"));
assert.ok(run("lensAngles(24,23.5,15.6).horizontal")<horizontal);
assert.equal(run("example.days.length"),7);
assert.equal(run("Object.values(example.points)[0].periods.length"),14);
run(src("js/ui/photo-brief.js"));
assert.equal(run('weekPhotoHours(point,{...hours,_received:now},"fireScore",now).length'),0);
run('hours.relative_humidity_2m.fill(60);hours.cloud_cover_high.fill(45);hours.cloud_cover_mid.fill(25)');
assert.equal(run('weekPhotoHours(point,{...hours,_received:now},"fireScore",now).length'),1);
assert.equal(run('weekPhotoHours(point,{...hours,_received:now},"fireScore",now+1800000).length'),0);
console.log("PASS: framing, angle wrap, seven-day ranking");

// Worker tests use local mock AI/cache/rate-limit services, never paid API calls.
require("node:child_process").execFileSync(process.execPath,["--test","tests/worker-brief.test.mjs"],{stdio:"inherit"});

// All wind display paths share the same 16 bearings and calm-speed units.
const windCtx=vm.createContext({window:{matchMedia:()=>({addEventListener(){}})},console});
const windRun=s=>vm.runInContext(s,windCtx);
windRun(src('js/ui/common.js'));
windRun(src('js/api/cache.js'));
windRun(src('js/map/wind.js'));
const windNames=["正北","北北東","東北","東北東","正東","東南東","東南","南南東","正南","南南西","西南","西南西","正西","西北西","西北","北北西"];
for (let i=0;i<16;i++){
  const a=i*22.5;
  assert.equal(windRun('windDirectionText('+a+',10)'),windNames[i]+'風 '+a+'°');
  // Both sides of every sector boundary, including north wrap.
  const b=(a+11.25)%360;
  assert.equal(windRun('windDirectionText('+((b-0.001+360)%360)+',10)').split('風')[0],windNames[i]);
  assert.equal(windRun('windDirectionText('+((b+0.001)%360)+',10)').split('風')[0],windNames[(i+1)%16]);
}
assert.equal(windRun('windDirectionText(360,10)'),'正北風 360°');
assert.equal(windRun('windDirectionText(45,3.59)'),'近靜風（方向不定）');
assert.equal(windRun('windDirectionText(null,0)'),'近靜風（方向不定）');
assert.equal(windRun('windDirectionText(45,3.6)'),'東北風 45°');
assert.equal(windRun('isCalmWind(0.99,"m/s")'),true);
assert.equal(windRun('isCalmWind(1,"m/s")'),false);
for(const bad of ['null','undefined','NaN','Infinity','-1','361','"45"']){
  assert.equal(windRun('windDirectionText('+bad+',10)'),'無資料');
  assert.equal(windRun('windToDegrees('+bad+')'),null);
}
for(const bad of ['null','undefined','NaN','Infinity','-1','"1"'])assert.equal(windRun('validWindSpeed('+bad+')'),false);
assert.equal(windRun('windToDegrees(45)'),225);
assert.equal(windRun('windToDegrees(270)'),90);
assert.equal(windRun('windToDegrees(360)'),180);
const vec=windRun('windVectorsForHour([0,90,180,270,45,null].map(d=>({time:["t"],wind_speed_10m:[10],wind_direction_10m:[d]})),"t")');
for(const [v,e,s] of [[vec[0],0,10],[vec[1],-10,0],[vec[2],0,-10],[vec[3],10,0],[vec[4],-Math.sqrt(50),Math.sqrt(50)]]){
  assert.ok(Math.abs(v.east-e)<1e-8);assert.ok(Math.abs(v.south-s)<1e-8);
}
assert.equal(vec[5],null);
// The spot arrow's first projected destination must be downwind, not from.
windRun('let status={textContent:""},projected=[],cleared=0;const document={getElementById:()=>status};const planner={date:"2026-06-01",minutes:180,spot:{lat:25,lon:121}};let currentWxData={_received:Date.now(),time:["2026-06-01T03:00"],wind_speed_10m:[10],wind_direction_10m:[45]};const fmtMinToHHMM=()=>"03:00";const visualMode="map",layerPrefs={wind:true};const mapGuideDistance=()=>1,mapGuideFraction=()=>1;const projectDestination=(lat,lon,az,d)=>{projected.push(az);return [lat,lon]};const L={polyline:()=>({addTo(){return this},getElement(){return null}})};mapWindLayer={clearLayers(){cleared++}};');
windRun('renderMapWind()');
assert.equal(windRun('projected[0]'),225);
assert.match(windRun('status.textContent'),/東北風 45°.*西南 225°/);
windRun('currentWxData.wind_direction_10m[0]=357.9;currentWxData.wind_speed_10m[0]=13.7;renderMapWind()');
assert.equal(windRun('status.textContent'),'風向｜03:00 正北風 357.9° 13.7 km/h → 正南 177.9°');
windRun('currentWxData.wind_speed_10m[0]=3.59;renderMapWind()');
assert.equal(windRun('mapWindRenderKey'),'');
assert.match(windRun('status.textContent'),/近靜風/);
windRun('currentWxData.wind_speed_10m[0]=10;currentWxData.wind_direction_10m[0]=null;renderMapWind()');
assert.equal(windRun('mapWindRenderKey'),'');
assert.match(windRun('status.textContent'),/來向未取得/);
windRun('currentWxData._received=Date.now()-31*60000;renderMapWind()');
assert.match(windRun('status.textContent'),/預報過期/);
console.log('PASS: 16 wind bearings, sector boundaries, missing values, calm units, downwind vector and map arrow');

// Mock forecast exporter: no calls to public weather APIs during CI.
require("node:child_process").execFileSync(process.execPath,["--test","tests/photo-outlook.test.cjs"],{stdio:"inherit"});

// CWA observation fixtures: strict numeric fields, age, and source deduplication.
require("node:child_process").execFileSync(process.execPath,["--test","tests/cwa-observation.test.cjs"],{stdio:"inherit"});

require("node:child_process").execFileSync(process.execPath,["--test","tests/astro-night.test.cjs"],{stdio:"inherit"});

// Winter sky geometry, local quality and card interaction.
require("node:child_process").execFileSync(process.execPath,["--test","tests/winter-sky.test.cjs"],{stdio:"inherit"});

// Cloud-sea evidence uses fixtures only; no CWA key or live calls.
require("node:child_process").execFileSync(process.execPath,["--test","tests/cloud-sea.test.cjs"],{stdio:"inherit"});

// Private Worker: actual local SQLite transactions and mocked Access/CWA/AI.
require("node:child_process").execFileSync(process.execPath,["--test","tests/private-worker.test.mjs"],{stdio:"inherit"});

// Official tide event reference-datum and coastal-relevance fixtures.
require("node:child_process").execFileSync(process.execPath,["--test","tests/tide.test.cjs"],{stdio:"inherit"});

// CCTV catalog and URL guards; readiness is not a guarantee of live conditions.
require("node:child_process").execFileSync(process.execPath,["--test","tests/cctv.test.cjs"],{stdio:"inherit"});

require("node:child_process").execFileSync(process.execPath,["--test","tests/weather-network.test.cjs"],{stdio:"inherit"});

// Light-path direction, complete distance samples and valid cloud ranges.
require("node:child_process").execFileSync(process.execPath,["--test","tests/light-path.test.cjs"],{stdio:"inherit"});

// Marine forecast: official point samples, strict time, units and location.
require("node:child_process").execFileSync(process.execPath,["--test","tests/marine.test.cjs"],{stdio:"inherit"});

// Optional aerosol (AOD) alignment and haze penalty; missing AOD must not change scores.
require("node:child_process").execFileSync(process.execPath,["--test","tests/aerosol.test.cjs"],{stdio:"inherit"});


// Local custom spot files, non-destructive merge, storage write failure and recovery.
require("node:child_process").execFileSync(process.execPath,["--test","tests/custom-spots.test.cjs"],{stdio:"inherit"});

// Satellite modal: cancellation, offline retry and bounded historical playback (mock Image).
require("node:child_process").execFileSync(process.execPath,["--test","tests/satellite.test.cjs"],{stdio:"inherit"});

// Optional IFS atmospheric fields with strict units, grid, and selected-hour validation.
require("node:child_process").execFileSync(process.execPath,["--test","tests/advanced-weather.test.cjs"],{stdio:"inherit"});

require("node:child_process").execFileSync(process.execPath,["--test","tests/twilight.test.cjs"],{stdio:"inherit"});

require("node:child_process").execFileSync(process.execPath,["--test","tests/jma.test.cjs"],{stdio:"inherit"});

// Detailed and hourly reader must reject invalid values just like compact weather.
for(const [k,v,u] of [["precipitation_probability",101,"%"],["relative_humidity_2m",-1,"%"],["cloud_cover_low",120,"%"],["temperature_2m",999,"°C"],["precipitation",-1," mm"],["wind_speed_10m",501," km/h"],["dew_point_2m",null,"°C"]]){
 assert.equal(run("readerWeatherValue("+JSON.stringify(k)+","+JSON.stringify(v)+","+JSON.stringify(u)+")"),"—");
}
assert.equal(run('readerWeatherValue("precipitation_probability",0,"%")'),"0%");
assert.equal(run('readerWeatherValue("temperature_2m",-5,"°C")'),"-5°C");
console.log("PASS: detailed reader numeric ranges and missing values");

require('node:child_process').execFileSync(process.execPath,['tests/target-hour.cjs'],{stdio:'inherit'});

require("node:child_process").execFileSync(process.execPath,["--test","tests/cloud-verdict.test.cjs"],{stdio:"inherit"});

// Actual astronomical position, not a mocked altitude, at a non-hour dawn.
run(src('js/photo/cloud-verdict.js'));
run('const planner={spot:{lat:25.03,lon:121.56}}; const lightData={_received:Date.now(),time:["2026-12-26T06:00","2026-12-26T07:00"],cloud_cover:[60,60],cloud_cover_low:[10,10],cloud_cover_mid:[20,20],cloud_cover_high:[50,50]};');
assert.equal(run('compactCloudVerdict(lightData,"2026-12-26","06:00",lightData).code'),'watch');
assert.equal(run('compactCloudVerdict(lightData,"2026-12-26","06:39",lightData).code'),'promising');
assert.equal(run('compactCloudVerdict(lightData,"2026-12-26","06:39",{...lightData,cloud_cover_mid:[20,90]}).code'),'blocked');
console.log('PASS: actual solar minute and bracketing cloud forecast agree');

require("node:child_process").execFileSync(process.execPath,["--test","tests/reader-performance.test.cjs"],{stdio:"inherit"});
require('node:child_process').execFileSync(process.execPath,['tests/scenic-cameras.test.cjs'],{stdio:'inherit'});

require("node:child_process").execFileSync(process.execPath,["tests/star-outlook.cjs"],{stdio:"inherit"});
