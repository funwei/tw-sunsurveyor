const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync("js/map/light.js", "utf8");
const fn = source.slice(source.indexOf("function placeAstroPin("), source.indexOf("\nfunction ensureDailyAstroCache"));
const place = vm.runInNewContext(fn + "; placeAstroPin");
test("overlapping pins move apart and stay within the map", () => {
  const size = {x: 390, y: 600}, anchor = {x: 195, y: 300}, used = [];
  for (let i = 0; i < 5; i++) {
    const p = place(anchor, used, size);
    for (const q of used) assert.ok(Math.abs(p.x-q.x)>=88 || Math.abs(p.y-q.y)>=54);
    assert.ok(p.x>=44 && p.x<=346 && p.y>=16 && p.y<=562);
    used.push(p);
  }
});
test("edge pins retain room for labels", () => {
  const p=place({x:0,y:0},[],{x:390,y:600});
  assert.equal(p.x,44);
  assert.equal(p.y,16);
});
