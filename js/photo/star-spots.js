// Candidate locations only. Weather and sky brightness are not verified here.
function starSpotCandidates(spots,origin,limit=5){
  const valid=p=>p&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
  if(!Array.isArray(spots)||!valid(origin))return [];
  const rad=Math.PI/180;
  const distance=p=>{
    const a=Math.sin((p.lat-origin.lat)*rad/2)**2+Math.cos(origin.lat*rad)*Math.cos(p.lat*rad)*Math.sin((p.lon-origin.lon)*rad/2)**2;
    return 12742*Math.asin(Math.sqrt(Math.min(1,Math.max(0,a))));
  };
  return spots.filter(p=>valid(p)&&typeof p.name==="string"&&/銀河|星空|觀星/.test(p.name))
    .map(p=>({spot:p,km:distance(p)})).sort((a,b)=>a.km-b.km).slice(0,limit);
}
if(typeof module==="object"&&module.exports)module.exports={starSpotCandidates};
