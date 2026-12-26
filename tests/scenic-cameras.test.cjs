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
  assert.ok(u.protocol==="https:"&&(u.hostname==="www.taiwan.net.tw"||u.hostname.endsWith(".gov.tw")),"official page only: "+c.page);
  if(c.video)assert.match(c.video,/^[\w-]{11}$/);
  if(c.image)assert.ok(thb.includes(new URL(c.image).href),"snapshot must be in the highway catalog");
  if(c.spot)assert.ok(spots.some(s=>s.lat===c.spot[0]&&s.lon===c.spot[1]),"unknown spot: "+c.name);
}
// Research code must never be loaded by the site.
const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(d+"/"+e.name):[d+"/"+e.name]);
for(const f of ["index.html",...walk("js"),...walk("css"),...walk("worker")])assert.ok(!/fire-shadow|FireShadow|docs\/research/.test(fs.readFileSync(f,"utf8")),"site loads research code: "+f);
console.log("scenic cameras ok");
