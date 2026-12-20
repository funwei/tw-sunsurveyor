const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
function harness(){const c=vm.createContext({});vm.runInContext(fs.readFileSync("js/photo/rail.js","utf8")+"\n"+fs.readFileSync("js/photo/rail-light.js","utf8"),c);return{c,run:s=>vm.runInContext(s,c)}}
const a={sequence:1,id:"1000",name:"測試前站",arrival:null,departure:"06:00",suspended:0},b={sequence:2,id:"7000",name:"測試後站",arrival:"06:30",departure:"06:32",suspended:0};
test("consecutive verified same-day station intervals only; no passage-time interpolation",()=>{
 const {c,run}=harness();c.row={suspended:0,overnight:null,stops:[a,b]};
 const r=run("railScheduleSections(row)");assert.equal(r.length,1);assert.equal(r[0].begin,"06:00");assert.equal(r[0].end,"06:30");
 for(const v of [{...c.row,suspended:1},{...c.row,suspended:null},{...c.row,overnight:"1000"},
  {...c.row,stops:[a,{...b,sequence:3}]},{...c.row,stops:[a,{...b,suspended:null}]},{...c.row,stops:[a,{...b,arrival:"24:00"}]},
  {...c.row,stops:[{...a,departure:"23:50"},{...b,arrival:"00:05",departure:"00:06"}]},{...c.row,stops:[a,{...b,arrival:null}]}]){
    c.bad=v;assert.equal(run("railScheduleSections(bad).length"),0);
 }
});
test("camera angle and actual travel direction are distinct, including wrap and north zero",()=>{
 const {run}=harness();
 assert.equal(run('railAngularDifference(359,1)'),2);assert.equal(run('railAngularDifference(0,360)'),0);
 assert.equal(run('railAngularDifference(0,NaN)'),null);assert.equal(run('railAngularDifference(0,361)'),null);
 for(const [angle,label] of [[0,"逆光"],[45,"側逆光"],[90,"側光"],[135,"側順光"],[180,"順光"]])assert.equal(run('railLightClass('+angle+')'),label);
 assert.equal(run('railLightClass(0,true)'),"車頭受光");assert.equal(run('railLightClass(180,true)'),"車尾受光");
});
test("solar samples respect the local date, below horizon, unknown heading, and confirmation gate",()=>{
 const {c,run}=harness();c.sun=(lat,lon,date)=>({az:90,alt:date.getUTCHours()===22?0:10});
 c.spot={lat:25,lon:121};
 // 06:00 Taiwan = previous day 22:00 UTC; do not show light at/below horizon.
 let r=run('railSunSample(spot,"2026-12-20",360,90,NaN,sun)');assert.equal(r.light,"太陽低於地平線");assert.equal(r.train,null);
 r=run('railSunSample(spot,"2026-12-20",480,270,90,sun)');assert.equal(r.light,"順光");assert.equal(r.train,"車頭受光");
 assert.equal(run('railSunSample(spot,"2026-02-31",480,270,90,sun)'),null);
 assert.equal(run('railLightSamples(spot,"2026-12-20","06:00","06:30",90,0,false,sun).length'),0);
 assert.equal(run('railLightSamples(spot,"2026-12-20","23:30","00:30",90,0,true,sun).length'),0);
 assert.equal(run('railLightSamples(spot,"2026-12-20","01:00","08:00",90,0,true,sun).length'),0);
 assert.equal(run('railLightSamples(spot,"2026-12-20","06:00","06:30",90,0,true,sun).length'),3);
});
