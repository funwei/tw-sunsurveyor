const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const api=vm.runInNewContext(["js/photo/tide.js","js/photo/marine.js"].map(p=>fs.readFileSync(p,"utf8")).join("\n")+";({normalizeMarineDataset,marineSamplesOnDate,marineNearestSample,marineCacheFresh,marineText,tideNearbyLocations})");
const now=Date.parse("2026-12-20T05:30:00+08:00"),stamp="2026-12-20T06:00:00+08:00",date="2026-12-20";
const el=(key,value,time=stamp)=>({Time:[{DataTime:time,ElementValue:[{[key]:value}]}]});
const location=()=>({LocationName:"測試沿海",Geocode:"65000010",Latitude:"25.1",Longitude:"121.4",ParameterSet:{Parameter:[{ParameterName:"id",ParameterValue:"65000010C01"}]},WeatherElement:[el("WaveHeight","1.8"),el("WavePeriod","9"),el("WaveDirection","東北"),el("WindSpeed",0),el("WindDirection","北")]});
const rec=(locs=[location()],issued="2026-12-20T05:00:00+08:00")=>({DatasetInfo:issued==null?{}:{IssueTime:issued},Locations:[{Location:locs}]});
test("documented coastal sample: valid 3-hour timestamp, metres, seconds, m/s, original direction and zero",()=>{
  const loc=api.normalizeMarineDataset(rec(),now)[0],row=loc.samples[0];
  assert.equal(loc.id,"65000010C01");assert.equal(row.clock,"06:00");
  assert.equal(api.marineText(row,"height"," m"),"1.8 m");
  assert.equal(api.marineText(row,"period"," 秒"),"9 秒");
  assert.equal(api.marineText(row,"wind"," m/s"),"0 m/s");
  assert.equal(api.marineText(row,"waveDirection"),"東北");
  assert.equal(api.marineText(row,"windDirection"),"北");
  // Numeric direction is not a documented eight-sector direction here.
  assert.equal(api.marineText({waveDirection:"45"},"waveDirection"),"—");
});
test("malformed values, duplicate conflict and bad timestamp are never coerced into zero",()=>{
  const loc=location();
  loc.WeatherElement.push(el("WaveHeight",2.5),el("WavePeriod",99),el("WaveDirection",45),el("WindSpeed","-999"),el("WaveHeight",29,"2026-12-20T07:00:00+08:00"),el("WaveHeight",21,"2026-12-20T06:00:00Z"),el("WaveHeight",10,"2026-12-31T06:00:00+08:00"));
  const [x]=api.normalizeMarineDataset(rec([loc]),now);
  assert.equal(x.samples.length,1);assert.equal(api.marineText(x.samples[0],"height"," m"),"—");
  assert.equal(api.marineText(x.samples[0],"wind"," m/s"),"0 m/s");
  assert.equal(api.marineText(x.samples[0],"period"," 秒"),"9 秒");
});
test("forecast publication age, missing issue time, six-hour request cache, and date coverage are separate",()=>{
  for(const bad of ["2026-12-20T06:00:00+08:00","2026-12-19T16:00:00+08:00","bad"]){assert.equal(api.normalizeMarineDataset(rec([location()],bad),now).length,0)}
  const locs=api.normalizeMarineDataset(rec([location()],null),now);
  assert.equal(locs[0].issue,null);
  assert.equal(api.marineCacheFresh({received:now,locations:locs},now),true);
  assert.equal(api.marineCacheFresh({received:now,locations:locs},now+21600000),false);
  const samples=api.marineSamplesOnDate(locs[0],date,now);
  assert.equal(api.marineNearestSample(samples,date,450).diff,90);
  assert.equal(api.marineNearestSample(samples,date,451),null);
  assert.equal(api.marineSamplesOnDate(locs[0],"2026-12-21",now).length,0);
  assert.equal(api.marineSamplesOnDate(locs[0],date,now+4*3600000).length,0);
});
test("coastal representative distance/elevation and conflicting coordinate guards",()=>{
  const locs=api.normalizeMarineDataset(rec(),now),p={lat:25.1,lon:121.4,elev:5};
  assert.equal(api.tideNearbyLocations(locs,p).length,1);
  assert.equal(api.tideNearbyLocations(locs,{...p,elev:500}).length,0);
  assert.equal(api.tideNearbyLocations(locs,{...p,lat:26}).length,0);
  const bad=location();bad.Latitude="25.4";
  assert.equal(api.normalizeMarineDataset(rec([location(),bad]),now).length,0);
  const unknown=location();unknown.Geocode=65000010;
  assert.equal(api.normalizeMarineDataset(rec([unknown]),now).length,0);
});
