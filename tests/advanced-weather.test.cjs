const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const ctx=vm.createContext({});
vm.runInContext(fs.readFileSync("js/api/forecast-schema.js","utf8")+"\n"+fs.readFileSync("js/photo/advanced-weather.js","utf8")+"\nfunction freshForecast(d,n){return n>=d?._received&&n-d._received<1800000}",ctx);
const now=Date.parse("2026-12-20T16:00:00+08:00");
const fixture=()=>({latitude:25.08,longitude:121.78,utc_offset_seconds:28800,
  hourly:{time:["2026-12-20T16:00","2026-12-20T17:00"],wind_speed_100m:[0,20],wind_direction_100m:[0,360],pressure_msl:[1012,1010],cape:[0,150],total_column_integrated_water_vapour:[28,30],shortwave_radiation:[0,250],boundary_layer_height:[100,300]},
  hourly_units:{wind_speed_100m:"km/h",wind_direction_100m:"°",pressure_msl:"hPa",cape:"J/kg",total_column_integrated_water_vapour:"kg/m²",shortwave_radiation:"W/m²",boundary_layer_height:"m"}});
const norm=x=>ctx.normalizeAdvancedWeather(x,25.08,121.78,now);
test("valid 7 fields, zero remains a real value and selected hour is exact",()=>{
  const data=norm(fixture());assert.equal(data.wind_speed_100m[0],0);assert.equal(data.cape[0],0);
  const row=ctx.advancedWeatherSample(data,"2026-12-20",16*60+59,now);
  assert.equal(row.wind_speed_100m,0);assert.equal(row.boundary_layer_height,100);
  assert.equal(ctx.advancedWeatherSample(data,"2026-12-20",17*60,now).wind_direction_100m,360);
});
test("missing/malformed/unsupported fields are null; no conversion or substitution",()=>{
  const f=fixture();f.hourly_units.wind_speed_100m="m/s";f.hourly.cape=[-1,"100"];f.hourly.boundary_layer_height=[100];delete f.hourly.total_column_integrated_water_vapour;
  const d=norm(f);
  for(const k of ["wind_speed_100m","cape","boundary_layer_height","total_column_integrated_water_vapour"])assert.ok(d[k].every(v=>v===null));
  assert.equal(d.pressure_msl[0],1012);
});
test("invalid timezone, grid, duplicate timestamps and empty values are rejected",()=>{
  for(const mutate of [f=>f.utc_offset_seconds=0,f=>f.latitude=26,f=>f.hourly.time[1]=f.hourly.time[0],f=>f.hourly={time:f.hourly.time}]){
    const f=fixture();mutate(f);assert.throws(()=>norm(f));
  }
});
test("missing date/expired or future data never fall back to another hour",()=>{
  const d=norm(fixture());
  for(const [date,minutes,time] of [["2026-12-21",960,now],["2026-12-20",900,now],["2026-12-20",960,now+1800000],["2026-12-20",960,now-1]])assert.equal(ctx.advancedWeatherSample(d,date,minutes,time),null);
});
