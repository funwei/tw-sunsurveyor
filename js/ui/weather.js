// Spot and calculated light-path forecasts. Exact in-flight identity, no repeat
// requests from double taps. Obsolete batches cannot start fallback requests.
let activeWeatherRequest=null;
function fetchWeatherForecast(lat,lon,forceRemote=false,forceRefresh=false){
  const probe=getRemoteProbePoint(lat,lon,planner.date,planner.minutes),localKey=weatherPointKey(lat,lon);
  const key=localKey+"/"+(probe?.key??"none");
  if(activeWeatherRequest?.key===key&&activeWeatherRequest.revision===weatherRevision)return activeWeatherRequest.promise;
  activeWeatherRequest?.controller.abort();
  const revision=++weatherRevision,controller=new AbortController(),flight={key,revision,controller,promise:null};
  // The map card needs only the local forecast. Settle on failure or cancellation too.
  let localReady;
  flight.localReady=new Promise(resolve=>{localReady=resolve;});
  activeWeatherRequest=flight;
  flight.promise=runWeatherForecast(lat,lon,probe,localKey,revision,controller.signal,forceRemote,forceRefresh,localReady).finally(()=>{
    localReady();
    if(activeWeatherRequest===flight){
      activeWeatherRequest=null;updateDataModeBanner();renderHourlyWeather();
    }
  });
  return flight.promise;
}
async function runWeatherForecast(lat,lon,probe,localKey,revision,signal,forceRemote,forceRefresh,localReady=()=>{}){
  const current=()=>revision===weatherRevision&&!signal.aborted&&lat===planner.spot.lat&&lon===planner.spot.lon;
  if(!current())return;
  lastWxErrorMsg="";
  renderCompactWeather(currentWxData,planner.date,planner.clock);
  if(forceRemote)remoteWxData=null;
  const remLat=probe?.lat,remLon=probe?.lon,remKey=probe?.key;
  const targetHour=planner.date+"T"+planner.clock.slice(0,2)+":00";
  let local=null,remote=null;
  // Avoid launching a second batch while an individual request is already running.
  if(probe&&(forceRefresh||!wxCache.has(localKey))&&!wxInFlight.has(localKey)&&!wxInFlight.has(remKey)&&Date.now()>=openMeteoCooldownUntil&&isBrowserOnline){
    try{
      const batchUrl="https://api.open-meteo.com/v1/forecast?"+new URLSearchParams({
        latitude:lat.toFixed(3)+","+remLat.toFixed(3),longitude:lon.toFixed(3)+","+remLon.toFixed(3),
        hourly:Object.keys(FORECAST_FIELDS).join(","),daily:"weather_code",forecast_days:"7",timezone:"Asia/Taipei",models:"ecmwf_ifs",
        temperature_unit:"celsius",wind_speed_unit:"kmh",precipitation_unit:"mm"
      });
      const batch=await safeOpenMeteoFetch(batchUrl,8000,signal);
      if(!current())return;
      if(!Array.isArray(batch)||batch.length!==2)throw Error("預報批次數量不符");
      try{
        const candidate=normalizeOpenMeteo(batch[0],lat,lon);wxCache.set(localKey,candidate);
        if(hasForecastHour(candidate,targetHour))local=candidate;
      }catch{}
      try{
        const candidate=normalizeOpenMeteo(batch[1],remLat,remLon);wxCache.set(remKey,candidate);
        if(hasForecastHour(candidate,targetHour))remote=candidate;
      }catch{}
      if(local||remote)savePersistentCache(STORAGE_KEY_WX_CACHE,wxCache,25);
    }catch{}
  }
  if(!current())return;
  try{
    const localData=local??await fetchHourlyWithFallback(lat,lon,{force:forceRefresh,targetHour});
    if(!current())return;
    currentWxData=localData;lastWxErrorMsg="";
    localReady();
    updateDataModeBanner();renderHourlyWeather();
    if(!probe)return;
    const remoteData=remote??await fetchHourlyWithFallback(remLat,remLon,{force:forceRefresh,targetHour});
    if(!current())return;
    remoteWxData=remoteData;renderHourlyWeather();
  }catch(e){
    if(!current())return;
    // The prior same-point, not-yet-expired cache is still useful if refresh fails.
    const cached=wxCache.get(localKey);
    const samePoint=currentWxData?._requestLat===lat&&currentWxData?._requestLon===lon;
    // Only a fresh forecast for the selected coordinates can survive a failure.
    // If a fresh same-point result was already displayed, retain the newer one.
    if(cached&&(!samePoint||!freshForecast(currentWxData)||cached._received>=currentWxData._received))currentWxData=cached;
    else if(!samePoint||!freshForecast(currentWxData))currentWxData=null;
    lastWxErrorMsg=e.message||"連線失敗";
    updateDataModeBanner();renderHourlyWeather();
  }
}
