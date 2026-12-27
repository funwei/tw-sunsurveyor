const {test}=require("node:test"),assert=require("node:assert/strict");
const {astroNightIntervals,astroNightLocalStamp,astroNightDay,astroNightMonth}=require("../js/photo/astro-night.js");
test("Taiwan night belongs to the preceding evening and preserves next-day dates",()=>{
 const date="2027-01-08",mid=Date.parse("2027-01-09T00:00:00+08:00");
 const r=astroNightDay(date,t=>({sun:t.getTime()>=mid-5*3600000&&t.getTime()<mid+5*3600000?-20:0,
   moon:-10,core:12,winter:25}));
 assert.equal(r.darkWindows.length,1);
 assert.equal(r.darkWindows[0].start,"2027-01-08T19:00");
 assert.equal(r.darkWindows[0].end,"2027-01-09T05:00");
 assert.equal(r.totalDarkMinutes,600);assert.equal(r.coreWindows.length,1);
});
test("no moonless intersection and missing values fail closed",()=>{
 const r=astroNightDay("2027-01-01",()=>({sun:-20,moon:1,core:50,winter:40}));
 assert.deepEqual(r.darkWindows,[]);assert.equal(r.totalDarkMinutes,0);
 assert.deepEqual(astroNightDay("2027-01-01",()=>({sun:-20,moon:null})).coreWindows,[]);
 assert.equal(astroNightDay("2027-02-30",()=>({})),null);
 assert.deepEqual(astroNightMonth("2027-13",()=>({})),[]);
});
test("local timestamps and crossing search",()=>{
 const t=Date.parse("2027-01-08T23:30:00+08:00");
 assert.equal(astroNightLocalStamp(t),"2027-01-08T23:30");
 const w=astroNightIntervals(t,t+3600000,x=>x>=t+1200000);
 assert.equal(w.length,1);assert.ok(Math.abs(w[0].start-(t+1200000))<1000);
});
test("Taipei moonless windows agree with independent PyEphem reference to one minute",()=>{
 const A=require("../js/vendor/astronomy-engine-2.1.19.min.js");
 const {astroNightEnginePositions}=require("../js/photo/astro-night.js");
 const reference=require("./fixtures/astro-night-pyephem.json"),positions=astroNightEnginePositions(A,25.033,121.5654);
 const minutes=(s,date)=>{const [h,m]=s.split(":").map(Number);return h*60+m};
 for(const ref of reference.days){
  const actual=astroNightDay(ref.date,positions);
  assert.ok(Math.abs(actual.totalDarkMinutes-ref.minutes)<=1,ref.date+" duration");
  assert.equal(actual.darkWindows.length,ref.windows.length,ref.date+" count");
  for(let i=0;i<ref.windows.length;i++){
   const a=actual.darkWindows[i],r=ref.windows[i];
   assert.ok(Math.abs(minutes(a.start.slice(11))-minutes(r.start))<=1,ref.date+" start");
   assert.ok(Math.abs(minutes(a.end.slice(11))-minutes(r.end))<=1,ref.date+" end");
  }
 }
});
test("weather uses only fresh same-location complete future hourly samples",()=>{
 const {astroNightWeather}=require("../js/photo/astro-night.js");
 const w={_requestLat:25,_requestLon:121,time:["2027-01-08T20:00","2027-01-08T21:00"],
  cloud_cover_low:[10,null],cloud_cover_mid:[20,30],cloud_cover_high:[40,50],precipitation_probability:[0,10]};
 const windows=[{start:"2027-01-08T19:00",end:"2027-01-08T22:00"}],now=Date.parse("2027-01-08T19:00:00+08:00");
 assert.equal(astroNightWeather(w,windows,25,121,now,()=>true),null);
 assert.equal(astroNightWeather(w,windows,25,121,now,()=>false),null);
 assert.equal(astroNightWeather(w,windows,24,121,now,()=>true),null);
 assert.equal(astroNightWeather(w,windows,25,121,now+7200000,()=>true),null);
});

test("cross-midnight forecast requires every future hour, including the next day",()=>{
 const {astroNightWeather}=require("../js/photo/astro-night.js");
 const w={_requestLat:25,_requestLon:121,time:["2027-01-08T23:00","2027-01-09T00:00","2027-01-09T01:00"],
   cloud_cover_low:[10,20,30],cloud_cover_mid:[20,30,40],cloud_cover_high:[40,50,60],precipitation_probability:[0,10,20]};
 const windows=[{start:"2027-01-08T23:00",end:"2027-01-09T02:00"}],now=Date.parse("2027-01-08T22:30:00+08:00");
 assert.deepEqual(astroNightWeather(w,windows,25,121,now,()=>true),{hours:3,low:30,mid:40,high:60,rain:20});
 assert.equal(astroNightWeather({...w,time:w.time.slice(0,2)},windows,25,121,now,()=>true),null);
 assert.equal(astroNightWeather({...w,cloud_cover_mid:[20,null,40]},windows,25,121,now,()=>true),null);
 assert.deepEqual(astroNightWeather(w,windows,25,121,Date.parse("2027-01-09T00:30:00+08:00"),()=>true),
   {hours:1,low:30,mid:40,high:60,rain:20});
});
