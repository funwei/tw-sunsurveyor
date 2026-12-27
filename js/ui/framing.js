(() => {
  const box=rd("frame"), el=k=>rd("frame-"+k);
  const lens=rd("focalSelect"), azimuth=rd("camAzSlider"), time=el("time");
  const names=["太陽","月亮","銀心","目標"], colors=["#ffbe5b","#a6d9ff","#deaaff","#68f5bd"];
  for(const option of lens.options)el("mm").add(new Option(option.value+" mm",option.value));
  let az=0,pitch=0,date,job=0,aimIndex=null;
  function target(){
    if(!hasTarget||!Number.isFinite(targetElev)||!Number.isFinite(planner.spot.elev)||!el("height").checkValidity())return;
    const s=planner.spot;
    const t=computeGeodesicMetrics(s.lat,s.lon,s.elev,targetLat,targetLon,targetElev+Number(el("height").value));
    if(t.distKm<.001)return;
    return {az:t.az,alt:rd("chkRefraction").checked?t.refractedDeg:t.angleDeg};
  }
  const midnight=()=>Date.parse(date+"T00:00:00+08:00");
  function bodies(){
    const {lat,lon}=planner.spot, now=new Date(midnight()+Number(time.value)*60000);
    return [getSunPosition,getMoonPosition,getGalacticCenterPosition].map(fn=>fn(lat,lon,now)).concat(target());
  }
  function draw(){
    const data=bodies(), f=cameraLens(), min=Number(time.value);
    const canvas=el("screen"),ctx=canvas.getContext("2d");
    const w=canvas.width=900,h=canvas.height=Math.round(w/f.ratio);
    const scale=w/(2*Math.tan(f.horizontal*RAD/2));
    const grad=ctx.createLinearGradient(0,0,0,h);
    grad.addColorStop(0,"#081529");grad.addColorStop(1,"#305068");
    ctx.fillStyle=grad;ctx.fillRect(0,0,w,h);
    const horizon=h/2+scale*Math.tan(pitch*RAD);
    ctx.fillStyle="#122e33";
    if(horizon<h)ctx.fillRect(0,horizon,w,h-horizon);
    ctx.strokeStyle="#d0eaff60";ctx.lineWidth=2;
    for(const i of [1,2]){
      ctx.beginPath();ctx.moveTo(i*w/3,0);ctx.lineTo(i*w/3,h);ctx.moveTo(0,i*h/3);ctx.lineTo(w,i*h/3);ctx.stroke();
    }
    ctx.strokeStyle="#fff";ctx.strokeRect(w/2-9,h/2-9,18,18);
    const lines=[];
    data.forEach((b,i)=>{
      if(!b)return;
      const offset=sightOffset(b,az,pitch);
      const x=w/2+scale*offset.x,y=h/2-scale*offset.y;
      const below=i<3&&b.alt<0;
      const inside=offset.angle<90&&x>=0&&x<=w&&y>=0&&y<=h;
      lines.push(names[i]+" "+b.az.toFixed(1)+"° / "+b.alt.toFixed(1)+"°"+(below?" 地平線下":inside?" 框內":""));
      if(!inside)return;
      ctx.fillStyle=ctx.strokeStyle=below?"#a4b4bb":colors[i];ctx.lineWidth=5;
      ctx.beginPath();ctx.arc(x,y,i<2?Math.max(4,scale*Math.tan(.26*RAD)):15,0,Math.PI*2);
      if(i<2&&!below)ctx.fill();else ctx.stroke();
      ctx.font="bold 38px system-ui";
      ctx.fillText(names[i],Math.max(8,Math.min(w-90,x+16)),Math.max(42,Math.min(h-10,y-20+i*42)));
    });
    el("title").textContent=date+"　"+fmtMinToHHMM(min)+" · "+planner.spot.label;
    el("read").textContent="視角 "+f.horizontal.toFixed(1)+"° × "+f.vertical.toFixed(1)+"° ｜ 朝向 "+az.toFixed(1)+"° · 仰角 "+pitch.toFixed(1)+"°";
    const focus=aimIndex===null?null:data[aimIndex];
    const signed=n=>(n>=0?"+":"")+n.toFixed(1)+"°";
    const delta=focus?" · 對準差 方位 "+signed(((focus.az-az+540)%360)-180)+" / 仰角 "+signed(focus.alt-pitch):"";
    el("info").textContent=lines.join("　")+delta;
    el("aim").lastElementChild.disabled=!data[3];
    el("find").disabled=!data[3];
    if(!data[3])el("info").textContent+="　請指定目標並確認兩點海拔及加高值。";
  }
  function aim(i){
    const body=bodies()[i];if(!body)return;
    aimIndex=i;az=body.az;pitch=body.alt;draw();
  }
  function clear(){job++;el("results").replaceChildren()}
  document.querySelectorAll(".frame-open").forEach(btn=>btn.onclick=()=>{
    clear();az=Number(azimuth.value);pitch=0;date=planner.date;time.value=planner.minutes;
    el("mm").value=lens.value;el("height").value=0;
    box.showModal();draw();
  });
  box.onclose=clear;
  el("close").onclick=()=>{
    azimuth.value=Math.round(az)%360;
    planner.selectTime(date,Number(time.value));box.close();onDateChanged();onAzimuthCommit();
  };
  el("close").textContent="套用並關閉";
  box.oncancel=e=>{e.preventDefault();el("close").click()};
  el("mm").onchange=()=>{lens.value=el("mm").value;draw()};
  el("sensor").onchange=el("pose").onchange=time.oninput=draw;
  el("height").oninput=el("limit").onchange=()=>{clear();draw()};
  [...el("aim").children].forEach((b,i)=>b.onclick=()=>aim(i));
  function step(n){
    const m=Number(time.value)+n;
    if(m<0||m>=1440){date=new Date(midnight()+m*60000+28800000).toISOString().slice(0,10);clear()}
    time.value=(m+1440)%1440;draw();
  }
  el("prev").onclick=()=>step(-1);el("next").onclick=()=>step(1);
  el("find").onclick=async()=>{
    const ticket=++job,start=midnight(),point=target(),spot=planner.spot,results=el("results");
    if(!point)return;
    const hits=[];
    for(let i=0;i<30;i++){
      if(job!==ticket||spot!==planner.spot)return;
      results.textContent="搜尋中 "+(i+1)+" / 30";
      const base=start+i*86400000;
      [getSunPosition,getMoonPosition].forEach((fn,index)=>{
        const hit=closestFrame(spot,base,point,fn);
        if(hit.body.alt>=0&&hit.angle<=Number(el("limit").value))hits.push({...hit,index,day:new Date(base+28800000).toISOString().slice(0,10)});
      });
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    if(job!==ticket)return;
    results.textContent=hits.length?"符合角距的日期（每個天體每日最近一次）":"30 天內未找到符合的分鐘";
    for(const hit of hits){
      const btn=document.createElement("button");
      btn.textContent=hit.day+" "+fmtMinToHHMM(hit.min)+" "+names[hit.index]+" 差 "+hit.angle.toFixed(2)+"°";
      btn.onclick=()=>{date=hit.day;time.value=hit.min;aim(3);box.scrollTop=0};
      results.append(btn);
    }
  };
})();
