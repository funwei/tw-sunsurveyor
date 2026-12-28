function lensAngles(mm,width,height,portrait=false){
  if(portrait)[width,height]=[height,width];
  const angle=size=>2*Math.atan(size/(2*mm))*DEG;
  return {horizontal:angle(width),vertical:angle(height),ratio:width/height};
}
function cameraLens(){
  return lensAngles(Number(document.getElementById("focalSelect").value),36,24);
}
