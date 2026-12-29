const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync("js/map/light.js", "utf8");
const rays = vm.runInNewContext(source + ";buildMoonEventRays");
const events = {rise:{az:80,time:"18:00"},set:{az:280,time:"06:00"}};
test("moonrise and moonset can be enabled independently", () => {
  assert.equal(rays(events,{moonrise:true,moonset:false})[0].label,"月出 18:00");
  assert.equal(rays(events,{moonrise:false,moonset:true})[0].label,"月落 06:00");
  assert.equal(rays(events,{moonrise:false,moonset:false}).length,0);
});
test("missing events and invalid bearings produce no pins", () => {
  assert.equal(rays({rise:{az:NaN}},{moonrise:true,moonset:true}).length,0);
  assert.equal(rays(null,{moonrise:true,moonset:true}).length,0);
});
