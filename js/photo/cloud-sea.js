// First-pass local evidence rules, not a calibrated cloud-sea forecast.
// Candidate station directory: https://hdps.cwa.gov.tw/static/state.html
// Station metadata checked 2026-12-19; actual feed presence is checked at runtime.
const CLOUD_SEA_PROFILES = [
  {name:"五分山",lat:25.0805,lon:121.7812,high:[["C0AH30","五分山",25.07125,121.780794,755]],low:[["C2A660","瑞芳",25.113169,121.801147,97]],note:"稜線易有局部水霧，須確認迎風面與遠端光路。"},
  {name:"大屯山",lat:25.1764,lon:121.5222,high:[["C0AC40","大屯山",25.175675,121.522408,1079],["466910","鞍部",25.182586,121.529731,837.6]],low:[["466900","淡水",25.164889,121.448906,19]],note:"迎風碎雲可能越過稜線，沿海低站不能代表所有山谷。"},
  {name:"合歡山武嶺",lat:24.137,lon:121.2758,high:[["C0H9C0","合歡山",24.143442,121.272547,3402]],low:[["C0H990","昆陽",24.121322,121.273642,3076]],note:"昆陽僅為相對低處，垂直差有限；缺口風與逆溫高度仍待確認。"},
  {name:"阿里山祝山",lat:23.5089,lon:120.8167,high:[["467530","阿里山",23.508208,120.813242,2413.4]],low:[["C2M530","奮起湖",23.493903,120.699253,1385]],note:"兩站間隔較遠、坡向不同；側向雲遮仍須確認，不套用至隙頂。"},
  // Official active directory metadata checked 2026-12-20. These are
  // nearby terrain contrasts, not on-site/cloud-layer observations.
  {name:"清境農場",lat:24.0531,lon:121.1639,limited:true,high:[["C0I480","梅峰",24.085272,121.173572,2165]],low:[["C0I390","仁愛",24.022122,121.132206,1184]],note:"梅峰較機位偏北且海拔較高，仁愛為較低站；兩站僅供區域乾濕反差，不代表清境當下雲頂。未有實際資料時不判斷。"},
  {name:"福壽山農場天池",lat:24.2456,lon:121.2469,limited:true,high:[["C2F860","梨山（福壽山農場）",24.247522,121.243669,2215]],low:[["C0FB40","中橫21.6k",24.2499,121.1455,1341]],note:"梨山已改農業站 C2F860；低處沿中橫較遠且谷向不同。不使用已撤銷的 C0F861，僅提供地形對比。"},
  {name:"塔塔加遊客中心",lat:23.487451,lon:120.891665,limited:true,high:[["C0H9Z0","鹿林山",23.468688,120.873288,2873]],low:[["C0H9A0","神木村",23.532742,120.843667,1595]],note:"鹿林山為較高鄰站，神木村位於不同谷坡；不可將兩站乾濕差直接當塔塔加雲海或安全路況。"}
];
const csBetween=(value,min,max)=>Number.isFinite(value)&&value>=min&&value<=max;
function cloudSeaKm(a,b){
  if(!csBetween(a?.lat,-90,90)||!csBetween(a?.lon,-180,180)||!csBetween(b?.lat,-90,90)||!csBetween(b?.lon,-180,180))return Infinity;
  const r=Math.PI/180,x=Math.sin((b.lat-a.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lon-a.lon)*r/2)**2;
  return 12742*Math.asin(Math.sqrt(Math.min(1,Math.max(0,x))));
}
function cloudSeaProfile(spot){
  return CLOUD_SEA_PROFILES.find(p=>cloudSeaKm(p,spot)<=0.8)??null;
}
function cloudSeaAge(st,now){
  const ms=st?._obsMs;
  return Number.isFinite(ms)&&ms<=now?(now-ms)/60000:Infinity;
}
function cloudSeaStation(candidates,stations,spot,role,now){
  const valid=[];
  for(const [id,name,lat,lon,elev] of candidates){
    const st=stations.find(s=>s?.StationId===id),geo=st?.GeoInfo,coord=geo?.Coordinates?.find(c=>c?.CoordinateName==="WGS84");
    const position={lat:coord?.StationLatitude,lon:coord?.StationLongitude};
    const altitude=geo?.StationAltitude;
    if(!csBetween(altitude,-100,5000)||Math.abs(altitude-elev)>150||cloudSeaKm(position,{lat,lon})>2)continue;
    const distance=cloudSeaKm(spot,position);
    if(distance>(role==="high"?5:25))continue;
    if(Number.isFinite(spot.elev)&&(role==="high"?Math.abs(altitude-spot.elev)>350:spot.elev-altitude<150))continue;
    const wx=st.WeatherElement||{},age=cloudSeaAge(st,now);
    const rh=csBetween(wx.RelativeHumidity,0,100)?wx.RelativeHumidity:null;
    const temp=csBetween(wx.AirTemperature,-50,60)?wx.AirTemperature:null;
    // Magnus approximation for station humidity; RH=0 has no finite dew point.
    const g=temp!==null&&rh>0?Math.log(rh/100)+17.62*temp/(243.12+temp):NaN;
    const dew=Number.isFinite(g)?243.12*g/(17.62-g):null;
    const spread=Number.isFinite(dew)?Math.max(0,temp-dew):null;
    valid.push({id,name,altitude,distance,age,rh,temp,spread,obsMs:st._obsMs,
      dataset:st._dataset,weather:wx.Weather??null,visibility:wx.VisibilityDescription??null,
      wind:csBetween(wx.WindSpeed,0,200)?wx.WindSpeed:null,direction:csBetween(wx.WindDirection,0,360)?wx.WindDirection:null});
  }
  // Prefer the configured representative station; only use backup if its
  // primary has no usable RH/time. Do not combine observations from stations.
  return valid.find(s=>s.age<=60&&s.rh!==null)??valid[0]??null;
}
function cloudSeaModel(w,date,minutes,now){
  if(w?._source!=="Open-Meteo"||!freshForecast(w,now)||!Number.isFinite(minutes))return null;
  const stamp=date+"T"+String(Math.floor(minutes/60)).padStart(2,"0")+":00";
  const i=w.time?.indexOf(stamp)??-1;
  if(i<0)return null;
  const val=(k,min,max)=>csBetween(w[k]?.[i],min,max)?w[k][i]:null;
  const temp=val("temperature_2m",-50,60),dew=val("dew_point_2m",-100,60);
  const spread=temp!==null&&dew!==null&&temp>=dew?temp-dew:null;
  const rh=val("relative_humidity_2m",0,100),visibility=val("visibility",0,1000000);
  return {stamp,spread,lcl:spread===null?null:125*spread,rh,visibility,
    low:val("cloud_cover_low",0,100),mid:val("cloud_cover_mid",0,100),high:val("cloud_cover_high",0,100),
    wind:val("wind_speed_10m",0,500),direction:val("wind_direction_10m",0,360),
    risk:(spread!==null&&spread<1.5)||(rh!==null&&rh>=90)||(visibility!==null&&visibility<=1000)};
}
function evaluateCloudSeaStatus({spot,stations,forecast,date,minutes,now=Date.now()}){
  const profile=cloudSeaProfile(spot);
  if(!profile&&!(Number.isFinite(spot?.elev)&&spot.elev>=600))return null;
  const records=Array.isArray(stations)?stations:[];
  const model=cloudSeaModel(forecast,date,minutes,now);
  const high=profile?cloudSeaStation(profile.high,records,spot,"high",now):null;
  const low=profile?cloudSeaStation(profile.low,records,spot,"low",now):null;
  const selected=Number.isFinite(minutes)?Date.parse(date+"T00:00:00+08:00")+minutes*60000:NaN;
  const nearNow=Number.isFinite(selected)&&Math.abs(selected-now)<=30*60000;
  const highFresh=high&&high.age<=60;
  const relief=high&&low?high.altitude-low.altitude:null;
  const pair=highFresh&&low&&low.age<=60&&high.rh!==null&&low.rh!==null&&relief>=250;
  const skew=pair?Math.abs(high.obsMs-low.obsMs)/60000:null;
  const simultaneous=pair&&skew<=20;
  const caution="初始經驗門檻，未做出景命中率校準。濕度反差不是實測雲頂、逆溫或光路。";
  const base={profile,high,low,model,nearNow,relief,skew,caution,level:"neutral",confidence:"低",status:"資料不足，暫不判斷",reason:""};
  const result=(level,confidence,status,reason)=>({...base,level,confidence,status,reason});
  // Observations are current evidence, never a retrospective or future forecast.
  if(!nearNow)return result(model?.risk?"orange":"neutral","低",model?.risk?"所選時段模式提示霧或低能見度風險":"所選時段僅看模式預報","雙站觀測僅供現在參考，不套用到此時段。");
  const fog=highFresh&&["霧","濃霧","薄霧","霧雨","霧霾"].includes(high.weather);
  if(highFresh&&(fog||high.rh>=90||(high.spread!==null&&high.spread<1.5))){
    return result("orange",!profile?.limited&&high.age<=20?"中":"低","高處起霧／白牆風險",(fog?"高處站有霧相關天氣現象。":"高處濕度偏高或接近飽和，不能確定是否已成霧。")+(profile?.limited?" 這是鄰站警訊，不能直接代表拍攝機位。":""));
  }
  if(model?.risk)return result("orange","低","模式提示霧或低能見度風險","所選整點的模式氣象有警訊，即使鄰站較乾也不能排除局部白牆。");
  if(!profile)return result("orange","低","無已核對雙層配對","僅以單點模式濕度／LCL 估算（僅供參考）。");
  if(!pair)return result("orange","低","部分對比站無有效資料","缺站、時間逾60分鐘、缺濕度或高差不足；僅以單點模式濕度／LCL 估算（僅供參考）。");
  if(!simultaneous)return result("orange","低","兩站時間不一致","兩站觀測相差超過20分鐘，不比較濕度。");
  if(!(high.rh<75&&high.rh>0&&low.rh>85))return result("yellow",profile.limited||high.age>30||low.age>30?"低":"中","尚未形成明確乾濕反差","高低站濕度未達初始對比門檻，不能據此排除或確認雲海。");
  const complete=!profile.limited&&high.age<=20&&low.age<=20&&high.temp!==null&&low.temp!==null&&Number.isFinite(spot.elev)&&
    Math.abs(high.altitude-spot.elev)<=150&&high.distance<=2&&relief>=500&&
    high.dataset==="O-A0003-001"&&["晴","晴天"].includes(high.weather)&&high.visibility===">30"&&model?.high!=null&&
    high.wind!==null&&high.wind<8&&high.direction!==null;
  if(complete)return result("green","較高（觀測資料）","高處較乾、低處潮濕","雙站新鮮且同步，高處晴況與能見度描述有佐證；可作雲海條件參考，仍須確認雲層高度與光路。");
  const notes=[];
  if(profile.limited)notes.push("地形代表性未經實地驗證，資料反差僅供參考");
  if(high.age>30||low.age>30)notes.push("測站觀測已延遲 "+Math.floor(Math.max(high.age,low.age))+" 分鐘，山區起霧可能未反映");
  if(model?.high==null)notes.push("高空雲量缺值");
  if(high.dataset!=="O-A0003-001"||!["晴","晴天"].includes(high.weather)||high.visibility!==">30")notes.push("缺完整高處晴況／能見度佐證");
  if(!Number.isFinite(spot.elev)||relief<500||Math.abs(high.altitude-spot.elev)>150||high.distance>2)notes.push("機位海拔或地形代表性受限");
  if(high.wind===null||high.direction===null||high.wind>=8)notes.push("高處風場須確認");
  return result("yellow",profile.limited||high.age>30||low.age>30?"低":"中","有乾濕反差，仍待確認",notes.length?notes.join("；")+"。":"觀測未滿足完整佐證條件。");
}
