const {test}=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const ctx=vm.createContext({document:{addEventListener(){}},setInterval(){}});
vm.runInContext("function freshForecast(w,n){return Number.isFinite(w?._received)&&n>=w._received&&n-w._received<1800000}\n"+fs.readFileSync("js/ui/reader.js","utf8"),ctx);
const date="2026-06-01",now=Date.parse(date+"T00:00:00+08:00");
const fixture=(time=["2026-06-01T05:00","2026-06-01T06:00","2026-06-01T07:00"])=>({_received:now,time,
  precipitation_probability:time.map(()=>0),cloud_cover_low:time.map(()=>0),relative_humidity_2m:time.map(()=>60),
  temperature_2m:time.map(()=>20),dew_point_2m:time.map(()=>10)});
const check=(w,minute=375,n=now)=>ctx.twilightWindowAssessment(w,date,{min:minute},"晨光",n);
test("bracket dawn across three samples, retain zero and worst-case combined risk",()=>{
 const w=fixture();w.precipitation_probability[1]=15;w.cloud_cover_low[1]=40;w.cloud_cover_low[2]=50;
 const r=check(w);
 assert.equal(r.required,3);assert.equal(r.count,3);assert.equal(r.complete,true);assert.equal(r.rank,55);assert.equal(r.rain,15);assert.equal(r.low,50);assert.equal(r.risk,false);
});
test("rain at end of window and fog at previous hour both block recommendation",()=>{
 const w=fixture();w.precipitation_probability[2]=50;assert.equal(check(w).risk,true);
 w.precipitation_probability[2]=0;w.dew_point_2m[0]=19;
 assert.equal(check(w).fog,true);assert.equal(check(w).risk,true);
});
test("no ranking on missing timeline, invalid or missing observations; retain known warning",()=>{
 const w=fixture();w.relative_humidity_2m[1]=null;w.cloud_cover_low[2]=85;
 const r=check(w);assert.equal(r.complete,false);assert.equal(r.rank,null);assert.equal(r.risk,true);
 w.relative_humidity_2m[1]=102;assert.equal(check(w).complete,false);
 const short=fixture(["2026-06-01T06:00"]);assert.equal(check(short).count,1);assert.equal(check(short).required,3);
});
test("midnight cross-day bracket keeps correct calendar day and applies expiry/past gates",()=>{
 const w=fixture(["2026-05-31T23:00","2026-06-01T00:00","2026-06-01T01:00"]);
 const r=check(w,10,Date.parse("2026-05-31T23:50:00+08:00"));
 assert.equal(r.complete,false); // acquired after the simulated now
 w._received=Date.parse("2026-05-31T23:45:00+08:00");
 const valid=check(w,10,Date.parse("2026-05-31T23:50:00+08:00"));
 assert.equal(valid.complete,true);assert.equal(valid.required,3);assert.match(valid.desc,/05-31 23:40/);
 assert.equal(check(w,10,now+30*60000).past,true);
 assert.equal(check(fixture(),375,now+1800000).complete,false);
});
test("in-progress windows exclude already-finished hours without making stale forecasts fresh",()=>{
 const w=fixture();const n=Date.parse(date+"T06:05:00+08:00");w._received=n-60000;w.precipitation_probability[0]=100;
 const r=check(w,375,n);assert.equal(r.complete,true);assert.equal(r.required,2);assert.equal(r.risk,false);
});

test("daily temperature requires 24 distinct valid hourly values",()=>{
 const time=Array.from({length:24},(_,h)=>date+"T"+String(h).padStart(2,"0")+":00");
 const w=fixture(time);w.temperature_2m[0]=0;w.temperature_2m[23]=30;
 assert.equal(ctx.dayBrief(w,date).temperatures.length,24);
 assert.equal(Math.min(...ctx.dayBrief(w,date).temperatures),0);
 assert.equal(Math.max(...ctx.dayBrief(w,date).temperatures),30);
 w.time[23]=w.time[22];assert.equal(ctx.dayBrief(w,date).temperatures.length,0);
 w.time[23]=date+"T23:00";w.temperature_2m[23]=999;
 assert.equal(ctx.dayBrief(w,date).temperatures.length,23);
 w.temperature_2m[23]=null;assert.equal(ctx.dayBrief(w,date).temperatures.length,23);
 assert.equal(ctx.dayBrief(w,date).temperaturePartial,true);
 assert.equal(ctx.dayBrief(null,date).temperaturePartial,false);
});

test("fresh forecast time refresh rechecks reader calendar without fetching",()=>{
 const c=vm.createContext({document:{hidden:false,body:{dataset:{view:"weather"}},addEventListener(){},getElementById(){return null}},setInterval(){}});
 vm.runInContext(fs.readFileSync("js/ui/reader.js","utf8"),c);
 vm.runInContext(`let calls=[]; let planner={date:"2026-06-01",clock:"00:00"},spotWeekCache=new Map(),currentWxData={},remoteWxData=null; function freshForecast(){return true} function renderCwaNearestStations(){} function renderCwaTownCache(){} function renderMoonlessCalendar(){} renderCompactWeather=()=>{}; showReading=(cacheOnly)=>calls.push(cacheOnly); refreshReadingTime();`,c);
 assert.equal(vm.runInContext("calls.length",c),1);assert.equal(vm.runInContext("calls[0]",c),true);
});

test("meteor peak windows cross the year boundary in Taiwan civil dates",()=>{
 const a=vm.createContext({});
 vm.runInContext(fs.readFileSync("js/map/astronomy.js","utf8"),a);
 const active=vm.runInContext("activeMeteorShower",a);
 const showers=[{name:"Quadrantids",m:1,d:4},{name:"Geminids",m:12,d:14}];
 for(const date of ["2026-12-29","2026-12-31","2027-01-04","2027-01-10"])
   assert.equal(active(date,showers)?.name,"Quadrantids");
 assert.equal(active("2026-12-28",showers),null);
 assert.equal(active("2027-01-11",showers),null);
 assert.equal(active("2026-12-14",showers)?.name,"Geminids");
 assert.equal(active("2027-02-30",showers),null);
});
test("duplicate dawn hours cannot qualify, retain warnings regardless of order",()=>{
 const hours=fixture().time;
 const w=fixture([...hours,hours[1]]);
 assert.equal(check(w).count,2);
 assert.equal(check(w).rank,null);
 assert.match(ctx.lightBrief(w,date,{rise:{min:375}},now),/資料不足，暫不推薦/);
 for(const i of [3,1]){
   w.precipitation_probability.fill(0);
   w.precipitation_probability[i]=100;
   const r=check(w);
   assert.equal(r.complete,false);assert.equal(r.risk,true);assert.equal(r.rain,100);
   assert.match(ctx.lightBrief(w,date,{rise:{min:375}},now),/風險偏高，暫不推薦/);
 }
 assert.equal(check(fixture([...hours,date+"T10:00",date+"T10:00"])).complete,true);
 assert.equal(check({...w,time:{}}).complete,false);
});
