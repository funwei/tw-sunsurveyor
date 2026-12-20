// Explicit single-point request; opening the details, changing date or reconnecting does not fetch.
const advancedWeatherCache=new Map();
let advancedWeatherFlight=null,advancedWeatherError=null;
function advancedWeatherPoint(){return weatherPointKey(planner.spot.lat,planner.spot.lon)}
function renderAdvancedWeatherPanel(){
  const panel=rd("advancedWeatherPanel");
  if(!panel)return;
  const key=advancedWeatherPoint();
  if(advancedWeatherFlight&&(!panel.open||key!==advancedWeatherFlight.key||!isBrowserOnline)){
    const old=advancedWeatherFlight;advancedWeatherFlight=null;old.controller.abort();
  }
  if(!panel.open)return;
  const status=rd("advancedWeatherStatus"),out=rd("advancedWeatherResults"),button=rd("advancedWeatherLoad");
  const data=advancedWeatherCache.get(key),fresh=freshForecast(data),loading=!!advancedWeatherFlight;
  out.replaceChildren();button.disabled=loading||!isBrowserOnline||Date.now()<openMeteoCooldownUntil;
  button.textContent=loading?"載入中…":fresh?"已載入（30 分鐘快取）":"查詢進階預報";
  if(!fresh){
    status.textContent=!isBrowserOnline?"離線，無有效進階預報快取。":loading?"查詢所選機位…":
      advancedWeatherError?.key===key?advancedWeatherError.message:data?"進階預報已過期，請手動更新。":"按下載入；不自動查詢。";
    return;
  }
  status.textContent=(isBrowserOnline?"":"離線快取 · ")+"Open-Meteo · ECMWF IFS · 取得 "+twStamp(data._received)+"（台灣時間）";
  const row=advancedWeatherSample(data,planner.date,planner.minutes);
  const make=(tag,value)=>{const el=document.createElement(tag);el.textContent=value;return el;};
  if(!row){out.append(make("p","所選時段無有效進階預報。"));return;}
  out.append(make("p",planner.spot.label+" · "+row.time.replace("T"," ")+" 預報"));
  out.append(make("p","100 m 為模型離地高度，非海拔或現場實測；80／120／180 m 尚無已驗證資料，不以 100 m 代替。"));
  const text=(v,unit)=>Number.isFinite(v)?Number(v.toFixed(1))+unit:"無資料";
  const wind=row.wind_speed_100m,direction=row.wind_direction_100m;
  const pairs=[
    ["離地 100 m 風速",text(wind," km/h")],
    ["離地 100 m 風向（來向）",Number.isFinite(wind)?windDirectionText(direction,wind):"無資料"],
    ["海平面氣壓",text(row.pressure_msl," hPa")],
    ["CAPE 對流有效位能",text(row.cape," J/kg")],
    ["整層可降水量（水氣）",text(row.total_column_integrated_water_vapour," kg/m²")],
    ["地表短波輻射（前一小時平均）",text(row.shortwave_radiation," W/m²")],
    ["邊界層高度（離地）",text(row.boundary_layer_height," m")]
  ];
  for(const [name,value] of pairs){
    const pair=make("div","");pair.className="readPair";pair.append(make("span",name),make("b",value));out.append(pair);
  }
}
async function loadAdvancedWeather(){
  const panel=rd("advancedWeatherPanel"),key=advancedWeatherPoint();
  if(!panel?.open||!isBrowserOnline||advancedWeatherFlight||Date.now()<openMeteoCooldownUntil)return;
  if(freshForecast(advancedWeatherCache.get(key))){renderAdvancedWeatherPanel();return}
  const {lat,lon}=planner.spot;
  const controller=new AbortController(),job={key,controller};advancedWeatherFlight=job;advancedWeatherError=null;
  renderAdvancedWeatherPanel();
  try{
    const q=new URLSearchParams({latitude:String(lat),longitude:String(lon),hourly:Object.keys(ADVANCED_WEATHER_FIELDS).join(","),
      forecast_days:"7",timezone:"Asia/Taipei",models:"ecmwf_ifs",wind_speed_unit:"kmh"});
    const raw=await safeOpenMeteoFetch("https://api.open-meteo.com/v1/forecast?"+q,10000,controller.signal);
    if(controller.signal.aborted||advancedWeatherFlight!==job||advancedWeatherPoint()!==key)return;
    const data=normalizeAdvancedWeather(raw,lat,lon);
    advancedWeatherCache.delete(key);advancedWeatherCache.set(key,data);
    while(advancedWeatherCache.size>5)advancedWeatherCache.delete(advancedWeatherCache.keys().next().value);
  }catch(error){
    if(!controller.signal.aborted&&advancedWeatherFlight===job)advancedWeatherError={key,message:"進階預報暫不可用："+(error.message||"查詢失敗")};
  }finally{
    if(advancedWeatherFlight===job){advancedWeatherFlight=null;renderAdvancedWeatherPanel();}
  }
}
// Refresh displayed expiry and cooldown while the panel is visible, without network traffic.
setInterval(()=>{if(!document.hidden&&rd("advancedWeatherPanel")?.open)renderAdvancedWeatherPanel()},15000);
