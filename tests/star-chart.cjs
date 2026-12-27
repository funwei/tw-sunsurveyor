const assert=require("node:assert/strict");
const A=require("../js/vendor/astronomy-engine-2.1.19.min.js");
const {starChartCatalog,starChartHorizontal}=require("../js/photo/star-chart.js");
const date=new Date("2026-12-27T21:00:00+08:00");
const rows=starChartHorizontal(A,starChartCatalog,date,25.033,121.5654);
assert.equal(rows.length,24);
assert.equal(new Set(rows.map(x=>x.name)).size,rows.length);
for(const p of rows){assert.ok(Number.isFinite(p.alt)&&p.alt>=-90&&p.alt<=90);assert.ok(p.az>=0&&p.az<360)}
assert.ok(rows.find(p=>p.name==="北極星").alt>24&&rows.find(p=>p.name==="北極星").alt<27);
assert.deepEqual(starChartHorizontal(A,starChartCatalog,date,100,0),[]);
assert.deepEqual(starChartHorizontal(A,starChartCatalog,new Date(NaN),25,121),[]);
console.log("star chart geometry OK");
