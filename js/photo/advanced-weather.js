// Optional native IFS fields. These remain separate from the core forecast and score.
const ADVANCED_WEATHER_FIELDS={
  wind_speed_100m:["km/h",0,500],
  wind_direction_100m:["°",0,360],
  pressure_msl:["hPa",800,1100],
  cape:["J/kg",0,15000],
  total_column_integrated_water_vapour:["kg/m²",0,150],
  shortwave_radiation:["W/m²",0,1500],
  boundary_layer_height:["m",0,10000]
};
function normalizeAdvancedWeather(json,lat,lon,now=Date.now()){
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(json?.latitude)||!Number.isFinite(json?.longitude)||
    Math.abs(json.latitude-lat)>=.25||Math.abs(json.longitude-lon)>=.25||json.utc_offset_seconds!==28800)throw Error("進階預報網格或時區不符");
  const time=weatherTimeline(json.hourly?.time,168);
  if(!time.some(t=>t.startsWith(new Date(now+28800000).toISOString().slice(0,10)+"T")))throw Error("進階預報缺少台灣今日時段");
  const values={};
  for(const [key,[unit,min,max]] of Object.entries(ADVANCED_WEATHER_FIELDS)){
    const rows=json.hourly[key];
    values[key]=json.hourly_units?.[key]===unit&&Array.isArray(rows)&&rows.length===time.length?
      rows.map(x=>Number.isFinite(x)&&x>=min&&x<=max?x:null):Array(time.length).fill(null);
  }
  if(!Object.values(values).some(rows=>rows.some(x=>x!==null)))throw Error("進階預報沒有有效欄位");
  return {time,...values,_received:now,_requestLat:lat,_requestLon:lon};
}
function advancedWeatherSample(data,date,minutes,now=Date.now()){
  if(!freshForecast(data,now)||!Number.isInteger(minutes)||minutes<0||minutes>=1440)return null;
  const time=date+"T"+String(Math.floor(minutes/60)).padStart(2,"0")+":00";
  const index=data.time.indexOf(time);
  if(index<0)return null;
  const row={time};
  for(const key of Object.keys(ADVANCED_WEATHER_FIELDS))row[key]=data[key][index];
  return row;
}
