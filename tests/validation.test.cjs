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

test("summary keeps earliest snapshot, separates scene/source/lead and never treats missing as unseen",()=>{
  const summary=run(`JSON.stringify(validationSummary([
    validationObserve(validationCapture({...input,received:now+60000,fire:90},now+120000), "fire","seen",ended),
    validationObserve(record,"sea","seen",ended),
    validationObserve(validationCapture({...input,source:"om-point",fire:80,sea:null},now),"fire","not-seen",ended),
    validationCapture({...input,date:"2026-12-22",fire:80,sea:null},now),
    validationObserve(validationCapture({...input,period:"dusk",minute:1000,fire:null,sea:null,risk:"weather"},now),"fire","uncertain",ended+12*3600000)
  ],ended+12*3600000))`);
  const groups=JSON.parse(summary);
  const find=(kind,source,lead)=>groups.find(g=>g.kind===kind&&g.source===source&&g.lead===lead);
  const fire=find("fire","om-summary","within-day");
  assert.deepEqual(fire.low,{seen:0,unseen:0,uncertain:0,unlogged:1,future:0});
  assert.equal(fire.high.seen,0);
  assert.equal(fire.risk.uncertain,1);
  assert.equal(find("fire","om-point","within-day").high.unseen,1);
  assert.equal(find("fire","om-summary","over-day").high.future,1);
  assert.equal(find("sea","om-summary","within-day").high.seen,1);
});
test("night exactly 80 score and fog gate remain separate, invalid rows do not count",()=>{
  const groups=JSON.parse(run(`JSON.stringify(validationSummary([
    validationObserve(validationCapture({...input,period:"night",minute:180,source:"om-point",fire:null,sea:null,astro:80},now),"astro","seen",ended),
    validationObserve(validationCapture({...input,period:"night",minute:240,source:"om-point",fire:null,sea:null,astro:90,risk:"fog"},now),"astro","not-seen",ended),
    {...record,saved:ended}
  ],ended))`));
  assert.equal(groups.length,1);assert.equal(groups[0].high.seen,1);assert.equal(groups[0].risk.unseen,1);
});

function importHarness(){
  const status={textContent:""},clock=Date.parse("2026-12-21T12:00:00+08:00");
  const ctx=vm.createContext({TextEncoder,Date:class extends Date{static now(){return clock}},document:{getElementById:()=>status}});
  for(const p of ["js/data/spots.js","js/photo/validation.js","js/ui/validation.js"])vm.runInContext(fs.readFileSync(p,"utf8"),ctx);
  const run=s=>vm.runInContext(s,ctx);
  run(`renderValidationJournal=()=>{};
    const saved=Date.parse("2026-12-20T01:00:00+08:00"),spot=TAIWAN_SPOTS[0].lat+"_"+TAIWAN_SPOTS[0].lon,
    base={spot,date:"2026-12-20",minute:400,period:"dawn",source:"om-summary",received:saved-60000,fire:80,sea:null,astro:null,risk:"none"};
    const one=validationCapture(base,saved),
      two=validationCapture({...base,minute:410,fire:81},saved),
      three=validationCapture({...base,minute:420,fire:82},saved);
  `);
  function begin(name,expression){
    let finish;
    const text=run("validationStringify("+expression+")");
    ctx[name]={value:"local.json",files:[{size:new TextEncoder().encode(text).length,text:()=>new Promise(resolve=>finish=resolve)}]};
    const done=run("importValidationJournal("+name+")");
    assert.equal(ctx[name].value,"");
    return {done,resolve:()=>finish(text)};
  }
  return {run,begin,status};
}

test("overlapping private journal imports merge against the latest completed state",async()=>{
  const {run,begin}=importHarness();
  const a=begin("firstFile","[one]"),b=begin("secondFile","[two]");
  a.resolve();await a.done;
  b.resolve();await b.done;
  assert.deepEqual(JSON.parse(run("JSON.stringify(validationRows.map(r=>r.minute).sort())")),[400,410]);
});

test("delayed import preserves additions and removals made while reading the file",async()=>{
  const {run,begin}=importHarness();
  run("validationRows=[one]");
  const pending=begin("pendingFile","[two]");
  run("validationRows=[three]"); // User removed one and captured three while file reading was pending.
  pending.resolve();await pending.done;
  assert.deepEqual(JSON.parse(run("JSON.stringify(validationRows.map(r=>r.minute).sort())")),[410,420]);
});

test("delayed import detects a newly logged conflicting observation without replacing it",async()=>{
  const {run,begin,status}=importHarness();
  const pending=begin("conflictingFile",'[validationObserve(one,"fire","not-seen")]');
  run('validationRows=[validationObserve(one,"fire","seen")]');
  pending.resolve();await pending.done;
  assert.equal(run("validationRows[0].observations.fire.state"),"seen");
  assert.match(status.textContent,/觀測結果衝突/);
});

test("24-hour lead is based on forecast receipt, not journal save time",()=>{
  run(`const leadStart=validationWindow(input.date,input.minute,input.period).start;
    const leadSaved=leadStart-24*3600000+60000;
    const leadExactly=validationCapture({...input,received:leadStart-24*3600000},leadSaved);
    const leadOver=validationCapture({...input,received:leadStart-24*3600000-1},leadSaved);
    const leadUnder=validationCapture({...input,received:leadStart-24*3600000+1},leadSaved);`);
  assert.ok(run("leadExactly && leadOver && leadUnder"));
  assert.ok(run("leadStart-leadOver.saved<24*3600000"));
  assert.equal(run("validationSummary([leadExactly],ended)[0].lead"),"within-day");
  assert.equal(run("validationSummary([leadOver],ended)[0].lead"),"over-day");
  assert.equal(run("validationSummary([leadUnder],ended)[0].lead"),"within-day");
  assert.equal(run("validationSummary(validationParse(validationStringify([leadOver]),ended),ended)[0].lead"),"over-day");
});

test("actual observation time is independent of entry time; legacy observations stay unknown",()=>{
  const actual='validationWindow(record.date,record.minute,record.period).start+60000';
  const detailed=`validationObserve(record,"fire","seen",ended,{observed:${actual},evidence:"in-person"})`;
  assert.equal(run(detailed+".observations.fire.observed"),run(actual));
  assert.equal(run(detailed+".observations.fire.logged"),run("ended"));
  assert.equal(run(detailed+".observations.fire.evidence"),"in-person");
  assert.equal(run('validationObserve(record,"fire","seen",ended).observations.fire.observed'),null);
  assert.equal(run('validationObserve(record,"fire","seen",ended).observations.fire.evidence'),"unknown");
  assert.equal(run(`validationObserve(record,"fire","seen",ended,{observed:${actual}-120000,evidence:"in-person"})`),null);
  assert.equal(run('validationObserve(record,"fire","seen",ended,{observed:ended+1,evidence:"photo"})'),null);
  assert.equal(run(`validationObserve(record,"fire","seen",ended,{observed:${actual},evidence:"fake-source"})`),null);
  assert.equal(run(`validationParse(validationStringify([${detailed}]),ended)[0].observations.fire.evidence`),"in-person");
});
test("legacy observation enriches without replacing registration time; evidence conflicts rejected",()=>{
  const old='validationObserve(record,"fire","seen",ended)';
  const detailed='validationObserve(record,"fire","seen",ended+60000,{observed:validationWindow(record.date,record.minute,record.period).start+60000,evidence:"photo"})';
  assert.equal(run(`validationMerge([${old}],[${detailed}])[0].observations.fire.logged`),run("ended"));
  assert.equal(run(`validationMerge([${old}],[${detailed}])[0].observations.fire.evidence`),"photo");
  assert.throws(()=>run(`validationMerge([${detailed}],[validationObserve(record,"fire","seen",ended,{evidence:"in-person"})])`));
});
