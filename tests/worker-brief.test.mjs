import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/brief.mjs";

const origin="https://funwei.github.io";
const url="https://example.workers.dev/brief";
const good={hour:3,low:0,mid:10,high:20,rain:0,wind:5,sun:-25,moon:-10,illumination:60,galaxy:35,spread:6,altitude:2000};

function harness({answer={theme:"galaxy",factor:"cloud"},allowed=true,aiError=false}={}) {
  const saved=new Map(), calls={ai:0,limit:0,cache:0,match:0};
  let limiterError=false;
  globalThis.caches={default:{
    match:async key=>{calls.match++;return saved.get(key.url)?.clone()},
    put:async (key,response)=>{calls.cache++;saved.set(key.url,response.clone())}
  }};
  const env={
    LIMIT:{limit:async()=>{calls.limit++;if (limiterError) throw Error("mock limiter unavailable");return {success:allowed}}},
    AI:{run:async (_model,options)=>{
      calls.ai++;assert.equal(options.max_tokens,120);assert.equal(options.response_format.type,"json_schema");
      if (aiError) throw Error("mock unavailable");
      return {response:answer};
    }}
  };
  return {
    calls,saved,
    setAllowed(value){allowed=value},
    failLimiter(){limiterError=true},
    send:({body=JSON.stringify(good),headers={},method="POST",target=url}={})=>worker.fetch(new Request(target,{
      method,headers:{"Origin":origin,"Content-Type":"application/json",...headers},
      ...(method==="POST"?{body,duplex:"half"}:{})
    }),env)
  };
}

test("preflight, unauthorized origin and route, invalid method and media type",async()=>{
  const h=harness();
  assert.equal((await h.send({method:"OPTIONS"})).status,204);
  assert.equal((await h.send({headers:{Origin:"https://example.invalid"}})).status,403);
  assert.equal((await h.send({target:"https://example.workers.dev/"})).status,403);
  assert.equal((await h.send({method:"GET"})).status,405);
  assert.equal((await h.send({headers:{"Content-Type":"application/jsonx"}})).status,405);
  assert.equal(h.calls.ai,0);
  assert.equal(h.calls.limit,0);
  assert.equal(h.calls.match,0);
});

test("valid request without Content-Length preserves structured version 2 response and cache",async()=>{
  const h=harness();
  const response=await h.send();
  assert.equal(response.status,200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"),origin);
  const result=await response.json();
  assert.equal(result.version,2);
  assert.match(result.text,/銀河拍攝/);
  assert.match(result.text,/低雲 0%/);
  assert.equal(h.calls.ai,1);
  assert.equal(h.calls.cache,1);
  assert.deepEqual(await (await h.send()).json(),result);
  assert.equal(h.calls.ai,1);
  assert.equal(h.calls.limit,2);
  assert.equal(h.calls.match,2);
});

test("valid JSON with explicit byte length and charset",async()=>{
  const h=harness();
  const body=JSON.stringify(good);
  assert.equal((await h.send({body,headers:{"Content-Length":String(Buffer.byteLength(body)),"Content-Type":"application/json; charset=utf-8"}})).status,200);
});

test("size limit applies to declared and actual bytes, including chunked streams",async()=>{
  const h=harness();
  assert.equal((await h.send({headers:{"Content-Length":"1025"}})).status,413);
  const oversized=JSON.stringify(good)+" ".repeat(1024);
  assert.equal((await h.send({body:oversized})).status,413);
  assert.equal((await h.send({body:oversized,headers:{"Content-Length":"12"}})).status,413);
  const enc=new TextEncoder();
  const body=new ReadableStream({start(controller){
    controller.enqueue(enc.encode(" ".repeat(600)));
    controller.enqueue(enc.encode(" ".repeat(600)));
    controller.close();
  }});
  assert.equal((await h.send({body})).status,413);
  assert.equal(h.calls.ai,0);
  assert.equal(h.calls.limit,0);
});

test("body length boundary: exactly 1024 bytes accepted, 1025 rejected",async()=>{
  const h=harness();const base=JSON.stringify(good);
  assert.equal((await h.send({body:base.padEnd(1024," ")})).status,200);
  assert.equal((await h.send({body:base.padEnd(1025," ")})).status,413);
});

test("bad JSON, null, arrays, missing, extra, wrong type, invalid values never call AI",async()=>{
  const h=harness();
  for (const body of ["", "{", "null", "[]", JSON.stringify({...good,low:null}),
    JSON.stringify({...good,low:"0"}),JSON.stringify({...good,low:101}),
    JSON.stringify({...good,hour:3.5}),JSON.stringify({...good,extra:true}),
    JSON.stringify({...good,low:undefined}),
    JSON.stringify({...good,low:undefined,extra:0})]) {
    assert.equal((await h.send({body})).status,400,body);
  }
  assert.equal((await h.send({headers:{"Content-Length":"invalid"}})).status,400);
  assert.equal(h.calls.ai,0);
});

test("unknown elevation allowed and does not fabricate cloud sea eligibility",async()=>{
  const h=harness({answer:{theme:"sea",factor:"cloud"}});
  assert.equal((await h.send({body:JSON.stringify({...good,altitude:null,low:90})})).status,502);
});

test("AI choices outside allowed keys are rejected, not rendered or cached",async()=>{
  for (const answer of [{theme:"galaxy",factor:"cloud"}, {theme:"wait",factor:"unknown"},
    {theme:"wait",factor:"rain",extra:"invented"}, {theme:["wait"],factor:"rain"},"not json",null]) {
    const h=harness({answer});
    const r=await h.send({body:JSON.stringify({...good,sun:20})});
    assert.equal(r.status,502,JSON.stringify(answer));
    assert.equal(h.calls.cache,0);
  }
});

test("string and fenced JSON accepted if both keys are allowed",async()=>{
  const h=harness({answer:'```json\n{"theme":"wait","factor":"rain"}\n```'});
  assert.equal((await h.send()).status,200);
});

test("rate limit and model outage fail closed without generating/caching invalid results",async()=>{
  let h=harness({allowed:false});
  assert.equal((await h.send()).status,429);
  assert.equal(h.calls.ai,0);
  h=harness({aiError:true});
  assert.equal((await h.send()).status,503);
  assert.equal(h.calls.cache,0);
});

test("cached requests cannot bypass rate limits",async()=>{
  const h=harness();
  assert.equal((await h.send()).status,200);
  h.setAllowed(false);
  assert.equal((await h.send()).status,429);
  assert.equal(h.calls.limit,2);
  assert.equal(h.calls.match,1);
  assert.equal(h.calls.ai,1);
  assert.equal(h.calls.cache,1);
});

test("limiter failure never serves cache or runs AI",async()=>{
  const h=harness();
  assert.equal((await h.send()).status,200);
  h.setAllowed(null);
  assert.equal((await h.send()).status,503);
  h.failLimiter();
  assert.equal((await h.send()).status,503);
  assert.equal(h.calls.limit,3);
  assert.equal(h.calls.match,1);
  assert.equal(h.calls.ai,1);
  assert.equal(h.calls.cache,1);
});
