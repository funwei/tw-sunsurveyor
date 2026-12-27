// Galactic equator, J2000 IAU rotation. A band has no single rise/set time.
// IAU 1976 precession from J2000 to the observation equinox.
function winterPrecess(ra,dec,jd){
  const t=(jd-2451545)/36525,as=Math.PI/(180*3600),r=Math.PI/180;
  const zeta=(2306.2181*t+0.30188*t*t+0.017998*t*t*t)*as;
  const z=(2306.2181*t+1.09468*t*t+0.018203*t*t*t)*as;
  const theta=(2004.3109*t-0.42665*t*t-0.041833*t*t*t)*as;
  const a=ra*r+zeta,d=dec*r;
  const A=Math.cos(d)*Math.sin(a);
  const B=Math.cos(theta)*Math.cos(d)*Math.cos(a)-Math.sin(theta)*Math.sin(d);
  const C=Math.sin(theta)*Math.cos(d)*Math.cos(a)+Math.cos(theta)*Math.sin(d);
  return {ra:(Math.atan2(A,B)/r+z/r+360)%360,dec:Math.asin(Math.max(-1,Math.min(1,C)))/r};
}
function winterBandPosition(lat,lon,time,position,julian) {
  const rad=Math.PI/180, cos=Math.cos, sin=Math.sin;
  return [120,135,150,165,180,195,210,225,240].map(l=>{
    const x=cos(l*rad),y=sin(l*rad);
    // Transpose of the equatorial-to-galactic rotation matrix.
    const a=-0.0548755604*x+0.4941094279*y;
    const b=-0.8734370902*x-0.4448296300*y;
    const c=-0.4838350155*x+0.7469822445*y;
    const jd=julian(time),eq=winterPrecess((Math.atan2(b,a)/rad+360)%360,Math.asin(c)/rad,jd);
    return {...position(eq.ra,eq.dec,lat,lon,jd),longitude:l};
  });
}
function winterBandWindow(lat,lon,time,positions) {
  const {sun,moon,band}=positions(lat,lon,time);
  if(!Number.isFinite(sun)||!Number.isFinite(moon)||sun>-18||moon>-1||!Array.isArray(band))return null;
  // Require three adjacent samples above 20 degrees for a useful stretch.
  let best=[],run=[];
  for(const p of band){
    if(Number.isFinite(p?.alt)&&Number.isFinite(p?.az)&&p.alt>=20){run.push(p);if(run.length>best.length)best=run.slice()}
    else run=[];
  }
  if(best.length<3)return null;
  return {representative:best[Math.floor(best.length/2)],count:best.length};
}
function winterMonthWindows(lat,lon,month,positions){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return [];
  const [y,m]=month.split("-").map(Number);
  if(y<1900||y>2100)return [];
  const days=new Date(Date.UTC(y,m,0)).getUTCDate(),rows=[];
  for(let d=1;d<=days;d++){
    const date=month+"-"+String(d).padStart(2,"0"),base=Date.parse(date+"T00:00:00+08:00");
    let start=null,last=null,windows=[];
    for(let min=0;min<=1440;min+=10){
      const hit=min<1440&&winterBandWindow(lat,lon,new Date(base+min*60000),positions);
      if(hit){if(start===null)start=min;last=min}
      if(!hit&&start!==null){
        if(last-start>=10)windows.push({start,end:last});
        start=null;last=null;
      }
    }
    if(windows.length)rows.push({date,windows});
  }
  return rows;
}
// Calendar rows use Taiwan civil dates and minutes since midnight.
function futureSkyRows(rows,now=Date.now()){
  return rows.map(row=>{
    const base=Date.parse(row.date+"T00:00:00+08:00");
    if(!Number.isFinite(base))return null;
    const earliest=Math.max(0,Math.ceil((now-base)/60000));
    const windows=row.windows.filter(w=>w.end>earliest).map(w=>({...w,start:Math.max(w.start,earliest)}));
    return windows.length?{...row,windows}:null;
  }).filter(Boolean);
}
function skyMapUrl(lat,lon){
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return null;
  const url=new URL("https://www.lightpollutionmap.info/");
  const state="eyJiYXNlbWFwIjoiTGF5ZXJCaW5nUm9hZCIsIm92ZXJsYXkiOiJzYl8yMDI1Iiwib3ZlcmxheWNvbG9yIjpmYWxzZSwib3ZlcmxheW9wYWNpdHkiOiI2MCIsImZlYXR1cmVzb3BhY2l0eSI6Ijg1In0=";
  url.hash="zoom=10.00&lat="+lat.toFixed(4)+"&lon="+lon.toFixed(4)+"&state="+state;
  return url.href;
}
function skyQualityKey(lat,lon){return "twss:sky-quality:"+lat.toFixed(3)+","+lon.toFixed(3)}
function parseSkyQuality(value){return /^[1-9]$/.test(String(value))?Number(value):null}
if(typeof module==="object"&&module.exports)module.exports={futureSkyRows,winterPrecess,winterBandPosition,winterBandWindow,winterMonthWindows,skyMapUrl,skyQualityKey,parseSkyQuality};
