const rd=id=>document.getElementById(id);
function readSize(n){
 if(!['16','18','20'].includes(n))n='18';
 document.documentElement.style.setProperty('--read',n+'px');rd('readSize').value=n;
 try{localStorage.setItem('tw_read_size',n)}catch{}
}
let readerMapFolded=typeof window!=="undefined"&&Number(window.innerWidth)<=820;
try{const saved=localStorage.getItem('tw_reader_map_folded');if(saved==='1'||saved==='0')readerMapFolded=saved==='1'}catch{}
function syncReaderMap(){
 document.body.classList.toggle('reader-map-folded',readerMapFolded);
 const b=rd('readerMapToggle');b.setAttribute('aria-expanded',String(!readerMapFolded));b.textContent=readerMapFolded?'展開地圖 ▼':'收起地圖 ▲';
}
function toggleReaderMap(){
 closeMapPanels();readerMapFolded=!readerMapFolded;syncReaderMap();
 try{localStorage.setItem('tw_reader_map_folded',readerMapFolded?'1':'0')}catch{}
 if(!readerMapFolded)requestAnimationFrame(invalidateVisibleMapSize);
}
function readTab(v){
 if(v==='cloud'){openCamModal('cwa_sat');return}
 closeMapPanels();
 document.body.dataset.view=v;
 syncReaderMap();
 document.querySelectorAll('[data-page]').forEach(el=>el.hidden=el.dataset.page!==v);
 document.querySelectorAll('#readingNav button').forEach(b=>b.setAttribute('aria-current',b.dataset.tab===v?'page':'false'));
 document.querySelector('.control-panel').scrollTop=0;
 switchMobileTab(v==='map'?'map':'data');
 if(v==='map'||!readerMapFolded)requestAnimationFrame(invalidateVisibleMapSize);
 if(v==='astro')renderMoonlessCalendar();
 if(v==='photo'){renderSpotComparePanel();renderFireCloudPanel()}
}

let oldReadKey='',oldReadData,radarStamp='',radarTimer,radarSerial=0;
let oldHourRowsKey='',oldHourRowsData,oldWeekRowsKey='',oldWeekRowsData;
function readerCompareVisible(){
 return document.body.dataset.view==="photo"||(typeof spotCompareMarkersVisible!=="undefined"&&spotCompareMarkersVisible);
}
function skyLabel(c,dark=false){
 if(!Number.isFinite(c))return '—';
 if(c===0)return dark?'🌙 晴朗':'☀️ 晴朗';
 if(c===1||c===2)return dark?'☁️ 多雲':'⛅ 多雲';
 if(c===3)return '☁️ 陰天';
 if([45,48].includes(c))return '🌫️ 霧';
 if([51,53,55,56,57].includes(c))return '🌦️ 毛毛雨';
 if([61,63,65,66,67].includes(c))return '🌧️ 雨';
 if([71,73,75,77,85,86].includes(c))return '❄️ 雪';
 if([80,81,82].includes(c))return '🌦️ 陣雨';
 return [95,96,99].includes(c)?'⛈️ 雷雨':'—'
}
function dayBrief(w,day){
 const ids=(w?.time||[]).map((t,j)=>typeof t==='string'&&t.startsWith(day+'T')?j:-1).filter(j=>j>=0);
 const expected=Array.from({length:24},(_,h)=>day+'T'+String(h).padStart(2,'0')+':00');
 const nextDay=new Date(Date.parse(day+'T00:00Z')+86400000).toISOString().slice(0,10);
 // IFS precipitation and PoP belong to the preceding hour, so the final
 // interval of this day ends at the following midnight. MET Norway PoP
 // is forward-looking and uses the 00–23 stamps instead.
 const rainTimes=[...expected.slice(1),nextDay+'T00:00'];
 const probTimes=w?._source==='MET Norway'?expected:rainTimes;
 const indices=times=>times.map(t=>w?.time?.indexOf(t)??-1);
 const complete=times=>times.every(t=>w?.time?.indexOf(t)>=0&&w.time.indexOf(t)===w.time.lastIndexOf(t));
 const series=(k,valid,times=expected)=>complete(times)?indices(times).map(j=>w[k]?.[j]).filter(valid):[];
 const prob=series('precipitation_probability',v=>Number.isFinite(v)&&v>=0&&v<=100,probTimes);
 const rain=series('precipitation',v=>Number.isFinite(v)&&v>=0,rainTimes);
 const rainValues=indices(rainTimes).map((j,i)=>j>=0&&w.time.lastIndexOf(rainTimes[i])===j?w.precipitation?.[j]:null);
 const max=prob.length===24?Math.max(...prob):null;
 const peak=max>0?probTimes.filter((_,h)=>prob[h]===max):[];
 const peakLabel=t=>t.startsWith(day+'T')?t.slice(11):'隔日 '+t.slice(11);
 const ix=w?._daily?.time?.indexOf(day)??-1;
 const temperatures=series('temperature_2m',v=>Number.isFinite(v)&&v>=-100&&v<=70);
 const rainTiming=forecastRainTiming(day,rainValues);
 return {temperatures,temperaturePartial:ids.some(j=>Number.isFinite(w?.temperature_2m?.[j])),sky:skyLabel(w?._daily?.weather_code?.[ix]),pop:max===null?'—':max+'%',peak:peak.length?(peak.length>1?'首次最高值 ':'最高值 ')+peakLabel(peak[0])+(peak.length>1?'（共 '+peak.length+' 筆整點）':''):'',sum:rain.length===24?rain.reduce((a,b)=>a+b,0).toFixed(1)+' mm':'—',rainTiming}
}
function forecastRainTiming(day,values){
 if(values.length!==24)return '資料不完整，無法估時段';
 const valid=values.map(v=>Number.isFinite(v)&&v>=0),ranges=[];
 let start=-1,last=-1;
 const push=()=>{if(start<0)return;ranges.push([start,last]);start=-1;last=-1};
 for(let h=0;h<24;h++){
  if(valid[h]&&values[h]>=0.1){
   if(start<0||h!==last+1){push();start=h}
   last=h;
  }else push();
 }
 push();
 const format=offset=>{
  const d=new Date(Date.parse(day+'T00:00:00+08:00')+offset*3600000+28800000).toISOString();
  return {date:d.slice(0,10),label:d.slice(11,16),monthDay:d.slice(5,10)};
 };
 const periods=ranges.map(([first,lastHour])=>{
  const startTime=format(first),endTime=format(lastHour+1);
  const startLabel=startTime.date===day?startTime.label:startTime.monthDay+' '+startTime.label;
  const endLabel=endTime.date===day?endTime.label:endTime.monthDay+' '+endTime.label;
  return startLabel+'–'+endLabel;
 });
 const missing=valid.some(v=>!v);
 if(periods.length)return (missing?'部分時段已知：':'約 ')+periods.join('、')+(missing?'；其餘缺資料':'');
 return missing?'逐時雨量有缺值，無法判定':'未預報達 0.1 mm/h';
}
// Bracket each remaining twilight window using all intersecting hourly forecast
// samples, including the next boundary (precipitation probability is over an interval).
// This is a conservative planning comparison, not a minute-by-minute prediction.
function twilightWindowAssessment(w,date,event,name,now=Date.now()){
 const midnight=Date.parse(date+"T00:00:00+08:00");
 if(!Number.isFinite(midnight)||!Number.isInteger(event?.min)||event.min<0||event.min>1440)return null;
 const start=midnight+(event.min-30)*60000,end=midnight+(event.min+20)*60000;
 const stamp=t=>new Date(t+28800000).toISOString().slice(0,16);
 const fmt=t=>{const v=stamp(t);return (v.slice(0,10)===date?"":v.slice(5,10)+" ")+v.slice(11);};
 const result={name,desc:name+"　"+fmt(start)+"–"+fmt(end),past:now>=end,complete:false,risk:false,fog:false,rank:null,rain:null,low:null,count:0,required:0};
 if(result.past)return result;
 const fields={precipitation_probability:[0,100],cloud_cover_low:[0,100],relative_humidity_2m:[0,100],temperature_2m:[-100,70],dew_point_2m:[-100,70]};
 const value=(i,k)=>{
   const v=w?.[k]?.[i],[lo,hi]=fields[k];
   return Number.isFinite(v)&&v>=lo&&v<=hi?v:null;
 };
 let maxRain=null,maxLow=null,rank=null;
 const fresh=freshForecast(w,now);
 for(let t=Math.floor(Math.max(start,now)/3600000)*3600000;t<=Math.ceil(end/3600000)*3600000;t+=3600000){
   result.required++;
   if(!fresh||!Array.isArray(w.time))continue;
   const key=stamp(t),first=w.time.indexOf(key);
   if(first<0)continue;
   // 重複整點保留各筆已知風險，但不列入完整時段或排名。
   const unique=first===w.time.lastIndexOf(key);
   for(let i=first;i>=0;i=w.time.indexOf(key,i+1)){
     const rain=value(i,"precipitation_probability"),low=value(i,"cloud_cover_low"),rh=value(i,"relative_humidity_2m"),temp=value(i,"temperature_2m"),dew=value(i,"dew_point_2m");
     if(rain!==null)maxRain=maxRain===null?rain:Math.max(maxRain,rain);
     if(low!==null)maxLow=maxLow===null?low:Math.max(maxLow,low);
     const fog=(rh!==null&&rh>=96)||(temp!==null&&dew!==null&&temp-dew<=1.5);
     result.fog ||= fog;
     result.risk ||= fog||(rain!==null&&rain>=50)||(low!==null&&low>=80);
     if(unique&&[rain,low,rh,temp,dew].every(v=>v!==null)){
       result.count++;
       rank=rank===null?rain+low:Math.max(rank,rain+low);
     }
   }
 }
 result.complete=result.required>0&&result.count===result.required;
 result.rank=result.complete?rank:null;result.rain=maxRain;result.low=maxLow;
 return result;
}
function lightBrief(w,date,rs,now=Date.now()){
 const fresh=freshForecast(w,now);
 const light=[twilightWindowAssessment(w,date,rs.rise,"晨光",now),twilightWindowAssessment(w,date,rs.set,"夕光",now)].filter(Boolean);
 const upcoming=light.filter(x=>!x.past),eligible=upcoming.filter(x=>x.complete&&!x.risk).sort((a,b)=>a.rank-b.rank);
 const best=eligible[0];
 const suggest=!light.length?"無有效日月時刻，暫不推薦":!upcoming.length?"拍攝時段已過，僅供回顧":!fresh?"預報過期或未取得，暫不推薦":
   !best?(upcoming.some(x=>x.risk)?"已知時段雲雨或霧風險偏高，暫不推薦":"拍攝窗口資料不足，暫不推薦"):
   eligible[1]?.rank===best.rank?"兩時段條件相近":"優先考慮"+best.name+" · 最高降雨 "+best.rain+"%／最高低雲 "+best.low+"%"+(upcoming.some(x=>!x.complete)?" · 其他時段缺資料":"");
 const details=x=>x.past?"（已過）":(x.fog?"（霧或結露風險）":x.risk?"（雲雨風險）":"")+
   (!x.complete?"（缺資料 "+x.count+"/"+x.required+" 整點）":"（"+x.count+" 整點）");
 return '<div class="readCard"><b>晨昏拍攝時段推估</b>'+light.map(x=>'<div class="readPair">'+x.desc+details(x)+'</div>').join('')+'<p style="color:var(--mint);margin:12px 0 4px">'+suggest+'</p><div class="readMeta">日出、日落前 30 至後 20 分鐘，檢查剩餘窗口前後整點；降雨、低雲及溫濕資料齊全且所有整點未達風險門檻才推薦，取較差條件比較。時間為模式整點估算，未計山脊遮蔽。</div></div>'
}
function readerWeatherValue(k,v,u){
 if(k==="visibility")return visibilityKmText(v);
 const ranges={cloud_cover:[0,100],cloud_cover_low:[0,100],cloud_cover_mid:[0,100],cloud_cover_high:[0,100],precipitation_probability:[0,100],relative_humidity_2m:[0,100],temperature_2m:[-100,70],dew_point_2m:[-100,70],wind_speed_10m:[0,500],wind_gusts_10m:[0,500],precipitation:[0,Infinity]};
 const range=ranges[k];
 return Number.isFinite(v)&&(!range||(v>=range[0]&&v<=range[1]))?Number(v.toFixed(1))+u:"—";
}
function forecastLayerNote(w){
 return w?._source==="MET Norway"?"MET Norway 備援提供總雲量，缺少分層雲量與能見度；露點為溫濕度推估。":"";
}
function forecastHourState(w,targetHour){
 const source=w?._source==="MET Norway"?"MET Norway":"Open-Meteo · ECMWF IFS";
 if(!freshForecast(w))return w?"預報資料過期，已隱藏舊數值":"尚未取得預報";
 if(hasForecastHour(w,targetHour))return source;
 return source+" · 該時段缺資料"+(!isBrowserOnline?"（離線）":Date.now()<openMeteoCooldownUntil?"（限流冷卻中）":"，可手動更新機位預報");
}
function compactCloudVerdict(w,date,clock,far){
 const sunAlt=getSunPosition(planner.spot.lat,planner.spot.lon,new Date(date+"T"+clock+":00+08:00")).alt;
 return {...CloudVerdict.window(freshForecast(w)?w:null,freshForecast(far)?far:null,date,clock,sunAlt),sunAlt};
}
function renderCompactWeather(w,date,clock){
 const hour=clock.slice(0,2)+":00",i=w?.time?.indexOf(date+"T"+hour)??-1;
 const fresh=freshForecast(w),valid=fresh&&i>=0;
 rd("compactSpot").textContent=planner.spot.label;
 rd("compactForecastState").textContent=(!isBrowserOnline?"離線 · ":"")+(isBrowserOnline&&typeof activeWeatherRequest!=="undefined"&&activeWeatherRequest?.revision===weatherRevision?"更新中 · ":lastWxErrorMsg&&isBrowserOnline?(fresh?"更新未完整成功 · 保留有效資料 · ":"更新未完整成功 · "):"")+date+" "+hour+" 預報 · "+forecastHourState(w,date+"T"+hour);
 const values=[["compactLow","cloud_cover_low","%",0,100],["compactMid","cloud_cover_mid","%",0,100],["compactHigh","cloud_cover_high","%",0,100],["compactRain","precipitation_probability","%",0,100],["compactWind","wind_speed_10m"," km/h",0,500]];
 for(const [id,key,unit,min,max] of values){
   const value=valid?w[key]?.[i]:null;
   rd(id).textContent=Number.isFinite(value)&&value>=min&&value<=max?Number(value.toFixed(1))+unit:"—";
 }
 const speed=valid?w.wind_speed_10m?.[i]:null;
 const from=valid?w.wind_direction_10m?.[i]:null;
 rd("compactWindFrom").textContent=isCalmWind(speed)?"近靜風":
   validWindDirection(from)?windDirectionText(from,speed):"風向 —";
 const local=valid?CloudVerdict.atTime(w,date+"T"+hour):null;
 const probe=getRemoteProbePoint(planner.spot.lat,planner.spot.lon,date,planner.minutes);
 const far=getRemoteProbeForecast(probe);
 const verdict=compactCloudVerdict(w,date,clock,far);
 rd("compactTotal").textContent=CloudVerdict.pct(local?.cloud_cover);
 const tag=rd("compactVerdict");
 const display=CloudVerdict.compactLabel(verdict,local,verdict.sunAlt,probe,date);
 tag.textContent=display.label;
 if(tag.dataset)tag.dataset.color=display.color;
 rd("compactVisibility").textContent=visibilityKmText(valid?w.visibility?.[i]:null);
}
function showReading(cacheOnly=false){
 const date=planner.date,clock=planner.clock,hour=clock.slice(0,2);
 if(!date||!document.body.dataset.view)return;
 if(readerCompareVisible())renderSpotComparePanel();
 renderMoonlessCalendar();
 const raw=currentWxData,fresh=freshForecast(raw),w=fresh?raw:null,now=new Date(Date.now()+28800000).toISOString().slice(0,10);
 const hourState=forecastHourState(raw,date+"T"+hour+":00");
 const key=[date,clock,fresh,w?._received,hourState,planner.spot.label,now,planner.spot.lat,planner.spot.lon,Number.isFinite(planner.spot.elev)?planner.spot.elev:'unknown'].join('/');
 renderCompactWeather(raw,date,clock);
 window.syncScenicCameras?.();
 renderAdvancedWeatherPanel();
 if(oldReadKey===key&&raw===oldReadData)return;
 window.resetPhotoBrief?.();
 oldReadKey=key;oldReadData=raw;
 if(planner.spot!==window.lastDisplayedSpot){rd('gpsNotice').hidden=true;window.lastDisplayedSpot=planner.spot;}
 rd('whereRead').textContent='📍 機位 · '+planner.spot.label+' ▾';
 rd('readDate').value=date;rd('readTime').value=clock;
 rd('readRank').textContent='台灣機位逐點查詢 · 不執行背景批次掃描';
 const times=w?.time||[],i=times.indexOf(date+'T'+hour+':00');
 const value=(k,j,u)=>readerWeatherValue(k,w?.[k]?.[j],u);
 const metric=(label,k,u)=>'<div class="readPair"><span>'+label+'</span><b>'+value(k,i,u)+'</b></div>';
 const rs=ensureDailyAstroCache(date).sunRS;
 const dailyBrief=dayBrief(w,date);
 const sunBelow=getSunPosition(planner.spot.lat,planner.spot.lon,new Date(date+'T'+hour+':00:00+08:00')).alt<0;
 rd('readingNow').innerHTML='<div class="readHero"><div class="readMeta">📍 '+escapeHtmlStr(planner.spot.label)+' · '+planner.spot.lat.toFixed(4)+'°N, '+planner.spot.lon.toFixed(4)+'°E · 海拔 '+(Number.isFinite(planner.spot.elev)?planner.spot.elev+' m':'暫無資料')+'</div><div>'+date+'　'+hour+':00 預報</div><div style="margin-top:10px">'+skyLabel(w?.weather_code?.[i],sunBelow)+'</div><strong>'+value('temperature_2m',i,'°C')+'</strong><div>逐時降雨機率 '+value('precipitation_probability',i,'%')+'　濕度 '+value('relative_humidity_2m',i,'%')+'</div><div class="readMeta">'+(hourState+' · 台灣時間'+(w?._received?' · 取得於 '+new Date(w._received).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false}):''))+'</div><div id="cwaObservationSummary" class="readMeta" role="status"></div><div class="readMeta"><div id="townWeekNow"></div>降雨機率為預報。鄰站累積雨量無法判斷此刻是否下雨。</div></div>'+
 '<div id="cloudSeaBadge" class="readCard cloud-sea-card" role="status" hidden></div><div id="homeLight"></div><div class="readCard">'+(forecastLayerNote(w)?'<p class="readMeta">'+forecastLayerNote(w)+'</p>':'')+metric('總雲量','cloud_cover','%')+metric('低雲','cloud_cover_low','%')+metric('中雲','cloud_cover_mid','%')+metric('高雲','cloud_cover_high','%')+metric('風速','wind_speed_10m',' km/h')+metric('陣風','wind_gusts_10m',' km/h')+'<div class="readPair"><span>風向（來向）</span><b>'+windDirectionText(w?.wind_direction_10m?.[i],w?.wind_speed_10m?.[i])+'</b></div>'+metric('小時降水量','precipitation',' mm')+metric('能見度','visibility',' km')+metric('露點'+(w?._source==='MET Norway'?'（推估）':''),'dew_point_2m','°C')+'</div>';
 updateCwaObservationSummary();
 if(cacheOnly)renderCwaTownCache(date,clock);else updateTownNow(date,clock);
 renderTidePanel();
 renderMarinePanel();
 // Hourly/weekly forecasts are immutable snapshots replaced on refresh.
 // Preserve the existing nodes (and touch/scroll state) for minute scrubs.
 // Date, hour selection, acquisition, Taiwan midnight and expiry all invalidate
 // the relevant panel. CWA and astronomical minute updates remain independent.
 const hourRowsKey=[date,hour,w?._received].join('/');
 if(oldHourRowsKey!==hourRowsKey||oldHourRowsData!==w){
  const slots=times.map((t,j)=>({t,j})).filter(x=>/^\d{4}-\d\d-\d\dT\d\d:00$/.test(x.t));
  const row=rd('hourRows');
  row.innerHTML=slots.filter(x=>x.t.startsWith(date)).map(({t,j})=>'<button class="readerBtn" aria-pressed="'+(j===i)+'" onclick="chooseHour(this.dataset.hour)" data-hour="'+t.slice(11)+'">'+t.slice(11)+'<br><b>'+value('temperature_2m',j,'°')+'</b><br>前1小時 '+value('precipitation',j,' mm')+'<br>'+(w?._source==='MET Norway'?'後1小時機率 ':'機率 ')+value('precipitation_probability',j,'%')+'</button>').join('')||'暫無逐時預報';
  row.scrollLeft=Math.max(0,(row.querySelector('[aria-pressed=true]')?.offsetLeft||0)-row.offsetLeft-60);
  oldHourRowsKey=hourRowsKey;oldHourRowsData=w;
 }
 const weekRowsKey=[date,now,w?._received].join('/');
 if(oldWeekRowsKey!==weekRowsKey||oldWeekRowsData!==w){
  rd('weekRows').innerHTML=Array.from({length:7},(_,n)=>{
  const d=new Date(Date.parse(now+'T00:00Z')+n*86400000),day=d.toISOString().slice(0,10);
  const weekDay=day===date?dailyBrief:dayBrief(w,day);
  const a=weekDay.temperatures;
  return '<button aria-pressed="'+(day===date)+'" data-date="'+day+'" onclick="chooseDay(this.dataset.date)"><span>'+day.slice(5).replace('-','/')+' '+(n?'週'+'日一二三四五六'[d.getUTCDay()]:'今天')+'</span><b>'+(a.length===24?Math.round(Math.min(...a))+' ～ '+Math.round(Math.max(...a))+'°C':weekDay.temperaturePartial?'部分時段':'無資料')+'</b><span class="readMeta" style="flex-basis:100%;display:flex;justify-content:space-between;flex-wrap:wrap"><span>'+weekDay.sky+'</span><span>逐時最高降雨機率 '+weekDay.pop+'</span></span>'+(weekDay.peak?'<span class="readMeta" style="flex-basis:100%;text-align:right">'+weekDay.peak+'</span>':'')+'<span class="readMeta" style="flex-basis:100%;text-align:left">前一小時預估雨量 ≥0.1 mm/h：'+weekDay.rainTiming+'</span></button>'
  }).join('');
  oldWeekRowsKey=weekRowsKey;oldWeekRowsData=w;
 }
 const m=getMoonPosition(planner.spot.lat,planner.spot.lon,new Date(date+'T'+clock+':00+08:00'));
 const f=m.illum/100,side=m.isWaxing?1:0,r=Math.abs(1-2*f)*38;
 const phase=f<.01?'近新月':f>.99?'近滿月':Math.abs(f-.5)<.03?(side?'上弦月':'下弦月'):side?(f<.5?'眉月':'盈凸月'):(f<.5?'殘月':'虧凸月');
 const hero=rd('readingNow').firstElementChild;
 hero.insertAdjacentHTML('beforeend','<div class="readPair"><span>日出 '+(rs.rise?.time||'—')+'</span><span>日落 '+(rs.set?.time||'—')+'</span></div><div class="readPair"><span>月升 '+(ensureDailyAstroCache(date).moonRS?.rise?.time||'未找到')+'</span><span>月落 '+(ensureDailyAstroCache(date).moonRS?.set?.time||'未找到')+'</span></div><div class="readPair"><span>'+phase+'</span><span>照明 '+m.illum.toFixed(1)+'%</span></div><div class="readPair"><span>全日預估降水</span><span>'+dailyBrief.sum+'</span></div>');
 rd('homeLight').innerHTML=lightBrief(w,date,rs);

 rd('readMoon').innerHTML='<svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="38" fill="#070f1c" stroke="#56728f"/><path fill="#ffedc1" d="M40 2 A38 38 0 0 '+side+' 40 78 A'+r+' 38 0 0 '+(f>.5?side:1-side)+' 40 2"/></svg><b>'+phase+'</b><br>月面照明 '+m.illum.toFixed(1)+'%<div class="readMeta">依所選時間推算 · 明暗示意</div>';
}

// Recheck time gates without fetching data in the background.
function refreshReadingTime(){
 if(document.hidden)return;
 renderCompactWeather(currentWxData,planner.date,planner.clock);
 const refreshCompare=spotWeekCache.size&&(document.body.dataset.view==="photo"||spotCompareMarkersVisible);
 if(!currentWxData){if(refreshCompare)renderSpotComparePanel();renderCwaNearestStations();renderCwaTownCache();if(typeof renderTidePanel==="function")renderTidePanel();if(typeof renderMarinePanel==="function")renderMarinePanel();return}
 if(!freshForecast(currentWxData) || (remoteWxData && !freshForecast(remoteWxData)))renderHourlyWeather(true);
 else showReading(true); // Rebuild the seven-day calendar after Taiwan midnight, without network requests.
 const target=rd("homeLight");
 if(target)target.innerHTML=lightBrief(currentWxData,planner.date,ensureDailyAstroCache(planner.date).sunRS);
 renderCwaNearestStations();
 renderCwaTownCache();
 if(typeof renderTidePanel==="function")renderTidePanel();
 if(typeof renderMarinePanel==="function")renderMarinePanel();
 renderMoonlessCalendar();
}
document.addEventListener("visibilitychange",refreshReadingTime);
setInterval(refreshReadingTime,60000);
