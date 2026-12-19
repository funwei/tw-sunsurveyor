const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const c=vm.createContext({TextEncoder});
for(const p of ["js/data/spots.js","js/photo/validation.js"])vm.runInContext(fs.readFileSync(p,"utf8"),c);
const run=s=>vm.runInContext(s,c);
run(`const now=Date.parse("2026-12-20T01:00:00+08:00"),spot=TAIWAN_SPOTS[0].lat+"_"+TAIWAN_SPOTS[0].lon,
 input={spot,date:"2026-12-20",minute:400,period:"dawn",source:"om-summary",received:now-60000,fire:0,sea:82,astro:null,risk:"none"};
 const record=validationCapture(input,now),ended=Date.parse("2026-12-20T08:00:00+08:00");`);
test("capture only a fresh forecast from a known public point before the evaluation window",()=>{
  assert.equal(run("record.fire"),0);assert.equal(run("record.sea"),82);
  for(const change of ['spot:"25.999_121.123"','received:now-1800000','received:now+1','minute:100','date:"2026-02-30"','fire:101','fire:null','astro:10','source:"unknown"','date:"2026-12-30"'])
    assert.equal(run(`validationCapture({...input,${change}},now)`),null,change);
  assert.equal(run('validationCapture({...input,minute:120},now)'),null);
  assert.equal(run('validationCapture({...input,fire:null,sea:null,risk:"weather"},now).risk'),"weather");
});
test("night records exclude daytime scores and non-hour data",()=>{
  const n='({...input,period:"night",source:"om-point",minute:180,fire:null,sea:null,astro:80,risk:"fog"})';
  assert.equal(run(`validationCapture(${n},now).astro`),80);
  assert.equal(run(`validationCapture({... ${n},minute:181},now)`),null);
  assert.equal(run(`validationCapture({... ${n},source:"om-summary"},now)`),null);
  assert.equal(run(`validationCapture({... ${n},astro:null},now)`),null);
});
test("observation cannot be entered before window end; unknown and unseen remain different",()=>{
  assert.equal(run('validationObserve(record,"fire","seen",now)'),null);
  assert.equal(run('validationObserve(record,"fire","seen",ended-1200001)'),null);
  assert.equal(run('validationObserve(record,"other","seen",ended)'),null);
  assert.equal(run('validationObserve(record,"fire","uncertain",ended).observations.fire.state'),"uncertain");
  assert.equal(run('validationObserve(record,"sea","not-seen",ended).observations.sea.state'),"not-seen");
  assert.equal(run('record.observations.fire'),null);
});
test("strict, bounded file round-trip strips unknown fields and rejects invalid dates/observations",()=>{
  const json=run('validationStringify([validationObserve(record,"fire","seen",ended)])');
  c.json=json;
  assert.equal(run('validationParse(json,ended)[0].observations.fire.state'),"seen");
  assert.equal(run('validationParse(JSON.stringify({schema:VALIDATION_SCHEMA,records:[{...record,apiKey:"secret",lat:24}]}),ended)[0].apiKey'),undefined);
  assert.throws(()=>run('validationParse("{",ended)'));
  assert.throws(()=>run('validationParse("x".repeat(VALIDATION_BYTES+1),ended)'));
  assert.throws(()=>run('validationParse(validationStringify(Array(301).fill(record)),ended)'));
  assert.throws(()=>run('validationParse(validationStringify([{...record,observations:{fire:{state:"seen",logged:now},sea:null}}]),ended)'));
  assert.throws(()=>run('validationParse(validationStringify([{...record,fire:"0"}]),ended)'));
});
test("preserves earlier forecast and observation, rejects conflicting imports atomically",()=>{
  assert.equal(run('validationMerge([record],[validationCapture(input,now+1)])[0].saved'),run('now'));
  assert.equal(run('validationMerge([record],[validationObserve(record,"fire","seen",ended)]).length'),1);
  assert.equal(run('validationMerge([validationObserve(record,"fire","seen",ended)],[record])[0].observations.fire.state'),"seen");
  assert.throws(()=>run('validationMerge([record],[validationCapture({...input,fire:8},now)])'));
  assert.throws(()=>run('validationMerge([validationObserve(record,"fire","seen",ended)],[validationObserve(record,"fire","not-seen",ended)])'));
  assert.equal(run('record.observations.fire'),null);
});
