function lensAngles(mm,width,height,portrait=false){
  if(portrait)[width,height]=[height,width];
  const angle=size=>2*Math.atan(size/(2*mm))*DEG;
  return {horizontal:angle(width),vertical:angle(height),ratio:width/height};
}
function cameraLens(){
  const [w,h]=document.getElementById("frame-sensor").value.split(",").map(Number);
  return lensAngles(Number(document.getElementById("focalSelect").value),w,h,document.getElementById("frame-pose").value==="vertical");
}
function sightOffset(body,az,pitch){
  const da=(body.az-az)*RAD,alt=body.alt*RAD,p=pitch*RAD;
  const forward=Math.sin(alt)*Math.sin(p)+Math.cos(alt)*Math.cos(p)*Math.cos(da);
  return {
    angle:Math.acos(Math.max(-1,Math.min(1,forward)))*DEG,
    x:Math.cos(alt)*Math.sin(da)/forward,
    y:(Math.sin(alt)*Math.cos(p)-Math.cos(alt)*Math.sin(p)*Math.cos(da))/forward
  };
}
// Find the closest approach on a Taiwan civil day at minute resolution.
function closestFrame(spot,base,target,position){
  let best=null;
  for(let min=0;min<1440;min++){
    const body=position(spot.lat,spot.lon,new Date(base+min*60000));
    const angle=sightOffset(body,target.az,target.alt).angle;
    if(!best||angle<best.angle)best={min,angle,body};
  }
  return best;
}
