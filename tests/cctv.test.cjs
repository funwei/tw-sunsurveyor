const {test}=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
function sandbox(){
 const ctx=vm.createContext({URL,privateMode:true,console});
 vm.runInContext(fs.readFileSync("js/map/cctv.js","utf8"),ctx);
 return source=>vm.runInContext(source,ctx);
}
test("malformed catalog row does not discard other cameras; valid Taiwan coordinates and highway HTTPS",()=>{
 const run=sandbox();
 const n=run(`parseRoadCameras([null,{},[25,121,"https://cam.thb.gov.tw/live","test"],[null,121,"https://cam.thb.gov.tw/live"],[25,121,"http://cam.thb.gov.tw/live"],[25,121,"https://cam.thb.gov.tw.evil.test/live"],[25,121,"https://user:pass@cam.thb.gov.tw/live"],[29,121,"https://cam.thb.gov.tw/live"],["25.1","121.2","https://cam.thb.gov.tw/2"]])`);
 assert.equal(n.length,2);assert.equal(n[0].name,"test");assert.equal(n[1].lat,25.1);
 assert.throws(()=>run("parseRoadCameras({})"));
});
test("TDX preserves distinct source and preview links without converting missing coordinates to zero",()=>{
 const run=sandbox();
 const r=run(`parseTdxCameras({CCTVs:[{CCTVID:"a",PositionLat:"25",PositionLon:"121",VideoStreamURL:"https://camera.gov.tw/live.m3u8",VideoImageURL:"https://camera.gov.tw/snapshot.png"},{CCTVID:"b",PositionLat:null,PositionLon:121,VideoStreamURL:"https://camera.gov.tw/no"},{CCTVID:"c",PositionLat:25,PositionLon:121,VideoStreamURL:"http://camera.gov.tw/live"}]})`);
 assert.equal(r.length,2);assert.equal(r[0].pageUrl,"https://camera.gov.tw/live.m3u8");assert.equal(r[0].imgUrl,"https://camera.gov.tw/snapshot.png");assert.equal(r[1].pageUrl,"http://camera.gov.tw/live");
});
test("unsafe or unsupported URL never autoloads; HTTP link is external only",()=>{
 const run=sandbox();
 for(const url of ["javascript:alert(1)","https://127.0.0.1/a","http://localhost/a","https://camera.local/a","https://a:b@cam.gov.tw/live","https://cam.gov.tw:8443/live","http://cam.gov.tw/live"]){
   assert.equal(run("embeddedCameraUrl({pageUrl:"+JSON.stringify(url)+"})"),"");
 }
 assert.equal(run('usableCameraUrl("http://cam.gov.tw/live")'),"http://cam.gov.tw/live");
});
test("visible cameras deduplicate, order by distance and respect maximum forty",()=>{
 const run=sandbox();
 run(`roadCameras=Array.from({length:45},(_,n)=>({lat:25+n/1000,lon:121,imgUrl:"https://cam.thb.gov.tw/"+n}));tdxCameras=[{...roadCameras[0],source:"TDX"}];const map={distance:(a,b)=>Math.abs(b[0]-a.lat)};`);
 const cams=run('visibleRoadCameras({contains:()=>true},{lat:25,lon:121})');
 assert.equal(cams.length,40);assert.equal(cams[0].source,"TDX");assert.equal(cams[39].imgUrl,"https://cam.thb.gov.tw/39");
});
test("camera readiness is short-lived, explicit and memory-bounded",()=>{
 const run=sandbox();
 run('const cam={pageUrl:"https://cam.gov.tw/a"};rememberCameraStatus(cam,"ready");');
 assert.equal(run('cameraStatus(cam)'),"ready");
 assert.equal(run('cameraStatus(cam,Date.now()+300001)'),"unknown");
 assert.equal(run('cameraStatus({pageUrl:"http://cam.gov.tw/a"})'),"external");
 run('for(let i=0;i<405;i++)rememberCameraStatus({pageUrl:"https://cam.gov.tw/"+i},"unavailable")');
 assert.equal(run('cctvAvailability.size'),400);
});
