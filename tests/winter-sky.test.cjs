const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const {winterBandPosition,winterBandWindow,winterMonthWindows,skyQualityKey,parseSkyQuality}=require("../js/photo/winter-sky.js");
const c=vm.createContext({});
vm.runInContext("const RAD=Math.PI/180,DEG=180/Math.PI;"+fs.readFileSync("js/map/astronomy.js","utf8"),c);
const astro=vm.runInContext("({raDecToAltAz,toJulianDate,getSunPosition,getMoonPosition})",c);
const positions=(lat,lon,t)=>{
 const sun=astro.getSunPosition(lat,lon,t).alt,moon=astro.getMoonPosition(lat,lon,t).alt;
 return {sun,moon,band:sun<=-18&&moon<=-1?winterBandPosition(lat,lon,t,astro.raDecToAltAz,astro.toJulianDate):[]};
};
test("galactic band coordinates and finite horizontal positions",()=>{
 let args=[];winterBandPosition(25,121,new Date(),(ra,dec)=>{args.push([ra,dec]);return {alt:0,az:0}},()=>2451545);
 assert.equal(args.length,9);assert.ok(Math.abs(args[4][0]-86.4)<1);assert.ok(Math.abs(args[4][1]-28.94)<1);
});
test("requires darkness, moon below horizon and contiguous band",()=>{
 const band=[1,2,3].map(()=>({alt:25,az:90}));
 const run=(sun,moon,b)=>winterBandWindow(25,121,new Date(),()=>({sun,moon,band:b}));
 assert.ok(run(-18,-1,band));assert.equal(run(-17,-1,band),null);assert.equal(run(-18,0,band),null);
 assert.equal(run(-18,-1,[band[0],{alt:0},...band.slice(1)]),null);
});
test("Taiwan winter windows satisfy constraints and reject invalid month",()=>{
 const rows=winterMonthWindows(25.04,121.56,"2027-01",positions);
 assert.ok(rows.length>0);
 for(const row of rows)for(const w of row.windows){
  assert.ok(w.end>w.start&&w.end<1440);
  const t=new Date(Date.parse(row.date+"T00:00:00+08:00")+w.start*60000);
  assert.ok(winterBandWindow(25.04,121.56,t,positions));
 }
 assert.deepEqual(winterMonthWindows(25,121,"2027-13",positions),[]);
});
test("sky quality is optional and location-specific",()=>{
 assert.equal(parseSkyQuality("0"),null);assert.equal(parseSkyQuality(null),null);assert.equal(parseSkyQuality("3"),3);
 assert.notEqual(skyQualityKey(25,121),skyQualityKey(25.01,121));
});
test("winter card stores per-location quality and selects a candidate time",()=>{
 const nodes=[];
 function el(tag){return {tag,children:[],style:{},append(...xs){this.children.push(...xs)},querySelector(){return null},replaceChildren(){this.children=[]}}}
 const list=el("list"),select=el("select"),head=el("h3"),root={querySelector:s=>({".winter-results":list,select,h3:head})[s]};
 const memory=new Map(),actions=[];
 const ctx=vm.createContext({document:{body:{dataset:{view:"astro"}},getElementById:()=>root,createElement:tag=>{const n=el(tag);nodes.push(n);return n}},
  localStorage:{getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)},
  planner:{spot:{lat:25,lon:121},date:"2027-01-15"},
  futureSkyRows:rows=>rows,
  winterMonthWindows:()=>[{date:"2027-01-15",windows:[{start:1200,end:1260}]}],
  winterBandWindow:()=>({representative:{az:90,alt:40}}),
  skyQualityKey,parseSkyQuality,skyMapUrl:()=>null,chooseDay:x=>actions.push(x),chooseHour:x=>actions.push(x),setAstroThemeMode:x=>actions.push(x)});
 vm.runInContext(fs.readFileSync("js/ui/winter-sky.js","utf8")+";renderWinterSky()",ctx);
 assert.match(head.textContent,/冬季銀河/);
 select.value="3";select.onchange();assert.equal(memory.get(skyQualityKey(25,121)),"3");
 nodes.find(n=>n.tag==="button").onclick();
 assert.deepEqual(actions,["2027-01-15","20:30","night"]);
 select.value="";select.onchange();assert.equal(memory.size,0);
});

test("precession preserves J2000 and produces finite date coordinates",()=>{
 const {winterPrecess}=require("../js/photo/winter-sky.js");
 const a=winterPrecess(86,29,2451545),b=winterPrecess(86,29,2461405);
 assert.ok(Math.abs(a.ra-86)<1e-8&&Math.abs(a.dec-29)<1e-8);
 assert.ok(Number.isFinite(b.ra)&&Number.isFinite(b.dec)&&Math.abs(b.ra-a.ra)>0.01);
});

test("sky map link uses the selected coordinates without credentials",()=>{
 const {skyMapUrl}=require("../js/photo/winter-sky.js");
 const url=new URL(skyMapUrl(25.04,121.56));
 assert.equal(url.hostname,"www.lightpollutionmap.info");assert.match(url.hash,/lat=25.0400&lon=121.5600/);
 assert.equal(skyMapUrl(null,121),null);assert.equal(skyMapUrl(91,121),null);
});
