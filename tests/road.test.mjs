import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {roadRoute,projectRoad} from "../worker/road.mjs";
const now=Date.parse("2026-12-20T09:00:00+08:00"),at=ms=>new Date(ms).toISOString(),spec=roadRoute("road/live/Highway"),planned=roadRoute("road/planned/Highway");
const row={EventID:"event-fixture",EventTitle:"台8線 落石",Description:"測試",EventType:6,EventSubType:603,EventStep:0,EffectiveTime:at(now-60000),ExpireTime:null,
  Location:{FreeExpressHighway:{Road:"台8線",Direction:"雙向",StartKM:"100",EndKM:"101",SectionStart:"測試起點",SectionEnd:"測試終點"}},
  Impact:{Severity:2,Regulations:[1],BlockWay:2,Description:"道路封閉"},PublishTime:at(now-60000),LastUpdateTime:at(now-1000),Source:"測試公路"};
const data={UpdateTime:at(now-1000),SrcUpdateTime:at(now-1000),AuthorityCode:"THB",Count:1,Items:[row]};
test("fixed road datasets only, count and max 100, no arbitrary URLs",()=>{
  assert.equal(new URL(spec.url).pathname,"/api/basic/v1/Traffic/RoadEvent/LiveEvent/Highway");
  assert.equal(new URL(planned.url).pathname,"/api/basic/v1/Traffic/RoadEvent/Event/Highway");
  assert.equal(new URL(roadRoute("road/live/Freeway").url).pathname,"/api/basic/v1/Traffic/RoadEvent/LiveEvent/Freeway");
  assert.equal(new URL(spec.url).searchParams.get("$top"),"100");assert.equal(new URL(spec.url).searchParams.get("$count"),"true");
  for(const p of ["road/planned/Freeway","road/live/Highway?filter=evil","road/live/City","road/live/../Freeway","__proto__"])assert.equal(roadRoute(p),null);
});
test("road projection preserves severity, direction, missing end, reported count and source",()=>{
  const v=projectRoad(data,spec,now),r=v.rows[0];
  assert.equal(r.road,"台8線");assert.equal(r.direction,"雙向");assert.equal(r.end,null);assert.equal(r.severity,2);assert.deepEqual(r.regulations,[1]);
  const x=projectRoad({...data,Count:150,Items:Array(100).fill(row)},spec,now);assert.equal(x.limited,true);
  assert.equal(projectRoad({...data,Count:2},spec,now).limited,true);
  assert.equal(projectRoad({...data,Count:0,Items:[]},spec,now).rows.length,0);
  const y=projectRoad({...data,Items:[{...row,Impact:{Severity:0,Regulations:[0],BlockWay:0}}]},spec,now).rows[0];assert.equal(y.severity,0);assert.deepEqual(y.regulations,[0]);
  const z=projectRoad({...data,Items:[{...row,Impact:{Severity:-99,Regulations:[999],BlockWay:255}}]},spec,now).rows[0];assert.equal(z.severity,-99);assert.deepEqual(z.regulations,[null]);assert.equal(z.block,255);
});
test("reject stale timestamps, malformed count, excess rows and unidentifiable events",()=>{
  for(const x of [{...data,SrcUpdateTime:at(now-600000)},{...data,UpdateTime:at(now+1000)},{...data,AuthorityCode:""},
    {...data,Count:0},{...data,Count:null},{...data,Items:[{...row,EventID:""}]},{...data,Count:101,Items:Array(101).fill(row)}])assert.throws(()=>projectRoad(x,spec,now));
});
test("browser filters locally; never calls expired/empty data clear; planned window not continuous",()=>{
  const c=vm.createContext({now,v:projectRoad(data,spec,now),p:projectRoad({...data,Items:[{...row,Impact:{...row.Impact,Duration:{OccurDays:[1,3],OccurDates:["2026-12-20"],StartTime:"08:00",EndTime:"17:00"}}}]},planned,now)});
  vm.runInContext(fs.readFileSync("js/photo/road.js","utf8"),c);
  const run=s=>vm.runInContext(s,c);
  assert.equal(run('roadResultValid(v,"road/live/Highway",now)'),true);
  assert.equal(run('roadResultValid(v,"road/live/Freeway",now)'),false);
  assert.equal(run('roadResultValid(v,"road/live/Highway",now+120000)'),false);
  assert.equal(run('roadResultValid(p,"road/planned/Highway",now+900000)'),false);
  assert.equal(run('roadMatches(v.rows[0],"台8線")'),true);assert.equal(run('roadMatches(v.rows[0],"台9線")'),false);
  assert.match(run('roadStatusLabel(p.rows[0],true,now)'),/不推算/);assert.match(run('roadStatusLabel({...v.rows[0],end:now},false,now)'),/不代表恢復/);
  assert.equal(run('roadSeverityLabel(0)'),"官方標記無影響");assert.equal(run('roadRegLabel(1)'),"全封閉");
});
