// Taiwan civil evening is associated with its following morning.
// Positions are geometric estimates supplied by the existing astronomy engine.
function astroNightIntervals(start,end,condition,step=300000){
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return [];
  const out=[];let t=start,inside=condition(t),open=inside?start:null;
  while(t<end){
    const next=Math.min(end,t+step),state=condition(next);
    if(state!==inside){
      let lo=t,hi=next;
      while(hi-lo>1000){const mid=(lo+hi)/2;if(condition(mid)===inside)lo=mid;else hi=mid}
      const edge=(lo+hi)/2;
      if(state)open=edge;else{if(open!==null&&edge>open)out.push({start:open,end:edge});open=null}
      inside=state;
    }
    t=next;
  }
  if(inside&&open!==null&&end>open)out.push({start:open,end});
  return out;
}
function astroNightLocalStamp(ms){
  return new Date(Math.round(ms/60000)*60000+28800000).toISOString().slice(0,16);
}
function astroNightDay(date,positions){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
  const start=Date.parse(date+"T12:00:00+08:00");
  if(!Number.isFinite(start)||astroNightLocalStamp(start).slice(0,10)!==date)return null;
  const end=start+86400000,cache=new Map();
  const at=t=>{if(!cache.has(t))cache.set(t,positions(new Date(t)));return cache.get(t)};
  const dark=t=>{const p=at(t);return Number.isFinite(p?.sun)&&Number.isFinite(p?.moon)&&p.sun<=-18&&p.moon<0};
  const target=(key,limit)=>t=>{const p=at(t);return dark(t)&&Number.isFinite(p[key])&&p[key]>=limit};
  const format=w=>({start:astroNightLocalStamp(w.start),end:astroNightLocalStamp(w.end),
    minutes:Math.max(0,Math.round(w.end/60000)-Math.round(w.start/60000))});
  // Find Sun and Moon crossings separately before intersecting. A short
  // overlap near dawn can fall entirely between two five-minute samples.
  const sunN=astroNightIntervals(start,end,t=>Number.isFinite(at(t)?.sun)&&at(t).sun<=-18);
  const moonN=astroNightIntervals(start,end,t=>Number.isFinite(at(t)?.moon)&&at(t).moon<0);
  const overlap=[];
  for(const a of sunN)for(const b of moonN){
    const l=Math.max(a.start,b.start),r=Math.min(a.end,b.end);
    if(r>l)overlap.push({start:l,end:r});
  }
  const formatAll=ws=>ws.map(format).filter(w=>w.minutes>0);
  const targetWindows=(key,limit)=>overlap.flatMap(w=>astroNightIntervals(w.start,w.end,target(key,limit))).map(w=>{
    let best=w.start;
    for(let t=w.start;t<=w.end;t+=300000)if(at(t)[key]>at(best)[key])best=t;
    if(at(w.end)[key]>at(best)[key])best=w.end;
    let lo=Math.max(w.start,best-300000),hi=Math.min(w.end,best+300000);
    for(let i=0;i<20;i++){
      const a=lo+(hi-lo)/3,b=hi-(hi-lo)/3;
      if(at(a)[key]>at(b)[key])hi=b;else lo=a;
    }
    const t=(lo+hi)/2,p=at(t),result=format(w);
    return {...result,peakTime:astroNightLocalStamp(t),peakAltitude:Number.isFinite(p[key])?Math.round(p[key]*10)/10:null,
      peakAzimuth:Number.isFinite(p[key+"Az"])?Math.round(p[key+"Az"])%360:null};
  }).filter(w=>w.minutes>0);
  const darkWindows=formatAll(overlap);
  return {date,darkWindows,totalDarkMinutes:darkWindows.reduce((s,w)=>s+w.minutes,0),
    coreWindows:targetWindows("core",10),winterWindows:targetWindows("winter",20)};
}
function astroNightMonth(month,positions){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return [];
  const [y,m]=month.split("-").map(Number);
  if(y<1900||y>2100)return [];
  const days=new Date(Date.UTC(y,m,0)).getUTCDate();
  return Array.from({length:days},(_,i)=>astroNightDay(month+"-"+String(i+1).padStart(2,"0"),positions)).filter(Boolean);
}
// Astronomy Engine supplies topocentric Sun/Moon coordinates without refraction.
// Fixed galactic directions are rotated from J2000 to the true equator of date.
function astroNightEnginePositions(A,lat,lon){
  if(!A||![lat,lon].every(Number.isFinite)||Math.abs(lat)>90||Math.abs(lon)>180)return null;
  const observer=new A.Observer(lat,lon,0),rad=Math.PI/180;
  const vectors=[[266.4168,-29.0078]].map(([ra,dec])=>[
    Math.cos(dec*rad)*Math.cos(ra*rad),Math.cos(dec*rad)*Math.sin(ra*rad),Math.sin(dec*rad)]);
  for(const l of [120,135,150,165,180,195,210,225,240]){
    const x=Math.cos(l*rad),y=Math.sin(l*rad);
    vectors.push([-0.0548755604*x+0.4941094279*y,-0.8734370902*x-0.4448296300*y,-0.4838350155*x+0.7469822445*y]);
  }
  return t=>{
    const horizontal=body=>{
      const q=A.Equator(body,t,observer,true,true);
      return A.Horizon(t,observer,q.ra,q.dec,null).altitude;
    };
    const sun=horizontal(A.Body.Sun);
    const moon=horizontal(A.Body.Moon);
    if(sun>-18||moon>=0)return {sun,moon,core:null,winter:null};
    const rotation=A.Rotation_EQJ_EQD(t),time=new A.AstroTime(t);
    const horiz=vectors.map(([x,y,z])=>{
      const q=A.EquatorFromVector(A.RotateVector(rotation,new A.Vector(x,y,z,time)));
      return A.Horizon(t,observer,q.ra,q.dec,null);
    });
    let winter=-90,center=1;
    for(let i=1;i+2<horiz.length;i++){
      const low=Math.min(horiz[i].altitude,horiz[i+1].altitude,horiz[i+2].altitude);
      if(low>winter){winter=low;center=i+1}
    }
    return {sun,moon,core:horiz[0].altitude,coreAz:horiz[0].azimuth,winter,winterAz:horiz[center].azimuth};
  };
}
// Use only an already-fetched, fresh same-point forecast. No network requests.
function astroNightWeather(w,windows,lat,lon,now,isFresh){
  if(!w||w._requestLat!==lat||w._requestLon!==lon||!isFresh(w,now)||!Array.isArray(w.time))return null;
  // Require every future whole-hour sample within the requested windows,
  // including the following civil day. Partial coverage can hide a cloudy hour.
  const ranges=windows.map(x=>[Date.parse(x.start+":00+08:00"),Date.parse(x.end+":00+08:00")]);
  if(ranges.some(([a,b])=>!Number.isFinite(a)||!Number.isFinite(b)||b<=a))return null;
  const indices=new Map(w.time.map((stamp,i)=>[stamp,i]));
  const hours=new Set();
  for(const [start,end] of ranges){
    for(let t=Math.ceil(Math.max(start,now)/3600000)*3600000;t<end;t+=3600000)hours.add(t);
  }
  const rows=[];
  for(const t of hours){
    const stamp=new Date(t+28800000).toISOString().slice(0,16),i=indices.get(stamp);
    if(i===undefined)return null;
    const values=["cloud_cover_low","cloud_cover_mid","cloud_cover_high","precipitation_probability"].map(k=>w[k]?.[i]);
    if(!values.every(v=>Number.isFinite(v)&&v>=0&&v<=100))return null;
    rows.push({low:values[0],mid:values[1],high:values[2],rain:values[3]});
  }
  if(!rows.length)return null;
  return {hours:rows.length,low:Math.max(...rows.map(r=>r.low)),mid:Math.max(...rows.map(r=>r.mid)),
    high:Math.max(...rows.map(r=>r.high)),rain:Math.max(...rows.map(r=>r.rain))};
}
if(typeof module==="object"&&module.exports)module.exports={astroNightIntervals,astroNightLocalStamp,astroNightDay,astroNightMonth,astroNightEnginePositions,astroNightWeather};
