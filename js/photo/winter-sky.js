// Galactic equator, J2000 IAU rotation. A band has no single rise/set time.
function winterBandPosition(lat,lon,time,position,julian) {
  const rad=Math.PI/180, cos=Math.cos, sin=Math.sin;
  return [120,135,150,165,180,195,210,225,240].map(l=>{
    const x=cos(l*rad),y=sin(l*rad);
    // Transpose of the equatorial-to-galactic rotation matrix.
    const a=-0.0548755604*x+0.4941094279*y;
    const b=-0.8734370902*x-0.4448296300*y;
    const c=-0.4838350155*x+0.7469822445*y;
    const ra=(Math.atan2(b,a)/rad+360)%360,dec=Math.asin(c)/rad;
    return {...position(ra,dec,lat,lon,julian(time)),longitude:l};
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
function skyQualityKey(lat,lon){return "twss:sky-quality:"+lat.toFixed(3)+","+lon.toFixed(3)}
function parseSkyQuality(value){return /^[1-9]$/.test(String(value))?Number(value):null}
if(typeof module==="object"&&module.exports)module.exports={winterBandPosition,winterBandWindow,winterMonthWindows,skyQualityKey,parseSkyQuality};
