// CWA F-D0047-095, 72-hour coastal forecast, 3-hour point samples.
// Official product specification: https://opendata.cwa.gov.tw/opendatadoc/Forecast/F-D0047-095_096.pdf
// No interpolation, synthetic tide height, or inference of local shore safety.
const MARINE_DATASET="F-D0047-095";
const MARINE_TTL=6*3600000;
const MARINE_FIELDS=Object.freeze({
  WaveHeight:{key:"height",min:0,max:30},
  WavePeriod:{key:"period",min:0,max:40},
  WaveDirection:{key:"waveDirection",direction:true},
  WindSpeed:{key:"wind",min:0,max:100},
  WindDirection:{key:"windDirection",direction:true}
});
function marineDirection(raw){
  // The product publishes eight directions, not bearings. Preserve the
  // published direction without guessing a degree or reversing the wave.
  if(typeof raw!=="string")return null;
  const s=raw.trim();
  return /^(正?[東南西北]|東北|東南|西北|西南)(風|浪)?$/.test(s)||/^(N|NE|E|SE|S|SW|W|NW)$/.test(s)?s:null;
}
function marineValue(field,raw){
  return field.direction?marineDirection(raw):tideNumber(raw,field.min,field.max);
}
function marineIssue(records,now){
  const raw=tideProp(tideProp(records,"DatasetInfo"),"IssueTime");
  if(raw==null)return {issue:null,valid:true};
  const t=tideTaiwanTime(raw);
  return {issue:t?.stamp??null,valid:!!t&&t.stamp<=now&&now-t.stamp<=2*MARINE_TTL};
}
function normalizeMarineDataset(records,now=Date.now()){
  const meta=marineIssue(records,now);
  if(!meta.valid)return [];
  const groups=tideArray(tideProp(records,"Locations"));
  const locations=new Map(),bad=new Set();
  for(const group of groups){
    for(const loc of tideArray(tideProp(group,"Location"))){
      const name=tideProp(loc,"LocationName"),geocode=tideProp(loc,"Geocode");
      const lat=tideNumber(tideProp(loc,"Latitude"),20,28),lon=tideNumber(tideProp(loc,"Longitude"),115,124);
      if(typeof name!=="string"||!name.trim()||typeof geocode!=="string"||!/^\d{8}$/.test(geocode)||lat===null||lon===null)continue;
      const official=tideArray(tideProp(tideProp(loc,"ParameterSet"),"Parameter")).find(p=>tideProp(p,"ParameterName")==="id");
      const rawId=tideProp(official,"ParameterValue");
      // Some REST encodings omit ParameterSet. A composite key remains a local
      // selection key, not a guessed official representative-point ID.
      const id=typeof rawId==="string"&&/^\d{8}C\d{2}$/.test(rawId)&&rawId.startsWith(geocode)?rawId:geocode+":"+lat+":"+lon;
      if(bad.has(id))continue;
      let entry=locations.get(id);
      if(entry&&(entry.name!==name.trim()||entry.lat!==lat||entry.lon!==lon)){locations.delete(id);bad.add(id);continue}
      if(!entry){entry={id,name:name.trim(),lat,lon,issue:meta.issue,slots:new Map(),conflicts:new Set()};locations.set(id,entry)}
      for(const elem of tideArray(tideProp(loc,"WeatherElement"))){
        for(const t of tideArray(tideProp(elem,"Time"))){
          const when=tideTaiwanTime(tideProp(t,"DataTime"));
          if(!when||when.clock.slice(3)!=="00"||Number(when.clock.slice(0,2))%3!==0||when.stamp%60000!==0||
             when.stamp<now-3*3600000||when.stamp>now+72*3600000)continue;
          const values=tideArray(tideProp(t,"ElementValue"));
          if(values.length!==1)continue;
          for(const [source,field] of Object.entries(MARINE_FIELDS)){
            const v=marineValue(field,tideProp(values[0],source));
            if(v===null)continue;
            const conflict=when.stamp+":"+field.key;
            if(entry.conflicts.has(conflict))continue;
            let row=entry.slots.get(when.stamp);
            if(!row){row={...when};entry.slots.set(when.stamp,row)}
            if(Object.hasOwn(row,field.key)&&row[field.key]!==v){delete row[field.key];entry.conflicts.add(conflict);continue}
            row[field.key]=v;
          }
        }
      }
    }
  }
  return [...locations.values()].map(({id,name,lat,lon,issue,slots})=>({id,name,lat,lon,issue,
    samples:[...slots.values()].filter(row=>Object.values(MARINE_FIELDS).some(f=>Object.hasOwn(row,f.key))).sort((a,b)=>a.stamp-b.stamp)
  })).filter(x=>x.samples.length);
}
function marineCacheFresh(cache,now=Date.now()){
  if(!Number.isFinite(cache?.received)||now<cache.received||now-cache.received>=MARINE_TTL)return false;
  return cache.locations.some(x=>x.issue===null||now>=x.issue&&now-x.issue<=2*MARINE_TTL);
}
function marineSamplesOnDate(location,date,now=Date.now()){
  return (location?.samples||[]).filter(s=>s.date===date&&s.stamp>=now-3*3600000&&s.stamp<=now+72*3600000);
}
function marineNearestSample(samples,date,minutes){
  const target=Date.parse(date+"T00:00:00+08:00")+minutes*60000;
  if(!Number.isFinite(target)||!Number.isFinite(minutes)||minutes<0||minutes>=1440)return null;
  let best=null;
  for(const row of samples){
    const diff=Math.abs(row.stamp-target)/60000;
    if(diff<=90&&(!best||diff<best.diff))best={row,diff};
  }
  return best;
}
function marineText(row,k,unit=""){
  const v=row?.[k];
  return typeof v==="string"&&marineDirection(v)!==null?v:Number.isFinite(v)?v+unit:"—";
}
