// Shared by the scheduled exporter and explicit browser refresh. Built-in coordinates only.
function outlookQuery(batch) {
  return "https://api.open-meteo.com/v1/forecast?"+new URLSearchParams({
    latitude:batch.map(s=>s.lat).join(","), longitude:batch.map(s=>s.lon).join(","),
    hourly:"temperature_2m,relative_humidity_2m,dew_point_2m,precipitation_probability,cloud_cover_low,cloud_cover_mid,cloud_cover_high,wind_speed_10m,wind_direction_10m",
    forecast_days:"7",timezone:"Asia/Taipei",models:"ecmwf_ifs",temperature_unit:"celsius",wind_speed_unit:"kmh"
  });
}

function newOutlook(received=Date.now()) {
  const days=Array.from({length:7},(_,i)=>i).map(n=>new Date(received+28800000+n*86400000).toISOString().slice(0,10));
  return {received,days,points:{}};
}

function addOutlookBatch(result,batch,data) {
  if(batch.length===1 && data && !Array.isArray(data))data=[data];
  if(!Array.isArray(data)||data.length!==batch.length)throw Error("Unexpected forecast count");
  batch.forEach((spot,i)=>{
    const {hourly,elevation,latitude,longitude,utc_offset_seconds}=data[i];
    if(utc_offset_seconds!==28800||!hourly?.time?.includes(result.days[0]+"T00:00")||
       !(Math.abs(latitude-spot.lat)<.25&&Math.abs(longitude-spot.lon)<.25))throw Error("Unexpected date or grid");
    const elev=spot.elev??(Number.isFinite(elevation)&&elevation>=0&&elevation<4000?elevation:null);
    const periods=result.days.flatMap(date=>["dawn","dusk"].map(period=>{
      const e=evaluateSpotCompare({...spot,elev},hourly,date,period);
      return {min:e.eventMin,fire:e.fireScore,sea:e.seaScore,warning:e.warning||""};
    }));
    result.points[spot.lat+"_"+spot.lon]={elev,periods};
  });
}

function hasOutlookData(result) {
  return Object.values(result.points).some(p=>p.periods.some(e=>e.fire!=null||e.warning));
}
