// Open-Meteo response validation, shared by spot, light path and compare.
// Preserve missing readings as null; never coerce strings or infer zero.
const FORECAST_FIELDS={
  temperature_2m:["°C",-100,70],relative_humidity_2m:["%",0,100],dew_point_2m:["°C",-100,70],
  precipitation_probability:["%",0,100],cloud_cover:["%",0,100],cloud_cover_low:["%",0,100],
  cloud_cover_mid:["%",0,100],cloud_cover_high:["%",0,100],visibility:["m",0,200000],
  wind_speed_10m:["km/h",0,500],wind_direction_10m:["°",0,360],weather_code:["wmo code",0,99],
  wind_gusts_10m:["km/h",0,500],precipitation:["mm",0,3000]
};
const FORECAST_WMO_CODES=new Set([0,1,2,3,45,48,51,53,55,56,57,61,63,65,66,67,71,73,75,77,80,81,82,85,86,95,96,99]);
function forecastValue(key,value){
  const f=FORECAST_FIELDS[key];
  return f&&Number.isFinite(value)&&value>=f[1]&&value<=f[2]&&(key!=="weather_code"||FORECAST_WMO_CODES.has(value))?value:null;
}
function weatherLocalStamp(s,daily=false){
  if(typeof s!=="string"||!(daily?/^\d{4}-\d\d-\d\d$/:/^\d{4}-\d\d-\d\dT\d\d:00$/).test(s))return null;
  const iso=daily?s+"T00:00":s,t=Date.parse(iso+":00Z");
  return Number.isFinite(t)&&new Date(t).toISOString().slice(0,16)===iso?t:null;
}
function weatherTimeline(times,max,daily=false){
  if(!Array.isArray(times)||!times.length||times.length>max)throw Error("預報時序異常");
  let previous=-Infinity;
  for(const s of times){
    const t=weatherLocalStamp(s,daily);
    if(t===null||t<=previous)throw Error("預報時序異常");
    previous=t;
  }
  return times.slice();
}
function forecastUnitMatches(key,unit){
  return typeof unit==="string"&&(key==="weather_code"?unit.toLowerCase()===FORECAST_FIELDS[key][0]:unit===FORECAST_FIELDS[key][0]);
}
function forecastSeries(hourly,units,requireUnits){
  const time=weatherTimeline(hourly?.time,168);
  const result={time};
  for(const key of Object.keys(FORECAST_FIELDS)){
    const series=hourly[key],unitOk=!requireUnits||forecastUnitMatches(key,units?.[key]);
    result[key]=unitOk&&Array.isArray(series)&&series.length===time.length?series.map(v=>forecastValue(key,v)):Array(time.length).fill(null);
  }
  if(!Object.keys(FORECAST_FIELDS).some(k=>result[k].some(v=>v!==null)))throw Error("預報沒有可用數值");
  return result;
}
function normalizedDaily(daily,units){
  if(!forecastUnitMatches("weather_code",units?.weather_code))return null;
  try{
    const time=weatherTimeline(daily?.time,7,true);
    if(!Array.isArray(daily.weather_code)||daily.weather_code.length!==time.length)return null;
    return {time,weather_code:daily.weather_code.map(v=>forecastValue("weather_code",v))};
  }catch{return null}
}
// IFS calendar coverage requires at least one validated reading for the local day.
function hasUsableIfsDay(w,now=Date.now()){
  const day=new Date(now+28800000).toISOString().slice(0,10);
  return Array.isArray(w?.time)&&w.time.some((t,i)=>typeof t==="string"&&t.startsWith(day+"T")&&
    Object.keys(FORECAST_FIELDS).some(k=>forecastValue(k,w[k]?.[i])!==null));
}
function normalizeOpenMeteo(json,lat,lon,now=Date.now(),model="ECMWF IFS"){
  // Same conservative grid threshold as the existing scheduled outlook.
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(json?.latitude)||!Number.isFinite(json?.longitude)||
    Math.abs(json.latitude-lat)>=.25||Math.abs(json.longitude-lon)>=.25||json.utc_offset_seconds!==28800)throw Error("Open-Meteo 網格或時區不符");
  const w=forecastSeries(json.hourly,json.hourly_units,true);
  if(!hasUsableIfsDay(w,now))throw Error("Open-Meteo 未包含台灣今日有效預報");
  return {...w,_source:model==="NOAA GFS"?"Open-Meteo GFS":"Open-Meteo",_model:model,_received:now,_forecastSchema:1,_requestLat:lat,_requestLon:lon,
    _gridLatitude:json.latitude,_gridLongitude:json.longitude,_daily:normalizedDaily(json.daily,json.daily_units)};
}
// MET may begin at the next forecast hour or use sparse native time steps.
// A fresh receipt alone cannot make past-only or distant-future data usable.
function hasRecentMetForecast(times,now=Date.now()){
  const hour=Math.floor((now+28800000)/3600000)*3600000;
  return Array.isArray(times)&&times.some(t=>{
    const stamp=weatherLocalStamp(t);
    return stamp!==null&&stamp>=hour&&stamp<=hour+24*3600000;
  });
}
function validStoredWeather(key,w,now=Date.now()){
  if(w?._forecastSchema!==1||!freshForecast(w,now)||!Number.isFinite(w._requestLat)||!Number.isFinite(w._requestLon)||
    key!==weatherPointKey(w._requestLat,w._requestLon)||!["Open-Meteo","Open-Meteo GFS","MET Norway"].includes(w._source))return false;
  try{
    const normalized=forecastSeries(w,null,false);
    if(w._source==="MET Norway"&&!hasRecentMetForecast(normalized.time,now))return false;
    // No previously malformed or unprojected cache values may be restored.
    return Object.keys(FORECAST_FIELDS).every(k=>Array.isArray(w[k])&&w[k].length===normalized[k].length&&w[k].every((v,i)=>v===normalized[k][i]));
  }catch{return false}
}
