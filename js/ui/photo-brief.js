// Single-hour AI photo briefing.
function installPhotoBrief(endpoint) {
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || !url.host.endsWith(".workers.dev") || url.pathname !== "/brief") throw Error("Unexpected endpoint");
  const root=document.createElement("section");
  root.className="spot-compare-card";
  root.innerHTML='<button type="button" class="btn-tool primary" style="min-height:46px;font-size:17px;width:100%">AI 分析目前機位</button><p style="font-size:16px;line-height:1.6;white-space:pre-wrap" role="status"></p><small>僅分析所選整點預報 · 不含地名與座標</small><details><summary>資料與隱私說明</summary><small>按下才傳送逐時預報、整點、海拔及天體角度至 Cloudflare。結果不代表全日預報或現場觀測。</small></details>';
  document.getElementById("readRank").before(root);
  const button=root.querySelector("button"), output=root.querySelector("p");
  let generation=0,controller;
  window.resetPhotoBrief=()=>{generation++;controller?.abort();output.textContent="";button.disabled=false};
  button.onclick=async()=>{
    const {spot,date,clock}=planner, hour=Number(clock.slice(0,2));
    const stillCurrent=()=>planner.spot===spot&&planner.date===date&&planner.clock===clock;
    const stamp=date+"T"+clock.slice(0,2)+":00";
    if(!freshForecast(currentWxData)){
      button.disabled=true;
      output.textContent="預報需更新，正在重新查詢…";
      const refresh=++generation;
      try {
        const latest=await loadCompareOpenMeteo(spot,true);
        if(refresh!==generation||!stillCurrent())return;
        if(!freshForecast(latest.hourly))throw Error();
        ++weatherRevision;
        currentWxData=latest.hourly;
        remoteWxData=null;
        wxCache.set(weatherPointKey(spot.lat,spot.lon),currentWxData);
        renderHourlyWeather();
      }catch{
        if(refresh===generation&&stillCurrent())output.textContent="無法更新預報，未送出 AI 分析。";
        return;
      }finally{if(refresh===generation)button.disabled=false}
    }
    if(!stillCurrent()||!freshForecast(currentWxData))return;
    const w=currentWxData,i=w?.time?.indexOf(stamp)??-1;
    const dt=new Date(stamp+":00+08:00"),pos=fn=>fn(spot.lat,spot.lon,dt);
    const moon=pos(getMoonPosition);
    const wx=k=>w?.[k]?.[i];
    const data={hour,low:wx("cloud_cover_low"),mid:wx("cloud_cover_mid"),high:wx("cloud_cover_high"),
      rain:wx("precipitation_probability"),wind:wx("wind_speed_10m"),sun:pos(getSunPosition).alt,
      moon:moon.alt,illumination:moon.illum,galaxy:pos(getGalacticCenterPosition).alt};
    if(i<0||![...Object.values(data),wx("temperature_2m"),wx("dew_point_2m")].every(Number.isFinite)){
      output.textContent="這個時段資料不足，未送出分析。";return;
    }
    data.spread=wx("temperature_2m")-wx("dew_point_2m");
    data.altitude=Number.isFinite(spot.elev)?Math.round(spot.elev):null;
    const ticket=++generation;
    controller=new AbortController();
    const request=controller,timer=setTimeout(()=>request.abort(),18000);
    button.disabled=true;output.textContent="正在分析這個時段…";
    try{
      const response=await fetch(url,{method:"POST",credentials:"omit",referrerPolicy:"no-referrer",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),signal:request.signal});
      if(!response.ok)throw Error();
      const {text,version}=await response.json();
      if(version!==2)throw Error();
      if(typeof text!=="string"||!text.trim())throw Error();
      if(ticket===generation&&stillCurrent()&&!freshForecast(w))output.textContent="預報已過期，請重新分析。";
      else if(ticket===generation&&stillCurrent())output.textContent=spot.label+"\n"+stamp.replace("T"," ")+"（台灣時間）\n\n"+text;
    }catch{
      if(ticket===generation&&stillCurrent())output.textContent="AI 暫時無法使用，請參考原本的氣象資料與條件分數。";
    }finally{clearTimeout(timer);if(ticket===generation)button.disabled=false}
  };
}
