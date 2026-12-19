const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const ctx=vm.createContext({});
vm.runInContext(fs.readFileSync("js/api/cwa.js","utf8"),ctx);
const now=Date.parse("2026-12-19T10:30:00+08:00");
const fixture=(patch={})=>({
  StationName:"測試站",StationId:"C0TEST",
  GeoInfo:{StationAltitude:"850",Coordinates:[
    {CoordinateName:"TWD67",StationLatitude:25,StationLongitude:121},
    {CoordinateName:"WGS84",StationLatitude:"25.1",StationLongitude:"121.5"}]},
  ObsTime:{DateTime:"2026-12-19T10:20:00+08:00"},
  WeatherElement:{AirTemperature:"14.5",RelativeHumidity:"90",WindSpeed:"2",WindDirection:0,Weather:"霧",VisibilityDescription:"1公里",Now:{Precipitation:"T"}},
  ...patch
});
const norm=(s,d="O-A0001-001")=>ctx.normalizeCwaStationObservation(s,d,now);
const fulfilled=value=>({status:"fulfilled",value});
test("strict numeric reading preserves zero and rejects malformed or missing observations",()=>{
  const a=norm(fixture());assert.equal(a.GeoInfo.Coordinates[0].StationLatitude,25.1);
  assert.equal(a.GeoInfo.StationAltitude,850);assert.equal(a.WeatherElement.RelativeHumidity,90);
  assert.equal(a.WeatherElement.WindDirection,0);assert.equal(a.WeatherElement.Now.Precipitation,"T");
  for(const v of [null,""," ","80abc","-99","-999",false,101,-1,Infinity]){
    const s=fixture();s.WeatherElement.RelativeHumidity=v;
    assert.equal(norm(s).WeatherElement.RelativeHumidity,null,String(v));
  }
  const s=fixture();s.WeatherElement.AirTemperature="-3.2";s.WeatherElement.Now.Precipitation=0;
  assert.equal(norm(s).WeatherElement.AirTemperature,-3.2);assert.equal(norm(s).WeatherElement.Now.Precipitation,0);
});
test("only WGS84 and complete coordinates may enter station candidates",()=>{
  for(const bad of [null,{},[],fixture({StationName:""}),fixture({GeoInfo:{Coordinates:[null]}}),fixture({GeoInfo:{Coordinates:[{CoordinateName:"TWD67",StationLatitude:25,StationLongitude:121}]}})]){
    assert.equal(norm(bad),null);
  }
  const s=fixture();s.GeoInfo.Coordinates[1].StationLatitude="25foo";assert.equal(norm(s),null);
});
test("age distinguishes fresh delayed expired future and unknown observation",()=>{
  const a=norm(fixture());assert.match(ctx.cwaObservationAgeText(a,now),/距今 10 分鐘$/);
  assert.match(ctx.cwaObservationAgeText(a,now+21*60000),/觀測延遲/);
  assert.match(ctx.cwaObservationAgeText(a,now+51*60000),/觀測過期/);
  for(const dateTime of ["","not a date","2026-12-19T11:00:00+08:00",null]){
    const st=norm(fixture({ObsTime:{DateTime:dateTime}}));
    assert.equal(st._obsMs,null);assert.equal(st.ObsTime.DateTime,null);assert.match(ctx.cwaObservationAgeText(st,now),/待確認/);
  }
});
test("dedup by station ID, prefer newest and A0003 for equal time, no mixing readings",()=>{
  const a=fixture(),b=fixture({WeatherElement:{RelativeHumidity:20,VisibilityDescription:"20公里"}});
  let rows=ctx.combineCwaStationReports([fulfilled([a]),fulfilled([b])],now);
  assert.equal(rows.length,1);assert.equal(rows[0]._dataset,"O-A0003-001");assert.equal(rows[0].WeatherElement.RelativeHumidity,20);assert.equal(rows[0].WeatherElement.AirTemperature,null);
  b.ObsTime.DateTime="2026-12-19T10:00:00+08:00";
  rows=ctx.combineCwaStationReports([fulfilled([a]),fulfilled([b])],now);
  assert.equal(rows[0]._dataset,"O-A0001-001");assert.equal(rows[0].WeatherElement.RelativeHumidity,90);
  assert.equal(ctx.combineCwaStationReports([{status:"rejected"},fulfilled([null,b])],now).length,1);
});
test("unknown IDs never become a verified code; duplicate unverified display rows are collapsed",()=>{
  const a=fixture({StationId:undefined}),b=fixture({StationId:undefined});
  const rows=ctx.combineCwaStationReports([fulfilled([a]),fulfilled([b])],now);
  assert.equal(rows.length,1);assert.equal(rows[0].StationId,null);
});
