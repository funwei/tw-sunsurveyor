const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const get=(f,n)=>vm.runInNewContext(fs.readFileSync(f,"utf8")+";"+n);
const cams=get("js/data/scenic-cameras.js","SCENIC_CAMERAS"),spots=get("js/data/spots.js","TAIWAN_SPOTS");
const thb=JSON.parse(fs.readFileSync("data/thb-cameras.json","utf8")).map(r=>new URL(r[2]).href);
assert.ok(cams.length>=100);
assert.equal(new Set(cams.map(c=>c.county+c.name)).size,cams.length,"duplicate camera");
for(const c of cams){
  assert.ok(c.name&&c.county&&c.agency,"camera needs attribution");
  assert.ok(["north","central","south","east","island"].includes(c.region));
  const u=new URL(c.page);
  assert.ok(u.protocol==="https:"&&(u.hostname==="www.taiwan.net.tw"||u.hostname.endsWith(".gov.tw")||(["private","youtube"].includes(c.sourceType)&&u.hostname==="www.youtube.com"&&u.pathname==="/watch"&&u.searchParams.get("v")===c.video)),"invalid source: "+c.page);
  if(c.video)assert.match(c.video,/^[\w-]{11}$/);
  if(c.image)assert.ok(thb.includes(new URL(c.image).href),"snapshot must be in the highway catalog");
  if(c.spot)assert.ok(spots.some(s=>s.lat===c.spot[0]&&s.lon===c.spot[1]),"unknown spot: "+c.name);
}
const status=JSON.parse(fs.readFileSync("data/scenic-camera-status.json","utf8"));
assert.equal(status.version,1);assert.ok(Date.parse(status.updated));
for(const [k,v] of Object.entries(status.items)){
  assert.ok(cams.some(c=>c.county+"/"+c.name===k),"unknown camera in status: "+k);
  assert.ok(["ok","novideo","gone","blocked"].includes(v.state));if(v.state==="ok")assert.match(v.video,/^[\w-]{11}$/);
}
// Research code must never be loaded by the site.
const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(d+"/"+e.name):[d+"/"+e.name]);
for(const f of ["index.html",...walk("js"),...walk("css"),...walk("worker")])assert.ok(!/fire-shadow|FireShadow|docs\/research/.test(fs.readFileSync(f,"utf8")),"site loads research code: "+f);
console.log("scenic cameras ok");

const yundong=spots.find(s=>s.name.includes("雲洞山莊"));
assert.ok(yundong&&yundong.elev>=600,"cloud-sea outlook requires a mountain elevation");
const road=cams.find(c=>c.nearbyDefault&&c.name.includes("台3線"));
assert.ok(road&&road.image&&!road.spot&&road.area,"road camera must retain its own location");
assert.ok(Math.abs(road.area[0]-yundong.lat)<0.05&&Math.abs(road.area[1]-yundong.lon)<0.05);
