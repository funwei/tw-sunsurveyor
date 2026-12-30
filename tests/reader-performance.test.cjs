// Deterministic render-budget regression: no network or actual device timing claims.
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
function harness(){
 const c=vm.createContext({console});
 vm.runInContext(`
 const counts={hourRows:0,weekRows:0,readingNow:0,brief:0,compare:0};
 const nodes=new Map();
 const document={body:{dataset:{view:"weather"}},addEventListener(){},getElementById(id){
   if(!nodes.has(id))nodes.set(id,{style:{},dataset:{},html:"",firstElementChild:{insertAdjacentHTML(){}},querySelector(){return null},
    get innerHTML(){return this.html},set innerHTML(v){this.html=v;if(id in counts)counts[id]++}});
   return nodes.get(id);
 }};
 const window={},setInterval=()=>{},planner={date:"2026-12-26",clock:"06:00",minutes:360,spot:{label:"測試",lat:25,lon:121,elev:10}};
 let currentWxData=null,spotCompareMarkersVisible=false;
 const isBrowserOnline=true,lastWxErrorMsg="",openMeteoCooldownUntil=0;
 const freshForecast=w=>!!w?.fresh,hasForecastHour=(w,t)=>w?.time?.includes(t);
 const renderSpotComparePanel=()=>counts.compare++,renderMoonlessCalendar=()=>{},renderAdvancedWeatherPanel=()=>{};
 const ensureDailyAstroCache=()=>({sunRS:{}}),getSunPosition=()=>({alt:-2}),getMoonPosition=()=>({illum:0,isWaxing:true});
 const escapeHtmlStr=s=>s,updateCwaObservationSummary=()=>{},renderCwaTownCache=()=>{},renderTidePanel=()=>{},renderMarinePanel=()=>{};
 const getRemoteProbePoint=()=>null,getRemoteProbeForecast=()=>null;
 `,c);
 vm.runInContext(fs.readFileSync("js/ui/common.js","utf8"),c);
 vm.runInContext(fs.readFileSync("js/photo/cloud-verdict.js","utf8"),c);
 vm.runInContext(fs.readFileSync("js/ui/reader.js","utf8"),c);
 vm.runInContext(`
 const originalBrief=dayBrief;dayBrief=(...args)=>{counts.brief++;return originalBrief(...args)};
 Date.now=()=>Date.parse("2026-12-26T16:00:00+08:00");
 const time=Array.from({length:168},(_,i)=>new Date(Date.UTC(2026,11,26)+i*3600000).toISOString().slice(0,16));
 const w={fresh:true,_received:1,time,temperature_2m:time.map(()=>20),precipitation:time.map(()=>0),precipitation_probability:time.map(()=>15),
 cloud_cover:time.map(()=>50),cloud_cover_low:time.map(()=>10),cloud_cover_mid:time.map(()=>10),cloud_cover_high:time.map(()=>50)};
 currentWxData=w;
 `,c);
 return s=>vm.runInContext(s,c);
}
test("60 distinct minute selections retain stable hourly/week card DOM and avoid hidden comparison work",()=>{
 const run=harness();
 run(`for(let minute=0;minute<60;minute++){planner.minutes=360+minute;planner.clock="06:"+String(minute).padStart(2,"0");showReading(true)}`);
 const counts=JSON.parse(run("JSON.stringify(counts)"));
 console.log("reader render budget (60 same-hour selections):",JSON.stringify(counts));
 assert.equal(counts.hourRows,1);
 assert.equal(counts.weekRows,1);
 assert.equal(counts.compare,0);
 assert.ok(counts.brief<=67,"unnecessary seven-day recomputation");
 // A new hour changes the hourly selection, not the week selection.
 run('planner.clock="07:00";planner.minutes=420;showReading(true)');
 assert.equal(run("counts.hourRows"),2);
 assert.equal(run("counts.weekRows"),1);
 // New snapshot and expiry must invalidate both panels.
 run('currentWxData={...w,_received:2,precipitation_probability:time.map(()=>80)};showReading(true)');
 assert.equal(run("counts.hourRows"),3);assert.equal(run("counts.weekRows"),2);
 assert.match(run('rd("hourRows").innerHTML'),/80%/);
 run('currentWxData.fresh=false;showReading(true)');
 assert.equal(run("counts.hourRows"),4);assert.equal(run("counts.weekRows"),3);
 assert.doesNotMatch(run('rd("hourRows").innerHTML'),/80%/);
 assert.doesNotMatch(run('rd("weekRows").innerHTML'),/80%/);
 // Photo view and visible map markers must retain explicit updates.
 run('document.body.dataset.view="photo";showReading(true)');
 assert.equal(run("counts.compare"),1);
 run('document.body.dataset.view="map";spotCompareMarkersVisible=true;showReading(true)');
 assert.equal(run("counts.compare"),2);
});

test("Taiwan midnight and new day invalidate the weekly selection without stale data",()=>{
 const run=harness();
 run('showReading(true)');
 assert.match(run('rd("weekRows").innerHTML'),/data-date="2026-12-26"/);
 run('Date.now=()=>Date.parse("2026-12-27T00:00:00+08:00");showReading(true)');
 assert.equal(run("counts.hourRows"),1);
 assert.equal(run("counts.weekRows"),2);
 assert.doesNotMatch(run('rd("weekRows").innerHTML'),/data-date="2026-12-26"/);
 run('planner.date="2026-12-27";showReading(true)');
 assert.equal(run("counts.hourRows"),2);
 assert.equal(run("counts.weekRows"),3);
 assert.match(run('rd("weekRows").innerHTML'),/aria-pressed="true" data-date="2026-12-27"/);
});

test("compact wind follows the selected hour across midnight and clears expired values",()=>{
 const run=harness();
 run('w.wind_speed_10m=[];w.wind_direction_10m=[];w.wind_speed_10m[23]=4.8;w.wind_direction_10m[23]=45;w.wind_speed_10m[24]=0;w.wind_direction_10m[24]=90');
 const wind=()=>run('rd("compactWindFrom").textContent+" / "+rd("compactWind").textContent');
 run('planner.clock="23:59";planner.minutes=1439;showReading(true)');
 assert.equal(wind(),"東北風 45° / 4.8 km/h");
 run('planner.date="2026-12-27";planner.clock="00:00";planner.minutes=0;showReading(true)');
 assert.equal(wind(),"近靜風 / 0 km/h");
 run('w.wind_speed_10m[24]=10;w.wind_direction_10m[24]=null;showReading(true)');
 assert.equal(wind(),"風向 — / 10 km/h");
 run('w.fresh=false;showReading(true)');
 assert.equal(wind(),"風向 — / —");
});
