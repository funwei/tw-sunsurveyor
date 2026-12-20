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
      calls.quota++;const data=JSON.parse(options.body);assert.match(data.account,/^[a-f0-9]{64}$/);assert.ok(["cwa","brief","tdx"].includes(data.bucket));return new Response(null,{status:state.quota})
    }})},
    LIMIT:{limit:async({key})=>{calls.limit++;assert.match(key,/^(cwa|brief|tdx):[a-f0-9]{64}$/);return {success:state.limit}}},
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

test("TDX has separate day caps within the unchanged aggregate limit",()=>{
  const {db,store}=database();
  for(let i=0;i<12;i++)assert.equal(store.reserve(a,"tdx",utc),true);
  assert.equal(store.reserve(a,"tdx",utc),false);
  for(let i=0;i<12;i++)assert.equal(store.reserve(b,"tdx",utc),true);
  for(let i=0;i<6;i++)assert.equal(store.reserve("c".repeat(64),"tdx",utc),true);
  assert.equal(store.reserve("d".repeat(64),"tdx",utc),false);
  assert.equal(db.prepare("SELECT n FROM daily_quota WHERE bucket='all' AND scope='site'").get().n,30);
  for(let i=0;i<38;i++)assert.equal(store.reserve(a,"cwa",utc),true);
  assert.equal(store.reserve(a,"cwa",utc),false);
  assert.equal(store.reserve(a,"tdx",utc+86400000),true);
});
const tdxId="fixture-tdx-id-123",tdxSecret="fixture-tdx-secret-123",tdxToken="fixture-token-long-enough-for-tests";
const tdxPath="/api/tdx/cctv/";
function tdxHarness(){
  const h=harness(), td={token:0,data:0,tokenStatus:200,dataStatus:200,rows:[{CCTVID:"camera-fixture",Position:{PositionLat:25.12,PositionLon:121.4},VideoImageURL:"https://camera-fixture.thb.gov.tw/a.jpg",Ignored:"do not send other fields"}]};
  Object.assign(h.env,{TDX_ENABLE:"1",TDX_CLIENT_ID:tdxId,TDX_CLIENT_SECRET:tdxSecret});
  globalThis.fetch=async(target,options)=>{
    const u=new URL(target),hdr=new Headers(options.headers);
    assert.equal(u.origin,"https://tdx.transportdata.tw");
    assert.equal(options.redirect,"error");
    assert.equal(options.cache,"no-store");
    assert.ok(!String(target).includes(tdxSecret));
    assert.ok(!String(target).includes(tdxToken));
    if(u.pathname==="/auth/realms/TDXConnect/protocol/openid-connect/token"){
      td.token++;assert.equal(options.method,"POST");assert.equal(hdr.get("Authorization"),null);
      assert.equal(String(options.body),new URLSearchParams({grant_type:"client_credentials",client_id:tdxId,client_secret:tdxSecret}).toString());
      return Response.json({access_token:tdxToken,expires_in:3600},{status:td.tokenStatus});
    }
    td.data++;
    assert.equal(options.method,"GET");assert.equal(hdr.get("Authorization"),"Bearer "+tdxToken);
    assert.match(u.pathname,/^\/api\/basic\/v2\/Road\/Traffic\/CCTV\/(Freeway|Highway|City\/Taipei)$/);
    assert.equal(u.searchParams.get("$format"),"JSON");assert.equal([...u.searchParams].length,1);
    return Response.json(td.rows,{status:td.dataStatus});
  };
  return {h,td};
}
test("TDX request is authenticated, bounded and projected; simultaneous roads share exchange; gated cache",async()=>{
  const {h,td}=tdxHarness();
  const rs=await Promise.all(["Freeway","Highway","City/Taipei"].map(path=>h.send(tdxPath+path)));
  for(const r of rs){
    assert.equal(r.status,200);assert.equal(r.headers.get("Cache-Control"),"private, no-store");
    const body=await r.text();assert.ok(![tdxToken,tdxId,tdxSecret,"Ignored"].some(v=>body.includes(v)));
    assert.deepEqual(JSON.parse(body),[{PositionLat:25.12,PositionLon:121.4,CCTVID:"camera-fixture",VideoImageURL:"https://camera-fixture.thb.gov.tw/a.jpg"}]);
  }
  assert.equal(td.token,1);assert.equal(td.data,3);
  assert.equal((await h.send(tdxPath+"Freeway")).status,200);assert.equal(td.data,3);assert.equal(h.calls.quota,4);
  h.state.quota=429;
  assert.equal((await h.send(tdxPath+"Freeway")).status,429);assert.equal(h.calls.cache,4);
  h.env.ALLOWED_EMAILS='["friend@example.invalid"]';
  assert.equal((await h.send(tdxPath+"Freeway")).status,403);assert.equal(h.calls.cache,4);
});
test("TDX is disabled by default, rejects arbitrary paths and fails closed before accounting or upstream",async()=>{
  const {h,td}=tdxHarness();
  h.env.TDX_ENABLE="0";assert.equal((await h.send(tdxPath+"Freeway")).status,503);
  h.env.TDX_ENABLE="1";h.env.TDX_CLIENT_SECRET="";assert.equal((await h.send(tdxPath+"Freeway")).status,503);
  h.env.TDX_CLIENT_SECRET=tdxSecret;
  for(const [path,options,status] of [
    ["City/Fake",{},404],["Freeway?url=https://evil.invalid",{},400],["Freeway",{method:"POST"},404],
    ["Freeway",{headers:{Origin:"https://evil.invalid"}},403],
    ["Freeway",{headers:{"Sec-Fetch-Site":"cross-site"}},403]
  ])assert.equal((await h.send(tdxPath+path,options)).status,status,path);
  assert.equal((await h.send(tdxPath+"Freeway",{headers:{"Cf-Access-Authenticated-User-Email":allowed}},{})).status,403);
  assert.equal(h.calls.quota,0);assert.equal(h.calls.cache,0);assert.equal(td.token,0);
  h.state.limit=false;assert.equal((await h.send(tdxPath+"Freeway")).status,429);
  h.state.limit=true;delete h.env.QUOTA;assert.equal((await h.send(tdxPath+"Freeway")).status,503);
  assert.equal(td.token,0);assert.equal(td.data,0);assert.equal(h.calls.cache,0);
});
test("TDX never caches malformed data, credential echoes or failed upstream; upstream limits do not retry",async()=>{
  for(const [change,status] of [
    [{tokenStatus:403},503],[{tokenStatus:429},429],[{dataStatus:429},429],[{dataStatus:401},503],
    [{rows:{Unexpected:[]}},502],[{rows:[{PositionLat:null,PositionLon:121.4,VideoImageURL:"https://camera.test/a.jpg"}]},502],
    [{rows:[{CCTVID:tdxToken,PositionLat:25,PositionLon:121,VideoImageURL:"https://camera.test/a.jpg"}]},502],
    [{rows:[{CCTVID:tdxSecret,PositionLat:25,PositionLon:121,VideoImageURL:"https://camera.test/a.jpg"}]},502]
  ]){
    const {h,td}=tdxHarness();Object.assign(td,change);
    const res=await h.send(tdxPath+"Freeway");
    assert.equal(res.status,status);assert.ok(![tdxId,tdxSecret,tdxToken].some(x=>res.headers.get("Location")?.includes(x)));
    const body=await res.text();assert.ok(![tdxId,tdxSecret,tdxToken].some(x=>body.includes(x)));
    assert.equal(h.saved.size,0);assert.equal(td.token,1);assert.ok(td.data<=1);
  }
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

test("TDX railway is independently gated, shares quota and token, projects the exact train and bounds cache",async()=>{
  const h=harness(),now=Date.now(),stamp=new Date(now-1000).toISOString(),date=new Date(now+28800000).toISOString().slice(0,10);
  let tokens=0,requests=0,invalid=false;
  Object.assign(h.env,{TDX_ENABLE:"1",TDX_CLIENT_ID:tdxId,TDX_CLIENT_SECRET:tdxSecret});
  globalThis.fetch=async(target,options)=>{
    const u=new URL(target),headers=new Headers(options.headers);
    assert.equal(u.origin,"https://tdx.transportdata.tw");assert.equal(options.redirect,"error");
    if(u.pathname==="/auth/realms/TDXConnect/protocol/openid-connect/token"){
      tokens++;assert.equal(options.method,"POST");return Response.json({access_token:tdxToken,expires_in:3600});
    }
    requests++;assert.equal(headers.get("Authorization"),"Bearer "+tdxToken);
    const base={AuthorityCode:"TRA",UpdateTime:stamp,SrcUpdateTime:stamp,Count:1};
    if(u.pathname==="/api/basic/v3/Rail/TRA/DailyTrainTimetable/TrainDate/"+date){
      assert.equal(u.searchParams.get("$filter"),"TrainInfo/TrainNo eq '0123'");assert.equal(u.searchParams.get("$top"),"5");
      assert.equal(u.searchParams.get("$format"),"JSON");
      return Response.json({...base,TrainDate:date,TrainTimetables:[{TrainInfo:{TrainNo:"0123",TrainTypeName:{Zh_tw:"自強"},ExtraTrainFlag:1},StopTimes:[{StopSequence:1,StationID:"1000",DepartureTime:"08:10"},{StopSequence:2,StationID:"7000",ArrivalTime:"10:00"}]}]});
    }
    assert.equal(u.pathname,"/api/basic/v3/Rail/TRA/TrainLiveBoard/TrainNo/"+(invalid?"0124":"0123"));
    return Response.json({...base,TrainLiveBoards:[{TrainNo:"0123",StationID:"1000",DelayTime:0,UpdateTime:stamp}]});
  };
  const path="/api/tdx/rail/timetable/"+date+"/0123",live="/api/tdx/rail/live/0123";
  assert.equal((await h.send(path)).status,503);assert.equal(requests,0);assert.equal(h.calls.quota,0);
  h.env.TDX_RAIL_ENABLE="1";
  for(const [p,opts,status] of [[path+"?url=bad",{},400],[path,{method:"POST"},404],["/api/tdx/cctv/rail/live/0123",{},404],[path,{headers:{Origin:"https://evil.invalid"}},403]])assert.equal((await h.send(p,opts)).status,status);
  assert.equal((await h.send(path,{},{})).status,403);
  const res=await h.send(path);assert.equal(res.status,200);assert.equal(res.headers.get("Cache-Control"),"private, no-store");
  const body=await res.text();assert.ok(![tdxToken,tdxId,tdxSecret].some(v=>body.includes(v)));
  assert.equal(JSON.parse(body).rows[0].stops[1].arrival,"10:00");
  assert.equal((await h.send(path)).status,200);assert.equal(requests,1);
  const l=await h.send(live);assert.equal(l.status,200);assert.equal((await l.json()).rows[0].delay,0);
  assert.equal(tokens,1);assert.equal(requests,2);assert.equal(h.saved.size,2);
  invalid=true;assert.equal((await h.send("/api/tdx/rail/live/0124")).status,502);assert.equal(h.saved.size,2);
  assert.equal(h.calls.quota,4);h.state.quota=429;assert.equal((await h.send(path)).status,429);assert.equal(requests,3);
});

test("TDX road events are independently disabled, fixed datasets, shared quota and no credential exposure",async()=>{
  const h=harness(),stamp=new Date(Date.now()-1000).toISOString();let tokens=0,calls=0,bad=false;
  Object.assign(h.env,{TDX_ENABLE:"1",TDX_CLIENT_ID:tdxId,TDX_CLIENT_SECRET:tdxSecret});
  globalThis.fetch=async(target,opts)=>{
    const u=new URL(target);assert.equal(u.origin,"https://tdx.transportdata.tw");assert.equal(opts.redirect,"error");
    if(u.pathname==="/auth/realms/TDXConnect/protocol/openid-connect/token"){tokens++;return Response.json({access_token:tdxToken,expires_in:3600})}
    calls++;assert.match(u.pathname,/^\/api\/basic\/v1\/Traffic\/RoadEvent\/(LiveEvent\/(Highway|Freeway)|Event\/Highway)$/);assert.equal(u.searchParams.get("$top"),"100");
    assert.equal(u.searchParams.get("$count"),"true");assert.equal(new Headers(opts.headers).get("Authorization"),"Bearer "+tdxToken);
    return Response.json({UpdateTime:stamp,SrcUpdateTime:stamp,AuthorityCode:"THB",Count:1,Items:[{EventID:"fixture",EventTitle:bad?tdxSecret:"測試管制",Impact:{Severity:2,Regulations:[1]}}]});
  };
  const path="/api/tdx/road/live/Highway";
  assert.equal((await h.send(path)).status,503);assert.equal(h.calls.quota,0);
  h.env.TDX_ROAD_ENABLE="1";
  assert.equal((await h.send("/api/tdx/road/planned/Freeway")).status,404);assert.equal((await h.send(path+"?filter=bad")).status,400);
  assert.equal((await h.send(path,{},{})).status,403);
  const r=await h.send(path);assert.equal(r.status,200);assert.equal(r.headers.get("Cache-Control"),"private, no-store");
  const body=await r.text();assert.ok(![tdxToken,tdxId,tdxSecret].some(k=>body.includes(k)));assert.equal(JSON.parse(body).rows[0].severity,2);
  assert.equal((await h.send(path)).status,200);assert.equal(calls,1);
  bad=true;assert.equal((await h.send("/api/tdx/road/planned/Highway")).status,502);assert.equal(calls,2);assert.equal(tokens,1);assert.equal(h.saved.size,1);
  assert.equal(h.calls.quota,3);h.state.quota=429;assert.equal((await h.send(path)).status,429);assert.equal(calls,2);
});

test("TDX tourism parking independently gated, exact parking ID filter, projected and cached",async()=>{
  const h=harness(),stamp=new Date(Date.now()-1000).toISOString();let tokens=0,calls=0;
  Object.assign(h.env,{TDX_ENABLE:"1",TDX_CLIENT_ID:tdxId,TDX_CLIENT_SECRET:tdxSecret});
  globalThis.fetch=async(target,opts)=>{
    const u=new URL(target);assert.equal(u.origin,"https://tdx.transportdata.tw");
    if(u.pathname==="/auth/realms/TDXConnect/protocol/openid-connect/token"){tokens++;return Response.json({access_token:tdxToken,expires_in:3600})}
    calls++;assert.equal(opts.redirect,"error");assert.equal(new Headers(opts.headers).get("Authorization"),"Bearer "+tdxToken);
    const meta={UpdateTime:stamp,SrcUpdateTime:stamp,AuthorityCode:"Tourism",Count:1};
    if(u.pathname.endsWith("/CarPark/Tourism")){
      assert.equal(u.searchParams.get("$top"),"300");return Response.json({...meta,CarParks:[{CarParkID:"park-1",CarParkName:{Zh_tw:"測試景區"},CarParkPosition:{PositionLat:25.12,PositionLon:121.4},LiveOccuppancyAvailable:1}]});
    }
    assert.equal(u.pathname,"/api/basic/v1/Parking/OffStreet/ParkingAvailability/Tourism");assert.equal(u.searchParams.get("$filter"),"CarParkID eq 'park-1'");
    return Response.json({...meta,ParkingAvailabilities:[{CarParkID:"park-1",ServiceStatus:1,DataCollectTime:stamp,TotalSpaces:140,AvailableSpaces:123,Availabilities:[{SpaceType:1,NumberOfSpaces:10,AvailableSpaces:0}]}]});
  };
  const p="/api/tdx/parking/catalog/Tourism",l="/api/tdx/parking/live/Tourism/park-1";
  assert.equal((await h.send(p)).status,503);assert.equal(h.calls.quota,0);
  h.env.TDX_PARKING_ENABLE="1";
  assert.equal((await h.send(p+"?lat=25")).status,400);assert.equal((await h.send(l+"/extra")).status,404);assert.equal((await h.send(p,{method:"POST"})).status,404);
  assert.equal((await h.send(p,{},{})).status,403);assert.equal((await h.send(p)).status,200);
  const r=await h.send(l);assert.equal(r.status,200);assert.equal(r.headers.get("Cache-Control"),"private, no-store");
  const body=await r.text();assert.ok(![tdxId,tdxToken,tdxSecret,"TotalSpaces","AvailableSpaces"].some(k=>body.includes(k)));assert.equal(JSON.parse(body).rows[0].available,0);
  assert.equal((await h.send(l)).status,200);assert.equal(calls,2);assert.equal(tokens,1);assert.equal(h.calls.quota,3);
  h.state.quota=429;assert.equal((await h.send(p)).status,429);assert.equal(calls,2);
});

test("AFR general timetable has its own opt-in and existing authenticated TDX budget",async()=>{
  const h=harness(),now=Date.now(),stamp=new Date(now-1000).toISOString(),today=new Date(now+28800000).toISOString().slice(0,10);
  Object.assign(h.env,{TDX_ENABLE:"1",TDX_RAIL_ENABLE:"1",TDX_CLIENT_ID:tdxId,TDX_CLIENT_SECRET:tdxSecret});
  let calls=0,tokens=0,invalid=false;
  globalThis.fetch=async(target,options)=>{
    const u=new URL(target);assert.equal(u.origin,"https://tdx.transportdata.tw");
    if(u.pathname==="/auth/realms/TDXConnect/protocol/openid-connect/token"){tokens++;return Response.json({access_token:tdxToken,expires_in:3600})}
    calls++;assert.equal(u.pathname,"/api/basic/v3/Rail/AFR/GeneralTrainTimetable/TrainNo/01");assert.equal(u.searchParams.get("$top"),"5");
    assert.equal(new Headers(options.headers).get("Authorization"),"Bearer "+tdxToken);
    return Response.json({AuthorityCode:invalid?"TRA":"AFR",UpdateTime:stamp,SrcUpdateTime:stamp,EffectiveDate:today,ExpireDate:today,Count:1,
      TrainTimetables:[{TrainInfo:{TrainNo:"01"},ServiceDay:{Sunday:1},StopTimes:[{StationID:"AFR-A",StopSequence:1,DepartureTime:"09:00"},{StationID:"AFR-B",StopSequence:2,ArrivalTime:"12:00"}]}]});
  };
  const path="/api/tdx/rail/afr/01";
  assert.equal((await h.send(path)).status,503);assert.equal(calls,0);assert.equal(h.calls.quota,0);
  h.env.TDX_AFR_ENABLE="1";h.env.TDX_RAIL_ENABLE="0";
  assert.equal((await h.send(path,{},{})).status,403);assert.equal((await h.send(path+"?filter=bad")).status,400);
  const r=await h.send(path);assert.equal(r.status,200);const result=await r.json();
  assert.equal(result.kind,"afr");assert.equal(result.rows[0].days[6],1);
  assert.equal((await h.send(path)).status,200);assert.equal(calls,1);assert.equal(tokens,1);assert.equal(h.calls.quota,2);
  h.saved.clear();invalid=true;
  assert.equal((await h.send(path)).status,502);assert.equal(h.saved.size,0);
  h.state.quota=429;assert.equal((await h.send(path)).status,429);assert.equal(calls,2);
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
  assert.deepEqual(JSON.parse(raw),{version:1,cwa:"configured",ai:"configured",tdx:"disabled",rail:"disabled",afr:"disabled",road:"disabled",parking:"disabled"});
  Object.assign(h.env,{TDX_ENABLE:"1",TDX_RAIL_ENABLE:"1",TDX_CLIENT_ID:"fixture-client-id",TDX_CLIENT_SECRET:"fixture-client-secret"});
  r=await h.send("/api/status");raw=await r.text();assert.ok(!raw.includes(h.env.TDX_CLIENT_ID)&&!raw.includes(h.env.TDX_CLIENT_SECRET));
  assert.equal(JSON.parse(raw).rail,"configured");
  delete h.env.QUOTA;
  const data=await (await h.send("/api/status")).json();
  assert.equal(data.cwa,"incomplete");assert.equal(data.ai,"incomplete");assert.equal(data.tdx,"incomplete");assert.equal(data.rail,"incomplete");assert.equal(data.afr,"disabled");
  assert.deepEqual(h.calls,{upstream:0,quota:0,ai:0,cache:0,limit:0});
});
