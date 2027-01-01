// Shared by the scheduled exporter and explicit browser refresh. Built-in coordinates only.
function outlookQuery(batch) {
  return "https://api.open-meteo.com/v1/forecast?"+new URLSearchParams({
    latitude:batch.map(s=>s.lat).join(","), longitude:batch.map(s=>s.lon).join(","),
    hourly:"temperature_2m,relative_humidity_2m,dew_point_2m,precipitation_probability,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,wind_speed_10m,wind_direction_10m",
    forecast_days:"7",timezone:"Asia/Taipei",models:"ecmwf_ifs",temperature_unit:"celsius",wind_speed_unit:"kmh"
  });
}

function newOutlook(received=Date.now()) {
  const days=Array.from({length:7},(_,i)=>i).map(n=>new Date(received+28800000+n*86400000).toISOString().slice(0,10));
  return {received,days,points:{}};
}

// A repeated hour is ambiguous even when the first row looks usable.
function outlookHourIndex(rows, stampOf) {
  const index = new Map();
  rows.forEach((row, i) => {
    const stamp = stampOf(row);
    index.set(stamp, index.has(stamp) ? -1 : i);
  });
  return index;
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
    const nights={};
    const hourIndex=outlookHourIndex(hourly.time, stamp=>stamp);
    for(const date of result.days){
      const start=Date.parse(date+"T18:00:00+08:00");
      const samples=[];
      for(let h=0;h<12;h++){
        const stamp=new Date(start+h*3600000+28800000).toISOString().slice(0,16);
        const i=hourIndex.get(stamp);
        const pct=k=>{const v=hourly[k]?.[i];return Number.isFinite(v)&&v>=0&&v<=100?v:null};
        if(i>=0)samples.push({stamp,cloud:pct("cloud_cover"),rain:pct("precipitation_probability")});
      }
      nights[date]=samples;
    }
    result.points[spot.lat+"_"+spot.lon]={elev,periods,nights};
  });
}

function hasOutlookData(result) {
  return Object.values(result.points).some(p=>p.periods.some(e=>e.fire!=null||e.warning));
}

// Normalize both shared snapshots and local refresh results before ranking.
// Zero is a valid score; absent/invalid values must never become zero.
function assessOutlookPeriod(sample,date,now=Date.now()) {
  const unavailable=(reason,min=null)=>({min,fire:null,sea:null,reason});
  if(sample==null)return unavailable("尚無有效預報");
  if(typeof sample!=="object"||Array.isArray(sample))return unavailable("預報資料異常");
  const min=Number.isInteger(sample.min)&&sample.min>=0&&sample.min<=1440?sample.min:null;
  const past=min!==null&&Date.parse(date+"T00:00:00+08:00")+(min+60)*60000<now;
  if(past)return unavailable("時段已過",min);
  if(sample.warning!=null&&typeof sample.warning!=="string")return unavailable("預報資料異常",min);
  if(sample.warning?.trim())return unavailable(sample.warning.trim(),min);
  const validScore=n=>Number.isFinite(n)&&n>=0&&n<=100;
  if(sample.fire==null)return unavailable("逐時資料不足",min);
  if(!validScore(sample.fire)||min===null)return unavailable("預報資料異常",min);
  return {min,fire:sample.fire,sea:validScore(sample.sea)?sample.sea:null,reason:""};
}

// Conservative visual moonlight categories, not a measured sky brightness.
function starMoonImpact(alt,illum){
  if(!Number.isFinite(alt)||!Number.isFinite(illum)||illum<0||illum>100)return null;
  if(alt<0)return "below";
  return illum<=10||alt<=5?"weak":"strong";
}
// Geometric separation only. This does not predict sky brightness.
function starMoonTargetSeparation(moon,target){
  if(!moon||!target||![moon.alt,moon.az,target.alt,target.az].every(Number.isFinite)||
     moon.alt<0||target.alt<0||moon.alt>90||target.alt>90)return null;
  const rad=Math.PI/180;
  const dot=Math.sin(moon.alt*rad)*Math.sin(target.alt*rad)+
    Math.cos(moon.alt*rad)*Math.cos(target.alt*rad)*Math.cos((moon.az-target.az)*rad);
  return Math.acos(Math.max(-1,Math.min(1,dot)))/rad;
}
// Independent observing estimate. Require three consecutive hourly samples
// with complete weather, astronomical darkness and the Moon below horizon.
function assessStarNight(samples,positions,now=-Infinity){
  const windows=[];
  let run=[];
  const finish=()=>{
    if(run.length>=3){
      const cloud=Math.round(run.reduce((a,x)=>a+x.cloud,0)/run.length);
      const rain=Math.max(...run.map(x=>x.rain));
      windows.push({start:run[0].stamp,end:run.at(-1).stamp,cloud,rain,hours:run.length,
        moon:run.some(x=>x.impact==="weak")?"weak":"below"});
    }
    run=[];
  };
  const rows=Array.isArray(samples)?samples:[];
  const hourIndex=outlookHourIndex(rows, s=>s?.stamp);
  for(let s of rows){
    if(hourIndex.get(s?.stamp)===-1){finish();continue}
    // An absent hourly record breaks continuity, including at midnight.
    const ms=typeof s?.stamp==="string"?Date.parse(s.stamp+"+08:00"):NaN;
    if(!Number.isFinite(ms)||ms<now||!Number.isFinite(s.cloud)||s.cloud<0||s.cloud>20||
       !Number.isFinite(s.rain)||s.rain<0||s.rain>20){finish();continue}
    const p=positions(new Date(ms));
    const impact=starMoonImpact(p?.moon,p?.illum);
    if(!Number.isFinite(p?.sun)||p.sun> -18||!impact||impact==="strong"){finish();continue}
    s={...s,impact};
    if(run.length&&ms-Date.parse(run.at(-1).stamp+"+08:00")!==3600000)finish();
    run.push(s);
  }
  finish();
  return windows.sort((a,b)=>b.hours-a.hours||a.cloud-b.cloud||a.rain-b.rain)[0]??null;
}

function freshStarOutlook(data,now=Date.now()){
  return !!data?.points&&Array.isArray(data.days)&&Number.isFinite(data.received)&&now>=data.received&&
    now-data.received<12*3600000&&data.days.includes(new Date(now+28800000).toISOString().slice(0,10));
}

// Prefer the selected night when available, otherwise the next usable night.
function findStarRecommendations(spots,data,selected,now,positions){
  if(!freshStarOutlook(data,now))return [];
  const today=new Date(now+28800000).toISOString().slice(0,10);
  const dates=[...new Set([selected,...data.days.slice().sort()])]
    .filter(d=>typeof d==="string"&&d>=today&&data.days.includes(d));
  for(const date of dates){
    const rows=[];
    for(const spot of spots){
      const point=data.points[spot.lat+"_"+spot.lon];
      const samples=point?.nights?.[date];
      const win=assessStarNight(samples,t=>positions(spot,t),now);
      if(win)rows.push({spot,win,date});
    }
    rows.sort((a,b)=>b.win.hours-a.win.hours||a.win.cloud-b.win.cloud||a.win.rain-b.win.rain);
    if(rows.length)return rows.slice(0,3);
  }
  return [];
}
