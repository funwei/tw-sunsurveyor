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
