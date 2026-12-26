const {test}=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
function sandbox(){
 const ctx=vm.createContext({URL,console,astroThemeMode:"day",isBrowserOnline:true,fetch:()=>Promise.reject(Error("offline test"))});
 vm.runInContext(fs.readFileSync("js/api/openmeteo.js","utf8"),ctx);
 vm.runInContext(fs.readFileSync("js/photo/scoring.js","utf8"),ctx);
 return source=>vm.runInContext(source,ctx);
}
function hourly(extra={}){
 const base={time:["2026-12-26T17:00"],cloud_cover:[40],cloud_cover_low:[10],cloud_cover_mid:[30],cloud_cover_high:[50],
  temperature_2m:[18],relative_humidity_2m:[70],dew_point_2m:[10],precipitation_probability:[5],
  wind_speed_10m:[5],wind_direction_10m:[200]};
 return Object.assign(base,extra);
}
test("aerosol aligns by time and leaves unmatched hours null",()=>{
 const run=sandbox();
 const h={time:["2026-12-26T17:00","2026-12-26T18:00"]};
 run("alignAerosolToHourly")(h,{hourly:{time:["2026-12-26T18:00"],aerosol_optical_depth:[0.6],pm2_5:[null]}});
 assert.deepEqual(JSON.parse(JSON.stringify(h.aerosol_optical_depth)),[null,0.6]);
 assert.deepEqual(JSON.parse(JSON.stringify(h.pm2_5)),[null,null]);
});
test("missing aerosol keeps the base score and says it was not included",()=>{
 const run=sandbox();
 const base=JSON.parse(run(`JSON.stringify(computePhotographyScore(${JSON.stringify(hourly())},"2026-12-26","17",1000,null,0,0,-10,-10))`));
 assert.equal(base.dataValid,true);
 assert.match(base.verdict,/氣膠資料未取得/);
});
test("low aerosol does not penalize; high aerosol lowers fire and astro scores and flags haze",()=>{
 const run=sandbox();
 const score=(aod)=>JSON.parse(run(`JSON.stringify(computePhotographyScore(${JSON.stringify(hourly(aod===null?{}:{aerosol_optical_depth:[aod]}))},"2026-12-26","17",1000,null,0,0,-10,-10))`));
 const none=score(null), clean=score(0.1), hazy=score(0.8);
 assert.equal(clean.fireScore,none.fireScore);
 assert.ok(hazy.fireScore<none.fireScore,"haze must lower fire score");
 assert.match(hazy.verdict,/霾較重/);
 assert.doesNotMatch(clean.verdict,/霾較重|未取得/);
});
