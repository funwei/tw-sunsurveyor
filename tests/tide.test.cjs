const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const api=vm.runInNewContext(fs.readFileSync("js/photo/tide.js","utf8")+";({normalizeTideDataset,tideTaiwanTime,tideNearbyLocations,tideEventsOnDate,tideClosestEvent,tideHeightText,tideClosestEventAtDate,tideAstronomyMatches})");
const day="2026-12-20";
const location={LocationId:"01010101",LocationName:"示意海岸",Latitude:"25.12",Longitude:"121.40"};
const event=(clock,kind,heights)=>({DateTime:day+"T"+clock+":00+08:00",Tide:kind,TideHeights:heights});
const low=event("06:14","乾潮",{AboveTWVD:"-51",AboveLocalMSL:"-10",AboveChartDatum:"0"});
const high=event("12:34","滿潮",{AboveTWVD:"101",AboveLocalMSL:"120",AboveChartDatum:"230"});
const nested=(loc=location,events=[high,low])=>({TideForecasts:{Location:[{...loc,TimePeriods:{Daily:[{Date:day,TideRange:"中",Time:events}]}}]}});
const normalize=x=>JSON.parse(JSON.stringify(api.normalizeTideDataset(x)));

test("CWA documented nested daily events: order, official cm, signed and zero values preserved per datum",()=>{
  const [one]=normalize(nested());
  assert.equal(one.id,"01010101");
  assert.deepEqual(one.events.map(e=>e.clock),["06:14","12:34"]);
  assert.equal(one.events[0].twvd,-51);assert.equal(one.events[0].msl,-10);
  assert.equal(one.events[0].chart,0);assert.equal(api.tideHeightText(one.events[0],"chart"),"0 cm");
  assert.equal(one.events[0].range,"中");
});
test("official flat tabular field names use the same explicit location and tide references",()=>{
  const [one]=normalize([{...location,Date:day,TideRange:"小",DateTime:day+"T00:05:00+08:00",Tide:"滿潮",AboveLocalMSL:"-4",AboveChartDatum:0}]);
  assert.equal(one.events[0].msl,-4);assert.equal(one.events[0].twvd,null);
});
test("time must be exact valid Taiwan local date: malformed, wrong date/zone, invalid tide event, no extrapolation",()=>{
  for(const bad of ["2026-02-30T06:00:00+08:00","2026-12-20T24:00:00+08:00","2026-12-20T06:00:00Z","2026-12-20T06:00:00","2026-12-20T06:00:00+09:00",null])
    assert.equal(api.tideTaiwanTime(bad),null);
  assert.equal(api.tideTaiwanTime(day+"T00:01+08:00").clock,"00:01");
  const [one]=normalize(nested(location,[low,{...high,DateTime:"2026-12-21T12:34:00+08:00"},{...high,Tide:"漲潮"}]));
  assert.equal(one.events.length,1);assert.equal(api.tideEventsOnDate(one,"2026-12-21").length,0);
});
test("missing/invalid datums never zero or replaced by another reference",()=>{
  const [one]=normalize(nested(location,[event("06:14","乾潮",{AboveTWVD:null,AboveLocalMSL:"-999",AboveChartDatum:"20bad"})]));
  for(const datum of ["twvd","msl","chart"]){assert.equal(one.events[0][datum],null);assert.equal(api.tideHeightText(one.events[0],datum),"暫無資料")}
});
test("unverified location, missing coordinates and contradictory duplicate observations are not used",()=>{
  assert.equal(normalize(nested({...location,LocationId:1010101})).length,0);
  assert.equal(normalize(nested({...location,Latitude:null})).length,0);
  const [one]=normalize(nested(location,[low,low,high,{...high,TideHeights:{AboveLocalMSL:"999"}}]));
  assert.equal(one.events.length,1);assert.equal(one.events[0].clock,"06:14");
  const conflicting={Location:[...nested().TideForecasts.Location,...nested({...location,Longitude:"121.41"}).TideForecasts.Location]};
  assert.equal(normalize(conflicting).length,0);
});
test("distance and elevation guard, no far coast assigned to mountain or unknown elevation",()=>{
  const [loc]=normalize(nested());
  assert.equal(api.tideNearbyLocations([loc],{lat:25.12,lon:121.4,elev:3}).length,1);
  assert.equal(api.tideNearbyLocations([loc],{lat:25.12,lon:121.4,elev:700}).length,0);
  assert.equal(api.tideNearbyLocations([loc],{lat:25.2,lon:121.4,elev:null}).length,0);
  assert.equal(api.tideNearbyLocations([loc],{lat:25.12,lon:121.4,elev:null}).length,1);
  assert.equal(api.tideNearbyLocations([loc],{lat:23,lon:121.4,elev:2}).length,0);
});
test("time proximity is signed difference to documented high/low events, not interpolated height",()=>{
  const [loc]=normalize(nested()),near=api.tideClosestEvent(loc.events,6*60);
  assert.equal(near.diff,14);assert.equal(near.event.kind,"乾潮");
  assert.equal(api.tideClosestEvent([],360),null);
  assert.equal(api.tideClosestEvent(loc.events,NaN),null);
});

test("midnight planning compares absolute dates, never same wall clock on another day",()=>{
  const [loc]=normalize([{...location,Date:"2026-12-19",DateTime:"2026-12-19T23:55:00+08:00",Tide:"乾潮"},
    {...location,Date:"2026-12-20",DateTime:"2026-12-20T06:14:00+08:00",Tide:"滿潮"},
    {...location,Date:"2026-12-21",DateTime:"2026-12-21T00:05:00+08:00",Tide:"滿潮"}]);
  const early=api.tideClosestEventAtDate(loc,day,5,60),late=api.tideClosestEventAtDate(loc,day,1435,60);
  assert.equal(early.diff,-10);assert.equal(early.event.date,"2026-12-19");assert.equal(late.diff,10);assert.equal(late.event.date,"2026-12-21");
  assert.equal(api.tideClosestEventAtDate(loc,"2026-12-22",365,120),null);
  assert.equal(api.tideClosestEventAtDate(loc,"2026-02-30",0),null);assert.equal(api.tideClosestEventAtDate(loc,day,1441),null);
  const ties=api.tideClosestEventAtDate({events:[{...loc.events[2],stamp:loc.events[0].stamp+600000},loc.events[0]]},day,0,10);
  assert.equal(ties.diff,-5);
  const matches=api.tideAstronomyMatches(loc,day,{rise:{min:360},set:null},{rise:{min:5},set:{min:1440}});
  assert.deepEqual(Array.from(matches,x=>x.label),["日出","日落","月出","月落"]);
  assert.equal(matches[0].match.diff,14);assert.equal(matches[1].clock,null);assert.equal(matches[2].match.event.date,"2026-12-19");
  assert.equal(matches[3].clock,"翌日 00:00");assert.equal(matches[3].match.diff,5);
});
