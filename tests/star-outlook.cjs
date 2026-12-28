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

const sep=ctx.starMoonTargetSeparation;
assert.ok(Math.abs(sep({alt:0,az:359},{alt:0,az:1})-2)<1e-8);
assert.ok(Math.abs(sep({alt:90,az:0},{alt:90,az:180}))<1e-5);
assert.equal(sep({alt:-1,az:0},{alt:20,az:0}),null);
assert.equal(sep({alt:20,az:null},{alt:20,az:0}),null);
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
  const context={document,window,Date:TestDate,AbortSignal,CustomEvent:class{},planner:{date:"2027-01-01"},TAIWAN_SPOTS:[],freshStarOutlook:data=>!!data?.points,findStarRecommendations:()=>[],setInterval:f=>tick=f,fetch:async url=>{if(url.includes("photo-outlook.json"))return {ok:false};calls++;return {ok:true,json:async()=>({points:{},received:now})}}};
  vm.runInNewContext(fs.readFileSync("js/ui/star-outlook-summary.js","utf8"),context);
  await new Promise(setImmediate);
  assert.equal(calls,1);assert.equal(events,1);
  assert.equal(root.hidden,true);
  tick();await new Promise(setImmediate);assert.equal(calls,1);
  document.hidden=true;now+=16*60000;tick();assert.equal(calls,1);
  document.hidden=false;visible();await new Promise(setImmediate);assert.equal(calls,2);assert.equal(events,2);
  const urls=[];now+=16*60000;
  context.fetch=async url=>{if(url.includes("photo-outlook.json"))return {ok:false};urls.push(url);return url.startsWith("./")?{ok:false}:{ok:true,json:async()=>({points:{},received:now})}};
  visible();await new Promise(setImmediate);
  assert.equal(urls.length,2);assert.match(urls[1],/^https:\/\/raw\.githubusercontent\.com\//);assert.equal(events,3);
})().catch(e=>{console.error(e);process.exitCode=1});

// Useful recommendations are tappable and carry the selected spot and time.
(async()=>{
  const now=Date.parse("2026-12-28T12:00:00+08:00"),spot={lat:25,lon:121,name:"測試機位",elev:400};
  const today="2026-12-28",tomorrow="2026-12-29",actions=[];
  const root={hidden:false,children:[],replaceChildren(...xs){this.children=xs},append(...xs){this.children.push(...xs)},querySelector(){return null}};
  const element=()=>({children:[],dataset:{},append(...xs){this.children.push(...xs)},setAttribute(){},textContent:"",onclick:null});
  const document={hidden:false,getElementById:id=>id==="starOutlookSummary"?root:null,createElement:element,addEventListener(){}};
  const data={received:now-60000,days:[today,tomorrow,"2026-12-30","2026-12-31","2027-01-01","2027-01-02","2027-01-03"],points:{
    "25_121":{periods:[{min:390,fire:20,sea:20},{min:1020,fire:20,sea:20},{min:390,fire:90,sea:85},{min:1020,fire:80,sea:75}],nights:{}}
  }};
  const context={document,window:{dispatchEvent(){}},Date:class extends Date{static now(){return now}},AbortSignal,CustomEvent:class{},
    planner:{date:today,selectTime:(date,min)=>actions.push(["time",date,min])},TAIWAN_SPOTS:[spot],
    freshStarOutlook:(d,t=now)=>ctx.freshStarOutlook(d,t),assessOutlookPeriod:ctx.assessOutlookPeriod,
    findStarRecommendations:()=>[{spot,win:{start:tomorrow+"T20:00",end:tomorrow+"T23:00",cloud:12,rain:3,moon:"below"},date:tomorrow}],
    fmtMinToHHMM:min=>String(min),readTab:v=>actions.push(["tab",v]),aimMap:()=>actions.push(["aim"]),
    setLocation:(...args)=>actions.push(["spot",...args]),setInterval(){},fetch:async()=>({ok:true,json:async()=>data})};
  vm.runInNewContext(fs.readFileSync("js/ui/star-outlook-summary.js","utf8"),context);
  await new Promise(setImmediate);
  assert.equal(root.hidden,false);
  const fire=root.children.find(x=>x.textContent.startsWith("火燒雲"));
  assert.ok(fire);fire.onclick();
  assert.deepEqual(actions[0],["tab","map"]);
  assert.deepEqual(actions[1],["time",tomorrow,390]);
  assert.deepEqual(actions[3],["spot",25,121,400,null,"測試機位",true]);
})().catch(e=>{console.error(e);process.exitCode=1});

// Built-in destinations must not be excluded solely by their display labels.
{
  const {starCandidates}=require("../scripts/star-outlook.cjs");
  const {loadContext}=require("../scripts/photo-outlook.cjs");
  const spots=vm.runInContext("TAIWAN_SPOTS",loadContext());
  const selected=starCandidates(spots);
  assert.equal(selected.length,spots.length);
  assert.deepEqual(Array.from(selected,s=>s.lat+"_"+s.lon),Array.from(spots,s=>s.lat+"_"+s.lon));
  assert.ok(selected.some(s=>s.name.includes("二延平")));
  assert.ok(selected.some(s=>s.name.includes("阿里山祝山")));
  assert.ok(selected.some(s=>s.name.includes("合歡山")));
}

{
  const now=Date.parse("2026-12-28T12:00:00+08:00");
  const spot={lat:25,lon:121,name:"測試"};
  const samples=[20,21,22].map(h=>({stamp:"2026-12-30T"+h+":00",cloud:10,rain:5}));
  const data={received:now-6*3600000,days:["2026-12-28","2026-12-30"],points:{"25_121":{nights:{"2026-12-30":samples}}}};
  assert.equal(ctx.freshStarOutlook(data,now),true);
  assert.equal(ctx.freshStarOutlook({...data,received:now-12*3600000},now),false);
  assert.equal(ctx.findStarRecommendations([spot],data,"2026-12-28",now,clear)[0].date,"2026-12-30");
  assert.equal(ctx.findStarRecommendations([spot],data,"2026-12-28",now,()=>({sun:-20,moon:30,illum:90})).length,0);
}
