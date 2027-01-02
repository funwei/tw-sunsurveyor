const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync("js/app/main.js","utf8");
const start = source.indexOf("function renderSpotPicker()");
const end = source.indexOf("async function selectSpotFromDropdown()",start);
class Element {
  constructor(tag){this.tag=tag;this.children=[];this.style={};this.attributes={};this.events={}}
  append(...items){this.children.push(...items)}
  replaceChildren(){this.children=[]}
  setAttribute(k,v){this.attributes[k]=v}
  addEventListener(k,v){this.events[k]=v}
}
test("saved spots expose direct navigation to their own coordinates",()=>{
  assert.ok(start>=0&&end>start);
  const list=new Element("div");
  const context={
    rd:id=>id==="spotPickerSearch"?{value:""}:list,
    document:{createElement:tag=>new Element(tag)},
    customSpots:[{name:"阿里山",lat:23.51,lon:120.81},{name:"八里",lat:25.15,lon:121.40}],
    TAIWAN_SPOTS:[]
  };
  vm.runInNewContext(source.slice(start,end)+";renderSpotPicker()",context);
  const rows=list.children.slice(1);
  assert.equal(rows.length,2);
  for(let i=0;i<rows.length;i++){
    const nav=rows[i].children[1],spot=context.customSpots[i];
    assert.equal(nav.tag,"a");
    const url=new URL(nav.href);
    assert.equal(url.hostname,"www.google.com");
    assert.equal(url.searchParams.get("api"),"1");
    assert.equal(url.searchParams.get("destination"),spot.lat+","+spot.lon);
  }
});

test("camera search accepts current elevation only, even after a same-point reselection", async () => {
  const pending = [], fields = {}, horizons = [];
  const rd = id => fields[id] ??= { value: "90" };
  const noop = () => {};
  const context = {
    TAIWAN_SPOTS: [{lat: 24, lon: 121, name: "初始"}],
    document: {getElementById: rd}, rd, map: null, mapPickRevision: 0,
    compareTask: null, activeWeatherRequest: null, weatherRevision: 0, dailyAstroCache: {},
    cancelJmaComparison: noop, closeMapPanels: noop, showToast: noop,
    updateDataModeBanner: noop, updateAll: noop, refreshCwaObservations: noop,
    fetchWeatherForecast: noop, computeTerrainHorizon: (lat, lon, h) => horizons.push(h),
    fetchPointElevation: () => new Promise(resolve => pending.push(resolve))
  };
  const state = fs.readFileSync("js/state.js", "utf8");
  const search = source.slice(source.indexOf("async function placeMapSearchResult("),
    source.indexOf("async function selectMapSearchCandidate("));
  const format = source.slice(source.indexOf("function formatSpotElevation("), source.indexOf("function updateAll("));
  const {planner, pick} = vm.runInNewContext(
    [state, format, search, "({planner, pick: placeMapSearchResult})"].join("\n"), context);
  const item = {lat: 25.1518, lon: 121.4684, title: "淡水"};
  await pick(item, "camera");
  assert.equal(planner.spot.elev, null);
  await pick(item, "camera");
  pending[1](199);
  await Promise.resolve();
  assert.equal(planner.spot.elev, 199);
  assert.match(rd("coordDisplay").textContent, /199m/);
  pending[0](888);
  await Promise.resolve();
  assert.equal(planner.spot.elev, 199);
  await pick(item, "camera");
  pending[2](null);
  await Promise.resolve();
  assert.equal(planner.spot.elev, null);
  await pick(item, "camera");
  pending[3](0);
  await Promise.resolve();
  assert.equal(planner.spot.elev, 0);
  assert.deepEqual(horizons, [null, null, 199, null, null, 0]);
});

function mapFixture(){
  const noop=()=>{}, nodes={}, heights=[], forecasts=[], cards=[], notices=[];
  const rd=id=>nodes[id]??={value:"90",dataset:{},classList:{add:noop,remove:noop,toggle:noop},getContext:noop};
  const stamp="2026-12-31T20:00";
  const mapStub={on(event,fn){this[event]=fn},setView:noop,getZoom:()=>13,getSize:()=>({x:375,y:520}),
    closePopup(){this.card?.remove();this.card=null},hasLayer(p){return p===this.card}};
  const ctx=vm.createContext({
    document:{getElementById:rd,addEventListener:noop,createElement:()=>({style:{},addEventListener:noop,appendChild:noop})},
    L:{popup:()=>({setLatLng(pt){this.pt=pt;return this},setContent(el){this.html=el.innerHTML;return this},
      openOn(m){m.closePopup();m.card=this;cards.push(this);return this},once(event,fn){this.remove=fn}})},
    rd,mapStub,AbortController,TAIWAN_SPOTS:[{lat:24,lon:120,name:"原機位"}],compareTask:null,weatherRevision:0,
    currentWxData:null,remoteWxData:null,lastWxErrorMsg:"",dailyAstroCache:{},fmtMinToHHMM:()=>"20:24",
    windFieldHour:()=>stamp,showToast:s=>notices.push(s),updateAll:noop,updateDataModeBanner:noop,
    renderHourlyWeather:noop,renderCompactWeather:noop,refreshCwaObservations:noop,cancelJmaComparison:noop,
    computeTerrainHorizon:noop,weatherPointKey:(a,b)=>a+","+b,getRemoteProbePoint:()=>null,
    fetchPointElevation:()=>new Promise(resolve=>heights.push(resolve)),
    fetchHourlyWithFallback:(lat,lon)=>new Promise((resolve,reject)=>forecasts.push({
      finish:cloud=>resolve({_requestLat:lat,_requestLon:lon,_source:"Open-Meteo",_model:"ECMWF IFS",
        _received:Date.now(),time:[stamp],cloud_cover:[cloud],wind_speed_10m:[4.8],wind_direction_10m:[285]}),reject})),
    wxCache:new Map(),freshForecast:w=>!!w?._received
  });
  for(const p of ["js/ui/common.js","js/state.js","js/map/core.js","js/map/clouds.js","js/ui/weather.js"])
    vm.runInContext(fs.readFileSync(p,"utf8"),ctx);
  const format=source.slice(source.indexOf("function formatSpotElevation("),source.indexOf("function updateAll("));
  const search=source.slice(source.indexOf("async function placeMapSearchResult("),source.indexOf("async function selectMapSearchCandidate("));
  vm.runInContext(format+"\n"+search+'\nmap=mapStub;mapContentMode="spot";',ctx);
  const core=fs.readFileSync("js/map/core.js","utf8");
  vm.runInContext(core.slice(core.indexOf('map.on("click", async (e)'),core.indexOf("\n}",core.indexOf('map.on("click", async (e)'))),ctx);
  ctx.showToast=s=>notices.push(s);
  const tap=(lat,lng)=>mapStub.click({latlng:{lat,lng}});
  return {ctx,tap,heights,forecasts,cards,notices,api:vm.runInContext("({planner,selectMapCameraPoint,setMapClickMode,placeMapSearchResult})",ctx)};
}

const flush=()=>new Promise(resolve=>setImmediate(resolve));

test("one camera tap opens a card immediately and shares the local forecast before elevation",async()=>{
  const {tap,heights,forecasts,cards,api}=mapFixture();
  const clicked=tap(25.1685,121.4413);
  assert.equal(cards.length,1);
  assert.match(cards[0].html,/25\.1685°, 121\.4413°/);
  assert.match(cards[0].html,/正在查詢天氣/);
  await clicked;
  assert.equal(forecasts.length,1);
  forecasts[0].finish(61);
  await flush();
  assert.match(cards[0].html,/61%/);
  assert.match(cards[0].html,/西北西風 285°/);
  assert.equal(api.planner.spot.elev,null);
  api.setMapClickMode("inspect");
  heights[0](199);
  await flush();
  assert.equal(api.planner.spot.elev,199);
});

test("a late forecast and height cannot replace the newest camera card",async()=>{
  const {tap,heights,forecasts,cards,api}=mapFixture();
  await tap(25.16,121.44);
  await tap(25.17,121.45);
  forecasts[1].finish(75);
  heights[1](0);
  await flush();
  forecasts[0].finish(33);
  heights[0](800);
  await flush();
  assert.equal(cards.length,2);
  assert.match(cards[1].html,/25\.1700°, 121\.4500°/);
  assert.match(cards[1].html,/75%/);
  assert.doesNotMatch(cards[0].html,/33%/);
  assert.equal(api.planner.spot.elev,0);
});

test("failure leaves the selected coordinates with an explicit unavailable message",async()=>{
  const {tap,heights,forecasts,cards}=mapFixture();
  await tap(25.16,121.44);
  heights[0](null);
  forecasts[0].reject(Error("offline"));
  await flush();
  assert.match(cards[0].html,/25\.1600°, 121\.4400°/);
  assert.match(cards[0].html,/暫時無法取得/);
  assert.doesNotMatch(cards[0].html,/正在查詢天氣/);
});

test("map weather and fire path require one exact forecast hour across midnight", async () => {
  const before = "2026-12-31T23:00", midnight = "2027-01-01T00:00", after = "2027-01-01T01:00";
  const hourly = {
    time: [before, midnight, midnight, after],
    cloud_cover_low: [0, 0, 100, 85],
    cloud_cover_mid: [5, 0, 100, 5],
    cloud_cover_high: [55, 55, 0, 55],
  };
  const ctx = vm.createContext({
    document: {getElementById: () => ({getContext: () => ({})})},
    URLSearchParams, WIND_FIELD_TTL: 60000, safeOpenMeteoFetch: async () => ({hourly}),
  });
  vm.runInContext(fs.readFileSync("js/map/clouds.js", "utf8"), ctx);
  const point = stamp => ctx.loadWeatherPointData(25, 121, stamp);
  await assert.rejects(point(midnight), /所選時段暫無資料/);
  await assert.rejects(point("2027-01-01T02:00"), /所選時段暫無資料/);
  assert.equal((await point(before)).values.cloud_cover_low, 0);
  assert.equal((await point(after)).values.cloud_cover_low, 85);

  const sample = stamp => Array.from(ctx.fireCloudSample(hourly, stamp));
  const missing = sample(midnight), clear = sample(before), blocked = sample(after);
  assert.deepEqual(missing, [null, null, null]);
  assert.match(ctx.fireCloudVerdict([clear, clear, clear, clear]), /條件較有利/);
  assert.match(ctx.fireCloudVerdict([clear, missing, clear, clear]), /樣本不足/);
  assert.match(ctx.fireCloudVerdict([blocked, missing, clear, clear]), /低雲偏多/);
});

test("late 429 after rapid taps starts backup only for the visible weather card",async()=>{
  const {ctx,tap,api,forecasts,cards}=mapFixture();
  const pending=[];
  ctx.URLSearchParams=URLSearchParams;
  ctx.safeOpenMeteoFetch=()=>new Promise((_,reject)=>pending.push(reject));
  api.setMapClickMode("inspect");
  await tap(25,121);
  await tap(25.1,121);
  assert.match(cards[1].html,/正在查詢天氣/);
  const limit=reject=>reject(Object.assign(Error("HTTP 429"),{status:429}));
  limit(pending[1]);
  await flush();
  assert.equal(forecasts.length,1);
  forecasts[0].finish(61);
  await flush();
  limit(pending[0]);
  await flush();
  assert.equal(forecasts.length,1);
  assert.match(cards[1].html,/25[.]1000°.*61%/);

  // Reopening the same point shares the pending request, not the old card's lifetime.
  await tap(25.2,121);
  await tap(25.2,121);
  assert.equal(pending.length,3);
  limit(pending[2]);
  await flush();
  assert.equal(forecasts.length,2);
  forecasts[1].finish(42);
  await flush();
  assert.match(cards[3].html,/42%/);

  await tap(25.3,121);
  ctx.mapStub.closePopup();
  limit(pending[3]);
  await flush();
  assert.equal(forecasts.length,2);
});

function fireMidnightFixture(){
  let now=Date.parse("2026-12-31T23:59:50+08:00");
  const pending=[],nodes={};
  const rd=id=>nodes[id]??={dataset:{},replaceChildren(...rows){this.rows=rows},getContext(){}};
  rd("mapFirePanel").open=true;
  rd("mapFirePhase").value="rise";
  rd("fireTravel").value="";
  const planner={spot:{label:"機位",lat:25,lon:121},date:"2027-01-06"};
  const ctx=vm.createContext({
    document:{body:{dataset:{view:"photo"}},getElementById:rd,
      createElement:()=>({cells:[],insertCell(){const cell={};this.cells.push(cell);return cell}})},
    Option:class {constructor(text,value){this.value=value}},
    Date:class extends Date{static now(){return now}},URLSearchParams,rd,planner,
    lastSunRS:{rise:{min:380,time:"06:20",az:115}},
    projectDestination:(lat,lon,az,km)=>[lat,lon+km/100],fmtMinToHHMM:String,
    safeOpenMeteoFetch:()=>new Promise(resolve=>pending.push(resolve))
  });
  vm.runInContext(fs.readFileSync("js/map/clouds.js","utf8"),ctx);
  const render=()=>ctx.renderFireCloudPanel();
  const finish=(i,date)=>pending[i](Array.from({length:4},()=>({hourly:{
    time:[date+"T06:00"],cloud_cover_low:[0],cloud_cover_mid:[10],cloud_cover_high:[50]
  }})));
  const rollover=()=>{now+=15000;planner.date="2027-01-07"};
  return {pending,rd,render,finish,rollover};
}

test("fire path rejects misaligned cloud layers across midnight without discarding valid zeros", () => {
  const ctx = vm.createContext({document: {getElementById: () => ({getContext() {}})}});
  vm.runInContext(fs.readFileSync("js/map/clouds.js", "utf8"), ctx);
  const time = ["2027-01-01T23:00", "2027-01-02T00:00", "2027-01-02T01:00"];
  const hourly = {time, cloud_cover_low: [80, 0, 5], cloud_cover_mid: [5, 10, 15], cloud_cover_high: [0, 50, 60]};
  const sample = overrides => Array.from(ctx.fireCloudSample({...hourly, ...overrides}, time[1]));
  const clear = sample({});
  assert.deepEqual(clear, [0, 10, 50]);
  assert.match(ctx.fireCloudVerdict([clear, clear, clear, clear]), /條件較有利/);
  for (const [key, series, index] of [
    ["cloud_cover_low", [80, 0], 0],
    ["cloud_cover_mid", [5, 10, 15, 20], 1],
    ["cloud_cover_high", {1: 50, length: 3}, 2],
  ]) {
    const point = sample({[key]: series});
    assert.deepEqual(point, clear.map((v, i) => i === index ? null : v));
    assert.match(ctx.fireCloudVerdict([clear, point, clear, clear]), /樣本不足/);
    assert.match(ctx.fireCloudVerdict([[90, 10, 50], point, clear, clear]), /低雲偏多/);
  }
});

test("fire path refreshes the new seventh day once at Taiwan midnight",async()=>{
  const {render,rd,pending,finish,rollover}=fireMidnightFixture();
  render();
  finish(0,"2027-01-06");
  await flush();
  assert.equal(rd("fireDay").rows.at(-1).value,"2027-01-06");
  assert.match(rd("mapFireStatus").textContent,/條件較有利/);
  rollover();
  render();
  render();
  assert.equal(rd("fireDay").rows.at(-1).value,"2027-01-07");
  assert.equal(pending.length,2);
  assert.match(rd("mapFireStatus").textContent,/載入/);
  assert.equal(rd("mapFireRows").rows[0].cells[1].textContent,"—");
  finish(1,"2027-01-07");
  await flush();
  render();
  assert.equal(pending.length,2);
  assert.equal(rd("mapFireRows").rows[0].cells[1].textContent,"0%");
  assert.match(rd("mapFireStatus").textContent,/條件較有利/);
});

test("late previous-day fire response cannot replace missing data for the new day",async()=>{
  const {render,rd,pending,finish,rollover}=fireMidnightFixture();
  render();
  rollover();
  render();
  assert.equal(pending.length,2);
  finish(1,"2027-01-06");
  await flush();
  finish(0,"2027-01-07");
  await flush();
  render();
  assert.match(rd("mapFireStatus").textContent,/超出可用預報範圍/);
  assert.equal(rd("mapFireRows").rows[0].cells[1].textContent,"—");
  assert.equal(pending.length,2);
});

test("map point at Taiwan midnight isolates old cache and pending requests, coalesces new taps", async () => {
  let now = Date.parse("2026-12-31T23:59:59+08:00");
  const pending = [];
  const ctx = vm.createContext({
    Date: class extends Date { static now() { return now; } },
    document: {getElementById: () => ({getContext() {}})},
    URLSearchParams, AbortController, setTimeout, clearTimeout,
    WIND_FIELD_TTL: 300000, isBrowserOnline: true, openMeteoCooldownUntil: 0,
    fetch: () => new Promise(resolve => pending.push(resolve)),
  });
  for (const path of ["js/api/openmeteo.js", "js/map/clouds.js"])
    vm.runInContext(fs.readFileSync(path, "utf8"), ctx);
  const old = "2027-01-06T07:00", next = "2027-01-07T07:00";
  const tap = (lat, stamp) => ctx.loadWeatherPointData(lat, 121, stamp);
  const finish = (i, stamp, cloud) => pending[i](Response.json({
    hourly: {time: [stamp], cloud_cover: [cloud]},
  }));
  const cached = tap(25, old);
  finish(0, old, 73);
  await cached;
  const late = tap(24, old);
  now += 2000;
  const fresh = [tap(25, next), tap(25, next), tap(24, next), tap(24, next)];
  assert.equal(pending.length, 4);
  finish(2, next, 0);
  finish(3, next, 42);
  assert.deepEqual((await Promise.all(fresh)).map(p => p.values.cloud_cover), [0, 0, 42, 42]);
  finish(1, old, 99);
  await late;
  assert.equal((await tap(24, next)).values.cloud_cover, 42);
  await assert.rejects(tap(24, "2027-01-07T08:00"), /所選時段暫無資料/);
  assert.equal(pending.length, 4);
});

test("map taps respect independent primary and MET Norway Retry-After across tabs", async () => {
  const saved = new Map(), hits = {primary: 0, backup: 0};
  let now = Date.parse("2027-01-01T04:00:00+08:00");
  const stamp = "2027-01-01T04:00";
  function tab(storage = {getItem: k => saved.get(k), setItem: (k,v) => saved.set(k,v)}) {
    const ctx = vm.createContext({
      Date: class extends Date { static now() { return now; } },
      document: {getElementById: () => ({getContext() {}})},
      URLSearchParams, AbortController, setTimeout, clearTimeout, localStorage: storage,
      WIND_FIELD_TTL: 300000, isBrowserOnline: true,
      fetch: async url => {
        const backup = new URL(url).hostname === "api.met.no";
        if (++hits[backup ? "backup" : "primary"] === 1)
          return new Response(null, {status: 429, headers: {"Retry-After": backup ? "120" : "60"}});
        if (!backup) return Response.json({hourly: {time: [stamp], cloud_cover: [0]}});
        return Response.json({properties: {timeseries: [
          {time: "2026-12-31T20:00:00Z", data: {instant: {details: {air_temperature: 12}}}},
        ]}});
      },
    });
    for (const file of ["api/forecast-schema", "api/cache", "api/openmeteo", "map/clouds"])
      vm.runInContext(fs.readFileSync("js/" + file + ".js", "utf8"), ctx);
    return ctx;
  }
  const first = tab();
  await assert.rejects(first.loadWeatherPointData(25, 121, stamp), {status: 429});
  const other = tab();
  for (const lat of [25.01, 25.02, 25.03, 25.04])
    await assert.rejects(other.loadWeatherPointData(lat, 121, stamp), {status: 429});
  assert.deepEqual(hits, {primary: 1, backup: 1});
  now += 60000;
  assert.equal((await other.loadWeatherPointData(25, 121, stamp)).values.cloud_cover, 0);
  await assert.rejects(first.fetchMetNorwayHourly(25, 121), {status: 429});
  assert.deepEqual(hits, {primary: 2, backup: 1});
  now += 60000;
  assert.equal((await other.fetchMetNorwayHourly(25, 121)).temperature_2m[0], 12);
  assert.deepEqual(hits, {primary: 2, backup: 2});
});

function townMapFixture() {
  const app = mapFixture(), {ctx,api} = app;
  api.setMapClickMode("inspect");
  const buttons = [], requests = [];
  Object.assign(ctx, {setTimeout, clearTimeout, URLSearchParams, cwaAvailable:()=>true,
    escapeHtmlStr: value=>String(value).replaceAll("<","&lt;"),
    safeOpenMeteoFetch: url=>new Promise((resolve,reject)=>requests.push({url,resolve,reject}))});
  ctx.document.createElement=tag=>{
    const el=new Element(tag);
    el.appendChild=child=>buttons.push(child);
    return el;
  };
  vm.runInContext(fs.readFileSync("js/api/cwa.js","utf8"),ctx);
  const element=(ElementName,ElementValue,start="2026-12-31T18:00:00")=>({
    ElementName,Time:[{StartTime:start,EndTime:"2027-01-01T06:00:00",ElementValue:[ElementValue]}]
  });
  const list=[{county:"南投縣",locationName:"魚池鄉",WeatherElement:[
    element("天氣現象",{Weather:"多雲"}),
    element("平均溫度",{Temperature:"11"}),
    element("平均相對濕度",{RelativeHumidity:"-99"}),
    element("12小時降雨機率",{ProbabilityOfPrecipitation:"0"},"2027-01-01T00:00:00")
  ]}];
  ctx.resolveTown=spot=> {
    const d={county:"南投縣",town:"魚池鄉",id:"F-D0047-023"};
    vm.runInContext("districts",ctx).set(ctx.compareSpotKey(spot),d);
    return d;
  };
  ctx.fetchCwaDataset=async()=>list;
  return {...app,buttons,requests,list,element};
}

test("CWA map wind uses the selected period and distinguishes speed from maximum",async()=>{
  for (const [speed, maximum, expected] of [
    ["5", undefined, "風速 5 m/s"],
    ["0", "9", "風速 0 m/s"],
    [undefined, "8", "最大風速 8 m/s"],
    ["-99", "7", "最大風速 7 m/s"],
    ["-99", "999", null],
  ]) {
    const {tap,cards,requests,list,element}=townMapFixture();
    const fields=list[0].WeatherElement;
    fields.push(element("風向",{WindDirection:"偏北風"}));
    if (maximum !== undefined) fields.push(element("最大風速",{WindSpeed:maximum}));
    if (speed !== undefined) fields.push(element("風速",{WindSpeed:speed}));
    fields.push(element("風速",{WindSpeed:"12"},"2027-01-01T00:00:00"));
    await tap(23.8642,120.9155);
    await flush();
    assert.match(cards[0].html,/風向 偏北風/);
    assert.deepEqual(cards[0].html.match(/(?:最大)?風速 [^ ]+ m\/s/g), expected ? [expected] : null);
    assert.equal(requests.length,0);
  }
});

test("CWA summary distinguishes maximum wind and never borrows another interval",async()=>{
  const {ctx,list,element}=townMapFixture();
  vm.runInContext(fs.readFileSync("js/ui/cwa.js","utf8"),ctx);
  const spot={lat:23.8642,lon:120.9155};
  await ctx.loadCwaWeekForecast(spot,new AbortController().signal);
  const summary=()=>ctx.renderCwaPeriodSummary(spot,"2027-01-01",0);
  const fields=list[0].WeatherElement;
  const maximum=element("最大風速",{WindSpeed:"8"});
  fields.push(maximum);
  assert.match(summary(),/ · 最大風速 8 m\/s/);
  const speed={WindSpeed:"-99"};
  fields.push(element("風速",speed));
  assert.match(summary(),/ · 最大風速 8 m\/s/);
  speed.WindSpeed="0";
  assert.match(summary(),/ · 風速 0 m\/s/);
  assert.doesNotMatch(summary(),/最大風速/);
  speed.WindSpeed="-99";
  maximum.Time[0].StartTime="2027-01-01T00:00:00";
  assert.match(summary(),/ · 風速 暫無資料/);
  assert.doesNotMatch(summary(),/8 m\/s/);
});

test("CWA summary labels only full PoP periods as 12 hours across midnight",async()=>{
  const {ctx,list}=townMapFixture();
  vm.runInContext(fs.readFileSync("js/ui/cwa.js","utf8"),ctx);
  const spot={lat:23.8642,lon:120.9155};
  await ctx.loadCwaWeekForecast(spot,new AbortController().signal);
  const summary=(date,minute)=>ctx.renderCwaPeriodSummary(spot,date,minute);
  const missing=summary("2026-12-31",1439);
  assert.match(missing,/時段降雨機率 暫無資料/);
  assert.doesNotMatch(missing,/12 小時降雨機率|降雨機率 0%/);
  const first=summary("2027-01-01",0);
  assert.match(first,/時段降雨機率 0%（CWA 資料有效時段 6 小時/);
  assert.doesNotMatch(first,/12 小時降雨機率/);
  const pop=list[0].WeatherElement.find(e=>e.ElementName==="12小時降雨機率");
  pop.Time[0].StartTime="2026-12-31T18:00:00";
  assert.match(summary("2027-01-01",0),/12 小時降雨機率 0%/);
});

test("CWA town first: cross-year PoP keeps its own period and point forecast is on demand",async()=>{
  const {ctx,tap,cards,buttons,requests}=townMapFixture();
  ctx.windFieldHour=()=>"2027-01-01T05:00";
  await tap(23.8642,120.9155);
  await flush();
  const card=cards[0];
  assert.match(card.html,/中央氣象署｜南投縣魚池鄉/);
  assert.match(card.html,/12-31 18:00 至 01-01 06:00/);
  assert.match(card.html,/01-01 00:00 至 01-01 06:00 雨率 0%/);
  assert.doesNotMatch(card.html,/濕度|逐時雨率|Open.Meteo/);
  assert.equal(requests.length,0);
  const click = new Event("click", {bubbles:true, cancelable:true});
  buttons.find(b=>b.textContent==="查逐時雲層與能見度").events.click(click);
  assert.ok(click.cancelBubble, "hourly action must not select a new map point");
  assert.ok(click.defaultPrevented);
  assert.equal(requests.length,1);
  requests[0].reject(Error("離線"));
  await flush();
  assert.match(card.html,/中央氣象署｜南投縣魚池鄉/);
  assert.match(card.html,/離線/);
});

test("CWA gap shows the next valid start without borrowing its weather or blocking hourly fallback",async()=>{
  for (const [stamp,start,end,label] of [
    ["2027-01-01T11:00","2027-01-01T12:00","2027-01-01T18:00","01-01 12:00"],
    ["2026-12-31T23:00","2027-01-01T00:00","2027-01-01T06:00","01-01 00:00"],
  ]) {
    const {ctx,tap,cards,requests,list}=townMapFixture();
    ctx.WIND_FIELD_TTL=60000;
    ctx.windFieldHour=()=>stamp;
    list[0].WeatherElement=[{ElementName:"天氣現象",Time:[
      {StartTime:stamp.slice(0,14)+"30",EndTime:start,ElementValue:[{Weather:"-99"}]},
      {StartTime:start,EndTime:end,ElementValue:[{Weather:"短暫雨"}]},
    ]}];
    await tap(23.8642,120.9155);
    await flush();
    assert.equal(requests.length,1);
    requests[0].resolve({hourly:{time:[stamp],cloud_cover:[42]}});
    await flush();
    assert.ok(cards[0].html.includes("氣象署鄉鎮預報此時段無資料 · 下段 "+label+" 起"));
    assert.match(cards[0].html,/總雲量.*42%/);
    assert.doesNotMatch(cards[0].html,/短暫雨/);
    vm.runInContext(fs.readFileSync("js/ui/cwa.js","utf8"),ctx);
    const summary=iso=>ctx.renderCwaPeriodSummary({lat:23.8642,lon:120.9155},iso.slice(0,10),Number(iso.slice(11,13))*60);
    const gap=summary(stamp);
    assert.ok(gap.includes("所選時間暫無資料 · 下段 "+label+" 起"));
    assert.doesNotMatch(gap,/短暫雨/);
    assert.doesNotMatch(summary(end),/下段|短暫雨/);
    ctx.windFieldHour=()=>start;
    await tap(23.8642,120.9155);
    await flush();
    assert.match(cards[1].html,/短暫雨/);
    assert.doesNotMatch(cards[1].html,/此時段無資料/);
    assert.equal(requests.length,1);
  }
});

test("CWA out of period falls back and late replies cannot overwrite another map point",async()=>{
  const {ctx,tap,cards,requests,list}=townMapFixture();
  let finish;
  ctx.fetchCwaDataset=()=>new Promise(resolve=>{finish=resolve});
  await tap(23.8642,120.9155);
  await flush();
  ctx.fetchCwaDataset=async()=>list;
  await tap(23.87,120.91);
  await flush();
  finish(list);
  await flush();
  assert.doesNotMatch(cards[0].html,/魚池鄉/);
  assert.match(cards[1].html,/魚池鄉/);
  assert.equal(requests.length,0);
  ctx.windFieldHour=()=>"2027-01-01T06:00";
  await tap(23.87,120.91);
  await flush();
  assert.equal(requests.length,1);
  assert.match(cards[2].html,/氣象署鄉鎮預報此時段無資料/);
  assert.doesNotMatch(cards[2].html,/魚池鄉|下段/);
});

test("cloud-layer taps immediately query the hourly point even when CWA is available", async () => {
  for (const mode of ["spot", "weather"]) {
    const {ctx, tap, cards, requests, api} = townMapFixture();
    ctx.WIND_FIELD_TTL = 60000;
    let townCalls = 0;
    ctx.resolveTown = () => { townCalls++; throw Error("unexpected town request"); };
    vm.runInContext(`mapContentMode="${mode}"; forecastCloudOverlayActive=mapContentMode==="spot"; selectedWeatherLayer="clouds";`, ctx);
    const original = api.planner.spot;
    const clicked = tap(23.8642, 120.9155);
    assert.equal(requests.length, 1);
    requests[0].resolve({hourly: {
      time: [ctx.windFieldHour()], cloud_cover: [82], cloud_cover_low: [0], visibility: [15000]
    }});
    await clicked;
    await flush();
    assert.equal(townCalls, 0);
    assert.equal(api.planner.spot, original);
    assert.match(cards[0].html, /總雲量.*82%.*0% \/ 無資料 \/ 無資料.*15 km/);
  }
});
