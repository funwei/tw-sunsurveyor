const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const schema=fs.readFileSync("js/app/custom-spots.js","utf8"),config=fs.readFileSync("js/app/config.js","utf8");
const KEY="tw_sunsurveyor_pro_spots_v1";
const A={name:"機位 A",lat:25,lon:121,elev:0,az:0,focal:"24"},B={name:"機位 B",lat:24,lon:121.1,elev:null,az:360,focal:70};
function context(saved=null){
  const storage=new Map(saved===null?[]:[[KEY,saved]]);let fail=false;
  const c=vm.createContext({TextEncoder,JSON,localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>{if(fail)throw Error("quota");storage.set(k,v)}}});
  vm.runInContext(schema+"\n"+config,c);
  return {c,storage,fail:()=>{fail=true},run:s=>vm.runInContext(s,c)};
}
test("legacy spot arrays project only known fields, zero and unknown are distinct",()=>{
  const {c,run}=context();c.a=A;c.b={...B,unknown:"internal",name:" <img src=x> "};
  const r=run("normalizeSpotList([a,b])");
  assert.equal(r[0].elev,0);assert.equal(r[0].az,0);assert.equal(r[1].elev,null);assert.equal(r[1].az,0);
  assert.equal(r[1].focal,"70");assert.equal(r[1].name,"<img src=x>");assert.equal(r[1].unknown,undefined);
  assert.equal(run('parseSpotFile("\\uFEFF"+JSON.stringify([a])).length'),1);
});
test("whole-file validation rejects wrong types, bounds, missing names, oversize and invalid optics",()=>{
  const {c,run}=context();c.a=A;
  for(const r of [null,{},[{...A,lat:"25"}],[{...A,lat:91}],[{...A,lon:181}],[{...A,name:""}],[{...A,elev:10000}],[{...A,az:-1}],[{...A,focal:"85"}],[A,null],Array(501).fill(A)]){
    c.r=r;assert.throws(()=>run("normalizeSpotList(r)"));
  }
  assert.throws(()=>run('parseSpotFile("["+" ".repeat(524288)+"]")'),/512 KB/);
});
test("merge is nondestructive, exact duplicates only, same spot with different lens retained",()=>{
  const {c,run}=context(JSON.stringify([A]));c.incoming=[A,B,B,{...A,focal:"70"}];
  const p=run("planSpotImport(customSpots,incoming)");
  assert.equal(p.added,2);assert.equal(p.duplicate,2);assert.equal(p.rows[0].name,A.name);assert.equal(run("customSpots.length"),1);
  c.r=p.rows;run("commitCustomSpots(r)");assert.equal(run("customSpots.length"),3);
});
test("corrupt saved collection preserves raw data, recovers valid rows and blocks changes until explicit repair",()=>{
  const raw=JSON.stringify([A,{name:"bad",lat:"invalid",lon:121}]),{c,run,storage}=context(raw);
  assert.equal(run("customSpots.length"),1);assert.equal(run("customSpotsRecoveryRaw"),raw);assert.equal(storage.get(KEY),raw);
  c.b=B;assert.throws(()=>run("commitCustomSpots([b])"),/備份並修復/);assert.equal(storage.get(KEY),raw);
  run("commitCustomSpots(customSpots,{repair:true})");assert.equal(run("customSpotsRecoveryRaw"),null);assert.equal(JSON.parse(storage.get(KEY)).length,1);
});
test("storage failure is atomic and preserves both stored and in-memory spots",()=>{
  const raw=JSON.stringify([A]),{c,run,storage,fail}=context(raw);c.b=B;fail();
  assert.throws(()=>run("commitCustomSpots([...customSpots,b])"),/儲存失敗/);
  assert.equal(storage.get(KEY),raw);assert.equal(run("customSpots.length"),1);assert.equal(run("customSpots[0].name"),A.name);
});

test("unsupported or empty focal never prevents saving a spot",()=>{
  const {run}=context();
  for(const value of ["14","16","24","35","50","70","105","200","400"]){
    assert.equal(run("supportedSpotFocal("+JSON.stringify(value)+")"),value);
  }
  for(const value of ["","85",null,undefined,NaN]){
    assert.equal(run("supportedSpotFocal("+String(JSON.stringify(value))+")"),null);
  }
  assert.equal(run('normalizeCustomSpot({name:"test",lat:25,lon:121,focal:supportedSpotFocal("")}).focal'),null);
});
