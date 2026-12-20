import test from "node:test";
import assert from "node:assert/strict";
import {railRoute,projectRail} from "../worker/rail.mjs";
import fs from "node:fs";
import vm from "node:vm";
const now=Date.parse("2026-12-20T08:00:00+08:00"),date="2026-12-20",no="0123";
const time=new Date(now-1000).toISOString(),base={AuthorityCode:"TRA",UpdateTime:time,SrcUpdateTime:time,Count:1};
const stops=[{StopSequence:2,StationID:"1010",StationName:{Zh_tw:"萬華"},ArrivalTime:"08:17",DepartureTime:"08:18",SuspendedFlag:0},
  {StopSequence:1,StationID:"1000",StationName:{Zh_tw:"臺北"},ArrivalTime:null,DepartureTime:"08:10",SuspendedFlag:0}];
const data={...base,TrainDate:date,TrainTimetables:[{TrainInfo:{TrainNo:no,TrainTypeName:{Zh_tw:"自強"},ExtraTrainFlag:0,SuspendedFlag:0},StopTimes:stops}]};
const live={...base,TrainLiveBoards:[{TrainNo:no,StationID:"1000",StationName:{Zh_tw:"臺北"},DelayTime:0,TrainStationStatus:1,UpdateTime:time}]};
const scheduleSpec=railRoute("rail/timetable/"+date+"/"+no,now),liveSpec=railRoute("rail/live/"+no,now);
test("strict bounded path and fixed OData query, Taiwan dates and leading zero train numbers",()=>{
  const u=new URL(scheduleSpec.url);
  assert.equal(u.origin,"https://tdx.transportdata.tw");assert.equal(u.pathname,"/api/basic/v3/Rail/TRA/DailyTrainTimetable/TrainDate/"+date);
  assert.equal(u.searchParams.get("$filter"),"TrainInfo/TrainNo eq '0123'");
  assert.equal(u.searchParams.get("$top"),"5");
  assert.equal(new URL(liveSpec.url).pathname,"/api/basic/v3/Rail/TRA/TrainLiveBoard/TrainNo/0123");
  for(const path of ["rail/live/1%27","rail/live/1/2","rail/live/1234567","rail/timetable/2026-12-19/1","rail/timetable/2026-12-27/1","rail/timetable/2026-02-30/1","rail/timetable/2026-12-20/1?foo=2","rail/live/abc"])assert.equal(railRoute(path,now),null,path);
  assert.ok(railRoute("rail/timetable/2026-12-26/1",now));
});
test("date-specific schedule preserves sequence, missing times, zero flags and plain fields; no inferred livery",()=>{
  const result=projectRail(data,scheduleSpec,now),row=result.rows[0];
  assert.equal(row.trainNo,no);assert.deepEqual(row.stops.map(x=>x.id),["1000","1010"]);assert.equal(row.stops[0].arrival,null);
  assert.equal(row.extra,0);assert.equal(row.suspended,0);assert.equal(row.type,"自強");
  assert.deepEqual(projectRail({...data,Count:0,TrainTimetables:[]},scheduleSpec,now).rows,[]);
  for(const bad of [{...data,TrainDate:"2026-12-21"},{...data,AuthorityCode:"Other"},{...data,Count:2},
    {...data,SrcUpdateTime:new Date(now-86400001).toISOString()},
    {...data,TrainTimetables:[{...data.TrainTimetables[0],TrainInfo:{TrainNo:"999"}}]},
    {...data,TrainTimetables:[{...data.TrainTimetables[0],StopTimes:[stops[0],stops[0]]}]},
    {...data,TrainTimetables:[{...data.TrainTimetables[0],StopTimes:[{...stops[0],ArrivalTime:"99:99"},stops[1]]}]}])assert.throws(()=>projectRail(bad,scheduleSpec,now));
});
test("live station is not GPS; stale event, wrong train or unknown source timestamp rejected; zero delay preserved",()=>{
  assert.equal(projectRail(live,liveSpec,now).rows[0].delay,0);
  const one=live.TrainLiveBoards[0];
  assert.equal(projectRail({...live,TrainLiveBoards:[{...one,DelayTime:null}]},liveSpec,now).rows[0].delay,null);
  for(const bad of [{...live,TrainLiveBoards:[{...one,UpdateTime:new Date(now-301000).toISOString()}]},
    {...live,TrainLiveBoards:[{...one,TrainNo:"123"}]}, {...live,SrcUpdateTime:"2026-02-30T08:00:00+08:00"},
    {...live,TrainLiveBoards:[{...one,StationID:"bad"}]}])assert.throws(()=>projectRail(bad,liveSpec,now));
});
test("browser checks exact date/no and expiry; rollover clocks are not interpreted as precise passage time",()=>{
  const c=vm.createContext({now,date,no,schedule:projectRail(data,scheduleSpec,now),live:projectRail(live,liveSpec,now)});
  vm.runInContext(fs.readFileSync("js/photo/rail.js","utf8"),c);
  const run=s=>vm.runInContext(s,c);
  assert.equal(run('railResultValid(schedule,"timetable",no,date,now)'),true);
  assert.equal(run('railResultValid(schedule,"timetable","1",date,now)'),false);
  assert.equal(run('railResultValid(schedule,"timetable",no,date,now+900000)'),false);
  assert.equal(run('railResultValid(live,"live",no,date,now+30000)'),false);
  assert.equal(run('railResultValid(live,"live",no,"2026-12-21",now)'),false);
  assert.equal(run('railHasClockRollover([{arrival:"23:00",departure:"23:01"},{arrival:"00:02",departure:"00:03"}])'),true);
  assert.equal(run('railHasClockRollover(schedule.rows[0].stops)'),false);
});
test("AFR only documented general timetable, preserves date validity, service flags and source age",()=>{
  const spec=railRoute("rail/afr/01",now);
  assert.equal(new URL(spec.url).pathname,"/api/basic/v3/Rail/AFR/GeneralTrainTimetable/TrainNo/01");
  assert.equal(new URL(spec.url).searchParams.get("$top"),"5");
  for(const p of ["rail/afr/01?x=1","rail/afr/1/2","rail/afr/abc","rail/afr/live/01"])assert.equal(railRoute(p,now),null);
  const fixture={...base,AuthorityCode:"AFR",EffectiveDate:"2026-12-01T00:00:00+08:00",ExpireDate:"2026-12-31T00:00:00+08:00",
    SrcUpdateTime:"2026-11-15T00:00:00+08:00",TrainTimetables:[{TrainInfo:{TrainNo:"01",Note:"定期班表"},
    StopTimes:stops.map(s=>({...s,StationID:"AFR"+s.StationID})),ServiceDay:{Monday:0,Saturday:1,NationalHolidays:1}}]};
  const v=projectRail(fixture,spec,now);
  assert.equal(v.kind,"afr");assert.equal(v.expire,"2026-12-31");assert.equal(v.rows[0].days[0],0);
  assert.equal(v.rows[0].days[1],null);assert.equal(v.rows[0].days[5],1);assert.equal(v.rows[0].days[7],1);
  assert.equal(v.rows[0].stops[0].id,"AFR1000");
  assert.equal(v.rows[0].suspended,undefined);
  for(const x of [{...fixture,AuthorityCode:"TRA"},{...fixture,ExpireDate:"2026-12-19"},{...fixture,EffectiveDate:"2026-02-30"},
    {...fixture,Count:2},{...fixture,TrainTimetables:[{...fixture.TrainTimetables[0],TrainInfo:{TrainNo:"1"}}]},
    {...fixture,TrainTimetables:[{...fixture.TrainTimetables[0],StopTimes:[stops[0],stops[0]]}]}])assert.throws(()=>projectRail(x,spec,now));
  const c=vm.createContext({v,now});vm.runInContext(fs.readFileSync("js/photo/rail.js","utf8"),c);const run=s=>vm.runInContext(s,c);
  assert.equal(run('afrResultValid(v,"01",now)'),true);assert.equal(run('afrResultValid(v,"1",now)'),false);
  assert.equal(run('afrResultValid(v,"01",now+900000)'),false);assert.equal(run('afrResultValid({...v,expire:"2026-12-19"},"01",now)'),false);
  assert.equal(run('railResultValid(v,"timetable","01","2026-12-20",now)'),false);
});

test("official notice dates are exact, Taiwan-local, future publication and expired occurrences excluded",()=>{
  const c=vm.createContext({now});vm.runInContext(fs.readFileSync("js/photo/rail.js","utf8"),c);
  const run=s=>vm.runInContext(s,c);
  const nums=d=>Array.from(run('railOfficialNotices('+JSON.stringify(d)+',now)'),r=>r.no);
  assert.deepEqual(nums("2026-12-20"),["5263"]);
  assert.deepEqual(nums("2026-12-25"),["5208","5372"]);
  assert.deepEqual(nums("2027-01-01"),["5208","5372"]);
  assert.deepEqual(nums("2026-12-27"),["5225"]);
  assert.deepEqual(nums("2027-01-03"),["5225"]);
  for(const d of ["2026-12-19","2026-12-13","2026-12-26","2027-01-10","2027-02-30","2026-12-2","2027-12-25",null])assert.deepEqual(nums(d),[]);
  assert.equal(run('railOfficialNotices("2026-12-20",Date.parse("2026-12-21T00:00:00+08:00")).length'),0);
  assert.equal(run('railOfficialNotices("2026-11-21",Date.parse("2026-11-12T23:59:59+08:00")).length'),0);
  assert.equal(run('railOfficialNotices("2026-11-21",Date.parse("2026-11-13T00:00:00+08:00")).length'),1);
  for(const n of run('railOfficialNotices("2026-12-25",now)')){
    assert.equal(new URL(n.url).hostname,"www.railway.gov.tw");
    assert.equal(n.published,"2026-11-20");assert.equal(n.livery,undefined);
  }
  assert.equal(run('railNoticeDateValid("2027-01-19",now)'),true);
  assert.equal(run('railNoticeDateValid("2027-01-20",now)'),false);
});
