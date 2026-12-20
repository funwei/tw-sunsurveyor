// Rank locally, keeping at most one eligible hour per Taiwan civil day.
function weekPhotoHours(spot,w,topic,now=Date.now()){
  if(!freshForecast(w,now))return [];
  const days=new Map(), today=new Date(now+28800000).toISOString().slice(0,10);
  const end=Date.parse(today+"T00:00:00+08:00")+7*86400000;
  for(const stamp of w.time||[]){
    const instant=new Date(stamp+":00+08:00");
    if(!Number.isFinite(+instant)||instant<now||instant>=end)continue;
    const [date,clock]=stamp.split("T"),hour=clock.slice(0,2);
    const pos=fn=>fn(spot.lat,spot.lon,instant);
    const sun=pos(getSunPosition),moon=pos(getMoonPosition),gc=pos(getGalacticCenterPosition);
    if(topic==="astroScore" ? (sun.alt>-18||moon.alt>-1||gc.alt<10) : (sun.alt < -12||sun.alt>6))continue;
    if(topic==="seaScore"&&!(spot.elev>=600))continue;
    const result=computePhotographyScore(w,date,hour,spot.elev,null,sun.alt,moon.illum,moon.alt,gc.alt);
    const score=result[topic];
    if(!Number.isFinite(score)||result.isFog||score<(topic==="astroScore"?80:65)||
       w.precipitation_probability[w.time.indexOf(stamp)]>=50)continue;
    if(!days.has(date)||days.get(date).score<score)days.set(date,{stamp,score});
  }
  return [...days.values()].sort((a,b)=>b.score-a.score).slice(0,3);
}
function installPhotoBrief(endpoint) {
  const url = new URL(endpoint);
  const member = typeof privateMode !== "undefined" && privateMode;
  if (url.protocol !== "https:" || (member ?
      (url.origin !== location.origin || url.pathname !== "/api/brief") :
      (url.host !== "tw-sunsurveyor-ai.funwei-yu.workers.dev" || url.pathname !== "/brief")) ||
      url.search || url.hash || url.username || url.password) throw Error("Unexpected endpoint");
  const root=document.createElement("section");
  root.className="spot-compare-card";
  root.innerHTML='<button type="button" class="btn-tool primary" style="min-height:46px;font-size:17px;width:100%">AI 分析目前機位</button><p style="font-size:16px;line-height:1.6;white-space:pre-wrap" role="status"></p><small>僅傳送整點資料，不含地名與座標</small><details><summary>資料與隱私說明</summary><small>按下才傳送逐時預報、整點、海拔及天體角度至 Cloudflare。結果不代表全日預報或現場觀測。</small></details>';
  document.getElementById("readRank").before(root);
  const button=root.querySelector("button"), output=root.querySelector("p");
  const week=document.createElement("div");
  week.innerHTML='<div class="readTools"><select aria-label="七天拍攝題材"><option value="fireScore">火燒雲</option><option value="seaScore">雲海</option><option value="astroScore">無月光銀河</option></select><button class="readerBtn">七天篩選</button></div><small>每日最多一個未來整點，取前三名。晨昏至少 65 分，銀河至少 80 分。未查遠端光路、地形和光害。</small><div role="status"></div>';
  root.append(week);
  const topic=week.querySelector("select"),results=week.lastElementChild;
  function showWeek(){
    results.replaceChildren();
    if(!freshForecast(currentWxData)){results.textContent="請先更新機位氣象資料";return}
    if(topic.value==="seaScore"&&!(planner.spot.elev>=600)){results.textContent="雲海篩選需有 600 m 以上的機位海拔";return}
    const rows=weekPhotoHours(planner.spot,currentWxData,topic.value);
    if(!rows.length){results.textContent="現有預報中沒有達標整點，或資料不足。";return}
    for(const row of rows){
      const line=document.createElement("div"),jump=document.createElement("button"),ask=document.createElement("button");
      line.className="readTools";jump.className=ask.className="readerBtn";
      jump.textContent=row.stamp.slice(5).replace("T"," ")+" · "+row.score+" 分";
      jump.onclick=()=>{
        if(!freshForecast(currentWxData)||Date.parse(row.stamp+":00+08:00")<Date.now()){showWeek();return}
        const [date,clock]=row.stamp.split("T");
        planner.selectTime(date,Number(clock.slice(0,2))*60);
        setAstroThemeMode(topic.value==="astroScore"?"night":"day");
        onDateChanged();
      };
      ask.textContent="AI 解讀此時";ask.dataset.briefAsk="";ask.disabled=busy;
      ask.onclick=()=>{if(Date.parse(row.stamp+":00+08:00")<Date.now()||!freshForecast(currentWxData)){showWeek();return}analyze(row.stamp)};
      line.append(jump,ask);results.append(line);
    }
  }
  week.querySelector("button").onclick=topic.onchange=showWeek;
  let generation=0,controller,busy=false,applyingRefresh=false;
  function syncButtons(){
    button.disabled=busy;
    for(const ask of results.querySelectorAll("[data-brief-ask]"))ask.disabled=busy;
  }
  window.resetPhotoBrief=()=>{
    results.replaceChildren();
    if(!applyingRefresh){generation++;controller?.abort();output.textContent=""}
    syncButtons();
  };
  button.onclick=()=>analyze();
  async function analyze(chosen){
    // A canceled browser request may already have reached the Worker. Keep all
    // entry points locked until it settles; do not start another paid analysis.
    if(busy)return;
    if(!isBrowserOnline){output.textContent="離線，未送出 AI 分析。";return}
    busy=true;controller=new AbortController();syncButtons();
    const ticket=++generation;
    try{await runAnalysis(chosen,ticket,controller)}
    finally{controller=null;busy=false;syncButtons()}
  }
  async function runAnalysis(chosen,ticket,request){
    const {spot,date,clock}=planner;
    const stillCurrent=()=>ticket===generation&&!request.signal.aborted&&planner.spot===spot&&planner.date===date&&planner.clock===clock;
    const stamp=chosen||date+"T"+clock.slice(0,2)+":00";
    const hour=Number(stamp.slice(11,13));
    if(!freshForecast(currentWxData)){
      if(activeWeatherRequest?.revision===weatherRevision){
        output.textContent="機位預報更新中，完成後請再按分析；未送出 AI 請求。";return;
      }
      output.textContent="預報需更新，正在重新查詢…";
      const revision=weatherRevision;
      try {
        const latest=await loadCompareOpenMeteo(spot,true,request.signal);
        if(!stillCurrent())return;
        if(revision!==weatherRevision){
          output.textContent="機位預報已重新更新，請再按分析；未送出 AI 請求。";return;
        }
        if(!freshForecast(latest.hourly))throw Error();
        ++weatherRevision;
        currentWxData=latest.hourly;
        remoteWxData=null;
        wxCache.set(weatherPointKey(spot.lat,spot.lon),currentWxData);
        applyingRefresh=true;
        try{renderHourlyWeather()}finally{applyingRefresh=false}
      }catch{
        if(stillCurrent())output.textContent="無法更新預報，未送出 AI 分析。";
        return;
      }
    }
    if(!stillCurrent()||!freshForecast(currentWxData))return;
    if(!isBrowserOnline){output.textContent="離線，未送出 AI 分析。";return}
    if(chosen&&Date.parse(chosen+":00+08:00")<Date.now()){output.textContent="該時段已過，未送出 AI 分析。";return}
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
    const timer=setTimeout(()=>request.abort(),18000);
    output.textContent="正在分析這個時段…";
    try{
      const response=await fetch(url,{method:"POST",credentials:member?"same-origin":"omit",redirect:member?"error":"follow",referrerPolicy:"no-referrer",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),signal:request.signal});
      if(!response.ok){
        if(ticket===generation&&stillCurrent()&&member&&[401,403,429].includes(response.status)){
          let reason;
          if(response.status===429)try{reason=(await response.json()).code}catch{}
          if(ticket===generation&&stillCurrent())output.textContent=response.status===429?
            (reason==="daily_quota"?"今日私人分析額度已達上限，台灣時間上午8點重設。":"私人分析暫時限流，請稍後再試。"):
            "私人帳號授權失效，請重新開啟網站。";
          return;
        }
        throw Error();
      }
      const {text,version}=await response.json();
      if(version!==undefined&&version!==2)throw Error();
      if(typeof text!=="string"||!text.trim())throw Error();
      if(ticket===generation&&stillCurrent()&&!freshForecast(w))output.textContent="預報已過期，請重新分析。";
      else if(ticket===generation&&stillCurrent())output.textContent=spot.label+"\n"+stamp.replace("T"," ")+"（台灣時間）\n\n"+text;
    }catch{
      if(ticket===generation&&planner.spot===spot&&planner.date===date&&planner.clock===clock)output.textContent="AI 暫時無法使用，請參考原本的氣象資料與條件分數。";
    }finally{clearTimeout(timer)}
  };
}
