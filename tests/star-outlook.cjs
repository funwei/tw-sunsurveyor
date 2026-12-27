const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const ctx=vm.createContext({});
vm.runInContext(fs.readFileSync("js/photo/outlook-data.js","utf8"),ctx);
const samples=[20,21,22].map(h=>({stamp:"2027-01-01T"+h+":00",cloud:10,rain:5}));
const clear=()=>({sun:-20,moon:-5,illum:80});
assert.equal(ctx.assessStarNight(samples,clear).hours,3);
assert.equal(ctx.assessStarNight(samples,()=>({sun:-20,moon:30,illum:80})),null);
assert.equal(ctx.assessStarNight(samples.map(x=>({...x,cloud:null})),clear),null);
assert.equal(ctx.assessStarNight([samples[0],samples[2]],clear),null);
assert.equal(ctx.assessStarNight(samples.map(x=>({...x,rain:80})),clear),null);
console.log("PASS: star outlook requires complete consecutive dark moonless samples");

assert.equal(ctx.starMoonImpact(-1,95),"below");
assert.equal(ctx.starMoonImpact(30,5),"weak");
assert.equal(ctx.starMoonImpact(3,90),"weak");
assert.equal(ctx.starMoonImpact(30,90),"strong");
assert.equal(ctx.starMoonImpact(30,null),null);
assert.equal(ctx.assessStarNight(samples,()=>({sun:-20,moon:30,illum:5})).moon,"weak");

(async()=>{
  let now=Date.now(),calls=0,tick,visible,events=0;
  class TestDate extends Date{static now(){return now}}
  const root={replaceChildren(){},append(){}};
  const document={hidden:false,getElementById:id=>id==="starOutlookSummary"?root:null,createElement:()=>({}),addEventListener:(e,f)=>visible=f};
  const window={dispatchEvent:()=>events++};
  const context={document,window,Date:TestDate,AbortSignal,CustomEvent:class{},planner:{date:"2027-01-01"},TAIWAN_SPOTS:[],freshStarOutlook:data=>!!data?.points,setInterval:f=>tick=f,fetch:async()=>{calls++;return {ok:true,json:async()=>({points:{}})}}};
  vm.runInNewContext(fs.readFileSync("js/ui/star-outlook-summary.js","utf8"),context);
  await new Promise(setImmediate);
  assert.equal(calls,1);assert.equal(events,1);
  tick();await new Promise(setImmediate);assert.equal(calls,1);
  document.hidden=true;now+=16*60000;tick();assert.equal(calls,1);
  document.hidden=false;visible();await new Promise(setImmediate);assert.equal(calls,2);assert.equal(events,2);
  const urls=[];now+=16*60000;
  context.fetch=async url=>{urls.push(url);return url.startsWith("./")?{ok:false}:{ok:true,json:async()=>({points:{}})}};
  visible();await new Promise(setImmediate);
  assert.equal(urls.length,2);assert.match(urls[1],/^https:\/\/raw\.githubusercontent\.com\//);assert.equal(events,3);
})().catch(e=>{console.error(e);process.exitCode=1});

// Built-in destinations must not be excluded solely by their display labels.
{
  const {starCandidates}=require("../scripts/star-outlook.cjs");
  const {loadContext}=require("../scripts/photo-outlook.cjs");
  const spots=vm.runInContext("TAIWAN_SPOTS",loadContext());
  const selected=starCandidates(spots);
  assert.ok(selected.some(s=>s.name.includes("二延平")));
  assert.ok(selected.some(s=>s.name.includes("阿里山祝山")));
  assert.ok(selected.some(s=>s.name.includes("合歡山")));
}
