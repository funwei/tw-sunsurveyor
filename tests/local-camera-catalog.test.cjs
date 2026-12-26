const assert = require("node:assert/strict");
const fs = require("node:fs");
const read = name => JSON.parse(fs.readFileSync("data/"+name+"-cameras.json","utf8"));
for (const [name, host, path] of [
  ["local","motoretag.taichung.gov.tw","/ATIS_TCC/Device/Showcctv"],
  ["freeway","cctvs.freeway.gov.tw","/live-view/mjpg/video.cgi"]
]) {
  const rows=read(name);
  assert.ok(rows.length>0, name+" empty");
  const seen=new Set();
  for (const [lat,lon,url,label] of rows) {
    assert.ok(Number.isFinite(lat)&&lat>=20&&lat<=28&&Number.isFinite(lon)&&lon>=115&&lon<=125);
    const u=new URL(url);
    assert.equal(u.protocol,"https:");
    if (name === "freeway" && ["cctvn.freeway.gov.tw","cctvc.freeway.gov.tw","cctvn5.freeway.gov.tw"].includes(u.hostname)) {
      assert.equal(u.pathname,"/abs2mjpg/bmjpg");
    } else { assert.equal(u.hostname,host); assert.equal(u.pathname,path); }
    assert.ok(label && !seen.has(url), name+" duplicate or missing label");
    seen.add(url);
  }
}
console.log("local camera catalogs ok");

const district=JSON.parse(fs.readFileSync("data/district-cameras.json","utf8"));
assert.equal(district.version,1);
assert.equal(district.items.length,368);
assert.equal(new Set(district.items.map(d=>d.county+d.district)).size,368);
assert.equal(new Set(district.items.map(d=>d.county)).size,22);
for(const d of district.items) if(d.camera) {
  assert.ok(["local","tainan","keelung","thb","freeway"].includes(d.camera.source));
  assert.ok(Number.isFinite(d.camera.lat)&&Number.isFinite(d.camera.lon));
  assert.equal(new URL(d.camera.url).protocol,"https:");
}

for(const [lat,lon,url,name] of read("tainan")) {
  const u=new URL(url);
  assert.ok(Number.isFinite(lat)&&Number.isFinite(lon)&&name);
  assert.equal(u.protocol,"https:");
  assert.match(u.hostname,/^trafficvideo\d*\.tainan\.gov\.tw$/);
  assert.match(u.pathname,/^\/[a-fA-F0-9]+$/);
}

for (const [lat,lon,url,name] of read("keelung")) {
  assert.ok(Number.isFinite(lat)&&Number.isFinite(lon)&&name);
  const u=new URL(url); assert.equal(u.protocol,"https:"); assert.equal(u.hostname,"cctv.klcg.gov.tw");
}
