import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {QuotaStore,reservePrivateQuota} from "../worker/quota.mjs";
import {privateWorker} from "../worker/private-api.mjs";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
const require=createRequire(import.meta.url);
const {buildPrivateAssets}=require("../scripts/build-private.cjs");

function database(){
  const db=new DatabaseSync(":memory:");
  const storage={
    sql:{exec:(statement,...args)=>{
      const q=db.prepare(statement);
      if(statement.startsWith("SELECT"))return {toArray:()=>q.all(...args)};
      q.run(...args);return {};
    }},
    transactionSync(fn){
      db.exec("BEGIN IMMEDIATE");
      try{const result=fn();db.exec("COMMIT");return result}
      catch(err){db.exec("ROLLBACK");throw err}
    }
  };
  return {db,storage,store:new QuotaStore(storage)};
}
const utc=Date.parse("2026-12-20T00:00:00Z"), a="a".repeat(64),b="b".repeat(64);

test("actual SQLite: site/account caps, rejected calls do not burn another counter, global cap and UTC rollover",()=>{
  const {db,store}=database();
  for(let i=0;i<45;i++)assert.equal(store.reserve(a,"cwa",utc),true);
  assert.equal(store.reserve(a,"cwa",utc),false);
  for(let i=0;i<5;i++)assert.equal(store.reserve(a,"brief",utc),true);
  assert.equal(store.reserve(a,"brief",utc),false);
  for(let i=0;i<10;i++)assert.equal(store.reserve(b,"brief",utc),true);
  assert.equal(store.reserve(b,"brief",utc),false);
  assert.equal(db.prepare("SELECT n FROM daily_quota WHERE bucket='all' AND scope='site'").get().n,60);
  for(const digit of ["c","d","e"])for(let i=0;i<45;i++)assert.equal(store.reserve(digit.repeat(64),"cwa",utc),true);
  for(let i=0;i<20;i++)assert.equal(store.reserve("f".repeat(64),"cwa",utc),true);
  assert.equal(store.reserve("f".repeat(64),"cwa",utc),false);
  for(let i=0;i<5;i++)assert.equal(store.reserve("f".repeat(64),"brief",utc),true);
  assert.equal(store.reserve("1".repeat(64),"brief",utc),false);
  assert.equal(db.prepare("SELECT n FROM daily_quota WHERE bucket='all' AND scope='site'").get().n,220);
  assert.equal(store.reserve(a,"cwa",utc+86400000),true);
  assert.equal(store.reserve(a,"cwa",utc),false);
  assert.equal(db.prepare("SELECT count(DISTINCT day) n FROM daily_quota").get().n,1);
});

test("transaction rollback prevents partial quota consumption on storage failure",()=>{
  const {db,storage,store}=database();
  const exec=storage.sql.exec;
  storage.sql.exec=(sql,...args)=>{
    if(sql.startsWith("INSERT")&&args[1]==="cwa")throw Error("mock failure");
    return exec(sql,...args);
  };
  assert.throws(()=>store.reserve(a,"cwa",utc));
  assert.equal(db.prepare("SELECT count(*) n FROM daily_quota").get().n,0);
  assert.equal(store.reserve("someone@example.invalid","cwa",utc),false);
  assert.equal(store.reserve(a,"unknown",utc),false);
});

const url="https://private.example.invalid";
const allowed="photographer@example.invalid";
const secret="CWA-fixture-only-not-a-live-api-key-123456";
const good={hour:3,low:0,mid:10,high:20,rain:0,wind:5,sun:-25,moon:-10,illumination:60,galaxy:35,spread:6,altitude:2000};
function harness(){
  const assets={"/index.html":["text/html","private app"],"/js/ui.js":["text/javascript","asset"]};
  const saved=new Map(),calls={upstream:0,quota:0,ai:0,cache:0,limit:0};
  const state={quota:204,limit:true,upstreamStatus:200,dataset:"O-A0001-001",body:{success:"true",records:{Station:[{StationId:"test"}]}}};
  const mw=privateWorker(assets);
  globalThis.caches={default:{
    match:async(key)=>{calls.cache++;return saved.get(key.url)?.clone()},
    put:async(key,r)=>{saved.set(key.url,r.clone())}
  }};
  globalThis.fetch=async(target,options)=>{
    calls.upstream++;
    assert.equal(String(target),"https://opendata.cwa.gov.tw/api/v1/rest/datastore/"+state.dataset+"?format=JSON");
    assert.equal(new Headers(options.headers).get("Authorization"),secret);
    assert.equal(options.redirect,"error");
    assert.ok(!String(target).includes(secret));
    return new Response(JSON.stringify(state.body),{status:state.upstreamStatus});
  };
  const env={ALLOWED_EMAILS:JSON.stringify([allowed,"friend@example.invalid"]),ACCOUNT_HASH_KEY:"fixture-".repeat(8),CWA_API_KEY:secret,
    QUOTA:{idFromName:name=>{assert.equal(name,"site-quota-v1");return name},get:()=>({fetch:async(_,options)=>{
      calls.quota++;const data=JSON.parse(options.body);assert.match(data.account,/^[a-f0-9]{64}$/);assert.ok(["cwa","brief"].includes(data.bucket));return new Response(null,{status:state.quota})
    }})},
    LIMIT:{limit:async({key})=>{calls.limit++;assert.match(key,/^(cwa|brief):[a-f0-9]{64}$/);return {success:state.limit}}},
    AI:{run:async()=>{calls.ai++;return {response:{theme:"galaxy",factor:"cloud"}}}}
  };
  const ctx={access:{getIdentity:async()=>({email:allowed.toUpperCase()})}};
  const send=(path="/",options={},who=ctx)=>mw.fetch(new Request(url+path,options),env,who);
  return {env,ctx,state,calls,send,saved};
}
test("no password or header-based bypass; uninvited and revoked users refused before all routes and cache",async()=>{
  const h=harness();
  assert.equal((await h.send("/",{headers:{"Cf-Access-Jwt-Assertion":"forged","Cf-Access-Authenticated-User-Email":allowed}},{})).status,403);
  assert.equal((await h.send("/api/cwa/O-A0001-001",{}, {access:{getIdentity:async()=>({email:"other@example.invalid"})}})).status,403);
  assert.equal((await h.send("/",{}, {access:{getIdentity:async()=>({})}})).status,403);
  assert.equal((await h.send()).status,200);
  h.env.ALLOWED_EMAILS='["friend@example.invalid"]';
  assert.equal((await h.send("/js/ui.js")).status,403);
  assert.equal((await h.send("/api/cwa/O-A0001-001")).status,403);
  assert.deepEqual(h.calls,{upstream:0,quota:0,ai:0,cache:0,limit:0});
});
test("invalid config, missing secret, malicious data route, cross-origin and query forwarding are fail closed",async()=>{
  const h=harness();
  for(const path of ["/api/cwa/O-A0001-001?Authorization=x","/api/cwa/O-A0001-001?url=https://evil.invalid","/api/cwa/O-A9999-001","/api/cwa/F-D0047-002","/_internal-cache/cwa-v1/O-A0001-001","/.env","/worker/private-entry.mjs"]){
    const res=await h.send(path);
    assert.ok([400,404].includes(res.status),path);
  }
  assert.equal((await h.send("/api/cwa/O-A0001-001",{headers:{Origin:"https://evil.invalid"}})).status,403);
  assert.equal((await h.send("/api/cwa/O-A0001-001",{headers:{"Sec-Fetch-Site":"cross-site"}})).status,403);
  h.env.CWA_API_KEY="";
  assert.equal((await h.send("/api/cwa/O-A0001-001")).status,503);
  h.env.ALLOWED_EMAILS="invalid";
  assert.equal((await h.send("/")).status,503);
  assert.equal(h.calls.upstream,0);assert.equal(h.calls.quota,0);
});
test("secret goes only to CWA Authorization header; cache is still gated and no secret reaches browser",async()=>{
  const h=harness();
  const r=await h.send("/api/cwa/O-A0001-001");
  assert.equal(r.status,200);assert.equal(r.headers.get("Cache-Control"),"private, no-store");
  assert.equal(r.headers.get("Access-Control-Allow-Origin"),null);
  const body=await r.text();assert.ok(!body.includes(secret));assert.match(body,/StationId/);
  assert.equal((await h.send("/api/cwa/O-A0001-001")).status,200);
  assert.equal(h.calls.upstream,1);assert.equal(h.calls.quota,2);
  h.state.quota=429;
  assert.equal((await h.send("/api/cwa/O-A0001-001")).status,429);
  assert.equal(h.calls.cache,2);assert.equal(h.calls.upstream,1);
  delete h.env.QUOTA;
  assert.equal((await h.send("/api/cwa/O-A0001-001")).status,503);
  assert.equal(h.calls.cache,2);assert.equal(h.calls.upstream,1);
});
test("bad payload, upstream errors and echoed API credentials are not cached or exposed",async()=>{
  for(const state of [
    {body:{success:"false",records:{Station:[{StationId:"x"}]}},expected:502},
    {body:{success:"true",records:{Station:[]}},expected:502},
    {body:{success:"true",records:{Station:[{StationId:secret}]}},expected:502},
    {upstreamStatus:403,expected:503},
    {upstreamStatus:429,expected:429}
  ]){
    const h=harness();Object.assign(h.state,state);
    const r=await h.send("/api/cwa/O-A0001-001");assert.equal(r.status,state.expected);assert.ok(!(await r.text()).includes(secret));assert.equal(h.saved.size,0);
  }
});
test("private AI uses identity instead of IP, validates input before quota, and cannot spend over global quota",async()=>{
  const h=harness();
  const post=body=>h.send("/api/brief",{method:"POST",headers:{Origin:url,"Content-Type":"application/json"},body});
  assert.equal((await post("{}")).status,400);assert.equal(h.calls.quota,0);
  let r=await post(JSON.stringify(good));assert.equal(r.status,200);assert.equal(r.headers.get("Access-Control-Allow-Origin"),null);
  assert.equal((await r.json()).version,2);assert.equal(h.calls.ai,1);
  assert.equal((await post(JSON.stringify(good))).status,200);assert.equal(h.calls.ai,1);assert.equal(h.calls.quota,2);
  h.state.quota=429;assert.equal((await post(JSON.stringify(good))).status,429);assert.equal(h.calls.ai,1);
  h.state.limit=false;assert.equal((await post(JSON.stringify(good))).status,429);assert.equal(h.calls.quota,3);
});
test("private build includes only explicitly referenced public assets and private marker, not server code",async()=>{
  const built=buildPrivateAssets();
  const assets=JSON.parse(built.slice("export default ".length,-2));
  assert.match(assets["/index.html"][1],/name="tw-private-mode" content="1"/);
  assert.doesNotMatch(readFileSync("index.html","utf8"),/name="tw-private-mode"/);
  assert.ok(Object.keys(assets).length>=25);
  assert.ok(Object.keys(assets).every(p=>p==="/index.html"||/^\/(js|css)\//.test(p)));
  assert.ok(!Object.hasOwn(assets,"/worker/private-api.mjs"));
});

test("tide dataset allow-listed with shared quota, official nested fields and no arbitrary query",async()=>{
  const h=harness();h.state.dataset="F-A0021-001";
  h.state.body={success:"true",records:{TideForecasts:{Location:[{LocationId:"01010101",LocationName:"示意",Latitude:25.12,Longitude:121.4,TimePeriods:{Daily:[]}}]}}};
  assert.equal((await h.send("/api/cwa/F-A0021-001")).status,502);
  h.state.body.records.TideForecasts.Location[0].TimePeriods.Daily=[{Date:"2026-12-20",TideRange:"中",Time:[{DateTime:"2026-12-20T06:14:00+08:00",Tide:"乾潮",TideHeights:{AboveLocalMSL:-10,AboveChartDatum:0}}]}];
  const r=await h.send("/api/cwa/F-A0021-001");assert.equal(r.status,200);
  assert.equal((await r.json()).records.TideForecasts.Location[0].LocationId,"01010101");
  assert.equal((await h.send("/api/cwa/F-A0021-001")).status,200);
  assert.equal(h.calls.upstream,2);assert.equal(h.calls.quota,3);
  assert.equal((await h.send("/api/cwa/F-A0021-001?locationName=foo")).status,400);
  assert.equal((await h.send("/api/cwa/F-C0036-001")).status,404);
});

test("coastal forecast relay is an exact identifier, authenticated, quota-gated, and rejects empty or wrong data format",async()=>{
  const h=harness();h.state.dataset="F-D0047-095";
  const path="/api/cwa/"+h.state.dataset;
  const loc={LocationName:"測試沿海",Geocode:"65000010",Latitude:25.1,Longitude:121.4,WeatherElement:[{Time:[{DataTime:"2026-12-20T06:00:00+08:00",ElementValue:[{WaveHeight:1.8}]}]}]};
  h.state.body={success:"true",records:{Locations:[{Location:[{...loc,WeatherElement:[]}]}]}};
  assert.equal((await h.send(path)).status,502);assert.equal(h.saved.size,0);
  h.state.body={success:"true",records:{Locations:[{Location:[{...loc,WeatherElement:[{Time:[{DataTime:"2026-12-20T06:00:00+08:00",ElementValue:[{WaveHeight:-999}]}]}]}]}]}};
  assert.equal((await h.send(path)).status,502);assert.equal(h.saved.size,0);
  h.state.body={success:"true",records:{Locations:[{Location:[loc]}]}};
  assert.equal((await h.send(path)).status,200);assert.equal(h.saved.size,1);
  const hit=await h.send(path);assert.equal(hit.status,200);assert.equal(h.calls.upstream,3);assert.equal(h.calls.quota,4);
  assert.ok(!(await hit.text()).includes(secret));
  assert.equal((await h.send(path+"?secret=bad")).status,400);
  assert.equal((await h.send("/api/cwa/F-D0047-096")).status,404);
  h.state.quota=429;
  assert.equal((await h.send(path)).status,429);assert.equal(h.calls.upstream,3);
});

test("private configuration diagnostic is read-only, access-gated, no credentials or quota/network use",async()=>{
  const h=harness();
  for(const who of [{},{access:{getIdentity:async()=>({email:"stranger@example.invalid"})}}]){
    assert.equal((await h.send("/api/status",{},who)).status,403);
  }
  assert.equal((await h.send("/api/status",{headers:{Origin:"https://evil.invalid"}})).status,403);
  assert.equal((await h.send("/api/status?secret=x")).status,400);
  assert.equal((await h.send("/api/status",{method:"POST"})).status,405);
  let r=await h.send("/api/status"),raw=await r.text();
  assert.equal(r.status,200);assert.equal(r.headers.get("Cache-Control"),"private, no-store");
  assert.equal(r.headers.get("Access-Control-Allow-Origin"),null);
  assert.ok(!raw.includes(secret)&&!raw.includes(allowed)&&!raw.includes(h.env.ACCOUNT_HASH_KEY));
  assert.deepEqual(JSON.parse(raw),{version:1,cwa:"configured",ai:"configured"});
  delete h.env.QUOTA;
  const data=await (await h.send("/api/status")).json();
  assert.equal(data.cwa,"incomplete");assert.equal(data.ai,"incomplete");
  assert.deepEqual(h.calls,{upstream:0,quota:0,ai:0,cache:0,limit:0});
});
