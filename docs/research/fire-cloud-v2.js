// Experimental only. No DOM, network requests, or changes to V1.
// Scores are heuristic indices, not optical transmission or probabilities.
(function(root) {
  "use strict";
  const distances = [0, 50, 100, 150];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const valid = v => Number.isFinite(v) && v >= 0 && v <= 100;
  function buildAzimuthSamples(lat, lon, az) {
    if (![lat, lon, az].every(Number.isFinite) || Math.abs(lat)>90 || Math.abs(lon)>180)
      throw new RangeError("Invalid coordinates");
    const r=Math.PI/180, p=lat*r, l=lon*r, b=(az%360)*r;
    return distances.map(distanceKm=>{
      const d=distanceKm/6371.0088;
      const q=Math.asin(clamp(Math.sin(p)*Math.cos(d)+Math.cos(p)*Math.sin(d)*Math.cos(b),-1,1));
      const t=l+Math.atan2(Math.sin(b)*Math.sin(d)*Math.cos(p),Math.cos(d)-Math.sin(p)*Math.sin(q));
      const a=Number((q/r).toFixed(2)), o=Number((((t/r+540)%360)-180).toFixed(2));
      return {distanceKm,lat:a,lon:o,key:a+","+o};
    });
  }
  function buildOpenMeteoBatchUrl(samples) {
    if (!Array.isArray(samples) || !samples.length ||
      !samples.every(s=>s && Number.isFinite(s.lat) && Number.isFinite(s.lon) &&
        Math.abs(s.lat)<=90 && Math.abs(s.lon)<=180)) throw new Error("Invalid samples");
    const unique=[...new Map(samples.map(s=>[s.lat+","+s.lon,s])).values()];
    const query=new URLSearchParams({
      latitude:unique.map(s=>s.lat).join(","),longitude:unique.map(s=>s.lon).join(","),
      hourly:"cloud_cover_low,cloud_cover_mid,cloud_cover_high,precipitation_probability,visibility",
      models:"ecmwf_ifs",cell_selection:"nearest",timezone:"Asia/Taipei",forecast_days:"7"
    });
    return {unique,url:"https://api.open-meteo.com/v1/forecast?"+query};
  }
  // Explicit model field mapping is required for multi-model responses.
  // Return only exact hourly samples inside the requested window; no interpolation.
  function selectWindow(hourly,targetMs,fields) {
    if (!Number.isFinite(targetMs) || !Array.isArray(hourly?.time)) return [];
    const seen=new Set(), rows=[];
    for (const [i,stamp] of hourly.time.entries()) {
      if(typeof stamp!=="string" || !/^\d{4}-\d\d-\d\dT\d\d:00$/.test(stamp)) continue;
      const t=Date.parse(stamp+":00+08:00");
      if(!Number.isFinite(t) || new Date(t+28800000).toISOString().slice(0,16)!==stamp ||
          Math.abs(t-targetMs)>3600000) continue;
      if(seen.has(t)) return [];
      seen.add(t);
      const read=(key,max)=>{
        const series=hourly[fields?.[key] ?? key];
        const v=Array.isArray(series)&&series.length===hourly.time.length?series[i]:null;
        return Number.isFinite(v)&&v>=0&&v<=max?v:null;
      };
      rows.push({time:t,low:read("cloud_cover_low",100),mid:read("cloud_cover_mid",100),
        high:read("cloud_cover_high",100),rain:read("precipitation_probability",100),
        visibilityM:read("visibility",200000)});
    }
    return rows.sort((a,b)=>a.time-b.time);
  }
  // samples: [{distanceKm,low,mid,high}], rain in %, visibilityKm in km.
  // Incomplete inputs yield no score. No synthetic values enter rankings.
  function scoreSunsetFireCloudV2({samples=[],rain=null,visibilityKm=null}={}) {
    const missing=[], p=[];
    for(const d of distances) {
      const matches=Array.isArray(samples)?samples.filter(s=>s?.distanceKm===d):[];
      const row=matches.length===1?matches[0]:null;
      const item={};
      for(const k of ["low","mid","high"]) {
        if(!valid(row?.[k])) missing.push(d+"km."+k);
        item[k]=row?.[k];
      }
      p.push(item);
    }
    if(!valid(rain))missing.push("rain");
    if(!Number.isFinite(visibilityKm)||visibilityKm<0||visibilityKm>200)missing.push("visibilityKm");
    if(missing.length)return {score:null,downgraded:true,rankEligible:false,missing};
    const obs=x=>clamp((.78*x.low+.42*x.mid+.08*x.high)/100,0,1);
    const gap=x=>clamp(1-(.7*x.low+.3*x.mid)/100,0,1);
    let transmission=1-(.25*obs(p[1])+.45*obs(p[2])+.30*obs(p[3]));
    const wall=[p[1],p[2]].some(x=>x.low>=85&&x.mid>=70);
    if(wall)transmission*=.25;
    // Directional contrast proxy only, not evidence of a real opening.
    const edge=gap(p[3])-gap(p[2])>=.30?.20:0;
    const horizonGap=clamp(.6*gap(p[2])+.4*gap(p[3])+edge,0,1);
    const gaussian=(x,m,s)=>Math.exp(-.5*((x-m)/s)**2);
    const canvas=gaussian(p[0].high,50,25)*gaussian(p[0].mid,32,20);
    const rainFactor=clamp(1-.65*rain/100,.35,1);
    const visibilityFactor=clamp(visibilityKm/20,.4,1);
    let score=100*(.45*transmission+.30*horizonGap+.25*canvas)*rainFactor*visibilityFactor;
    const caps=[];
    if(transmission<.20){score=Math.min(score,25);caps.push("distant-risk")}
    if(canvas<.20){score=Math.min(score,45);caps.push("weak-canvas")}
    return {score:Math.round(clamp(score,0,100)),downgraded:false,rankEligible:false,
      transmission,horizonGap,canvas,edge,wall,caps,missing:[]};
  }
  // Cache validated batches only. Loader owns network timeout and response validation.
  // Concurrent callers share one promise; errors are never cached.
  function createBatchCache(now=Date.now) {
    const entries=new Map(), pending=new Map(), ttl=30*60000;
    async function get(key,loader) {
      const hit=entries.get(key);
      if(hit && now()>=hit.at && now()-hit.at<ttl) {
        entries.delete(key);entries.set(key,hit);return hit.value;
      }
      entries.delete(key);
      if(pending.has(key))return pending.get(key);
      const work=Promise.resolve().then(loader).then(value=>{
        if(value==null)throw Error("Empty batch");
        entries.set(key,{at:now(),value});
        while(entries.size>100)entries.delete(entries.keys().next().value);
        return value;
      }).finally(()=>pending.delete(key));
      pending.set(key,work);
      return work;
    }
    return {get};
  }
  const api={buildAzimuthSamples,buildOpenMeteoBatchUrl,selectWindow,scoreSunsetFireCloudV2,createBatchCache};
  if(typeof module==="object"&&module.exports)module.exports=api;else root.FireCloudV2=api;
})(globalThis);
