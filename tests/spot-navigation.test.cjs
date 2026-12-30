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
