import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {parkingRoute,projectParking} from "../worker/parking.mjs";
const now=Date.parse("2026-12-20T09:00:00+08:00"),at=t=>new Date(t).toISOString();
const catalog=parkingRoute("parking/catalog/Tourism"),live=parkingRoute("parking/live/Tourism/park-1"),metadata={UpdateTime:at(now-1000),SrcUpdateTime:at(now-2000),AuthorityCode:"Tourism",Count:1};
const row={CarParkID:"park-1",CarParkName:{Zh_tw:"測試景區停車場"},CarParkPosition:{PositionLat:25.12,PositionLon:121.4},LiveOccuppancyAvailable:1,IsPublic:1,OvernightPermitted:0};
const occupancy={CarParkID:"park-1",ServiceStatus:1,DataCollectTime:at(now-10000),TotalSpaces:999,AvailableSpaces:222,Availabilities:[{SpaceType:1,NumberOfSpaces:10,AvailableSpaces:0},{SpaceType:2,NumberOfSpaces:50,AvailableSpaces:49}]};
const data={...metadata,CarParks:[row]},avail={...metadata,ParkingAvailabilities:[occupancy]};
test("only fixed tourism routes and exact safe ID",()=>{
  assert.equal(new URL(catalog.url).pathname,"/api/basic/v1/Parking/OffStreet/CarPark/Tourism");
  assert.equal(new URL(live.url).pathname,"/api/basic/v1/Parking/OffStreet/ParkingAvailability/Tourism");
  assert.equal(new URL(live.url).searchParams.get("$filter"),"CarParkID eq 'park-1'");
  assert.equal(new URL(catalog.url).searchParams.get("$top"),"300");
  for(const p of ["parking/live/Tourism/..","parking/live/Tourism/","parking/live/Tourism/abc%27","parking/live/Tourism/a/b","parking/live/Tourism/a?x=1","parking/catalog/City/Taipei","parking/catalog/Tourism?x=1"])assert.equal(parkingRoute(p),null);
});
test("catalog coverage, omitted coordinates, duplicate identity and timestamps",()=>{
  const result=projectParking(data,catalog,now);assert.equal(result.rows[0].publicOwnership,1);assert.equal(result.rows[0].overnight,0);assert.equal(result.limited,false);
  const omitted=projectParking({...data,Count:5,CarParks:[row,{...row,CarParkID:"bad",CarParkPosition:{PositionLat:"25.12",PositionLon:121.4}}]},catalog,now);
  assert.equal(omitted.omitted,1);assert.equal(omitted.limited,true);assert.equal(omitted.rows.length,1);
  for(const bad of [{...data,Count:2,CarParks:[row,row]},{...data,SrcUpdateTime:at(now-604800000)},{...data,UpdateTime:at(now+1)},{...data,Count:0}])assert.throws(()=>projectParking(bad,catalog,now));
});
test("only fresh unambiguous small passenger car space available, no aggregate substitution",()=>{
  const project=r=>projectParking({...avail,ParkingAvailabilities:[r]},live,now).rows[0];
  assert.equal(project(occupancy).available,0);assert.equal(project(occupancy).total,10);
  for(const x of [{...occupancy,Availabilities:[]},{...occupancy,ServiceStatus:2},{...occupancy,DataCollectTime:at(now-300000)},{...occupancy,DataCollectTime:null},{...occupancy,DataCollectTime:at(now+1)},
    {...occupancy,Availabilities:[{SpaceType:1,NumberOfSpaces:10,AvailableSpaces:-1}]},{...occupancy,Availabilities:[{SpaceType:1,NumberOfSpaces:10,AvailableSpaces:11}]},{...occupancy,Availabilities:[occupancy.Availabilities[0],occupancy.Availabilities[0]]}])assert.equal(project(x).available,null);
  assert.throws(()=>project({...occupancy,CarParkID:"wrong"}));assert.throws(()=>projectParking({...avail,Count:2},live,now));
  assert.throws(()=>projectParking({...avail,Count:2,ParkingAvailabilities:[occupancy,occupancy]},live,now));
  assert.throws(()=>projectParking({...avail,SrcUpdateTime:at(now-300000)},live,now));
});
test("browser scope, local distance, zero, expiry and unknown",()=>{
  const v=projectParking(data,catalog,now),l=projectParking(avail,live,now);
  const c=vm.createContext({now,v,l});vm.runInContext(fs.readFileSync("js/photo/parking.js","utf8"),c);const run=s=>vm.runInContext(s,c);
  assert.equal(run('parkingValid(v,PARKING_CATALOG,now)'),true);
  assert.equal(run('parkingValid(v,PARKING_CATALOG,now+21600000)'),false);
  assert.equal(run('parkingNearby(v.rows,{lat:25.12,lon:121.4})[0].km'),0);
  assert.equal(run('parkingNearby(v.rows,{lat:23,lon:120}).length'),0);
  assert.match(run('parkingLiveLabel(l,"park-1",now)'),/空位 0 \/ 10/);
  assert.match(run('parkingLiveLabel(l,"park-1",now+30000)'),/未知/);
  assert.match(run('parkingLiveLabel(l,"other",now)'),/未知/);
  assert.match(run('parkingLiveLabel({...l,rows:[{...l.rows[0],service:2,total:null,available:null}]},"park-1",now)'),/暫停營業.*未知/);
});
