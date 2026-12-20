let railLightImported=null,railSectionSignature="";
function railCurrentSchedule(){
  if(!privateMode)return null;
  const {date,no}=railSelection(),v=railCache.get("timetable/"+date+"/"+no);
  return railResultValid(v,"timetable",no,date)&&v.rows[0]?{date,no,value:v,sections:railScheduleSections(v.rows[0])}:null;
}
function renderRailSection(){
  const controls=rd("railSectionControls"),select=rd("railSection");if(!controls)return;
  const data=railCurrentSchedule(),rows=data?.sections||[],key=JSON.stringify([data?.date,data?.no,rows]);
  controls.hidden=!rows.length;rd("railSectionUse").disabled=!rows.length;
  if(key===railSectionSignature)return;
  railSectionSignature=key;select.replaceChildren();
  for(const s of rows){const option=document.createElement("option");option.value=s.key;option.textContent=s.from+" "+s.begin+" → "+s.to+" "+s.end;select.append(option)}
}
function railLightUseSection(){
  const data=railCurrentSchedule(),s=data?.sections.find(x=>x.key===rd("railSection").value);
  if(!data||!s){renderRailSection();return}
  rd("railLightDate").value=data.date;rd("railLightBegin").value=s.begin;rd("railLightEnd").value=s.end;
  rd("railLightConfirmed").checked=false;
  railLightImported={date:data.date,no:data.no,key:s.key,begin:s.begin,end:s.end,from:s.from,to:s.to};
  rd("railLightPanel").open=true;renderRailLightPanel();
}
function railLightEdited(){
  railLightImported=null;rd("railLightConfirmed").checked=false;renderRailLightPanel();
}
function railLightTimeLabel(m){return String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0")}
function renderRailLightPanel(){
  if(!rd("railLightPanel")?.open)return;
  const date=rd("railLightDate");if(!date.value)date.value=planner.date;
  const spot=planner.spot,aim=rd("camAzSlider").valueAsNumber,travel=rd("railTravelBearing").valueAsNumber,out=rd("railLightOutput"),windowOut=rd("railLightWindow");
  const make=(tag,value)=>{const e=document.createElement(tag);e.textContent=value;return e};
  const describe=r=>railLightTimeLabel(r.minute)+" · 太陽 "+r.az.toFixed(1)+"°／仰角 "+r.alt.toFixed(1)+"° · "+r.light+
    (r.train?" · "+r.train:"")+(r.low?" · 低仰角，需另查山稜遮蔽":"");
  rd("railLightAim").textContent="機位："+spot.label+" · 鏡頭朝向 "+(Number.isFinite(aim)?aim.toFixed(0)+"°":"未取得")+"（真北0°）";
  out.replaceChildren();windowOut.replaceChildren();
  const sample=railSunSample(spot,date.value,planner.minutes,aim,travel);
  out.append(make("p",sample?describe(sample):"所選日期、時間或方位無法驗證"));
  if(rd("railTravelBearing").value!==""&&railAngularDifference(travel,0)===null)out.append(make("small","行進方位需為0–360°；未判斷車頭或車側受光。"));
  const begin=rd("railLightBegin").value,end=rd("railLightEnd").value;
  if(railLightImported){
    const current=railCurrentSchedule(),record=railLightImported,section=current?.sections.find(x=>x.key===record.key&&x.begin===record.begin&&x.end===record.end&&x.from===record.from&&x.to===record.to);
    if(!current||current.date!==record.date||current.no!==record.no||!section||date.value!==record.date||begin!==record.begin||end!==record.end){
      rd("railLightSource").textContent="TDX 原表定資料過期、車次已更換或資料不符；重新套用有效表定區間，或編輯成手動時段。";
      return;
    }
    rd("railLightSource").textContent=record.no+" 次表定區間 · "+record.from+" → "+record.to;
  }else rd("railLightSource").textContent="手動時段：請以官方表定離站及下一停靠站到站時間為準。";
  if(!begin&&!end){windowOut.textContent="選填表定區間，可比較起點、中點及終點的光向。";return}
  if(!rd("railLightConfirmed").checked){windowOut.textContent="尚未核對機位位於該站間同一路段，不提供時段分析。";return}
  const samples=railLightSamples(spot,date.value,begin,end,aim,travel,true);
  if(!samples.length){windowOut.textContent="無有效同日區間（不得跨午夜、須起點早於終點且最多6小時）。";return}
  windowOut.append(make("strong","表定區間 "+begin+"–"+end+"（不是機位通過時間）"));
  for(const r of samples)windowOut.append(make("div",describe(r)));
  windowOut.append(make("p","僅三個時間樣本；運行、光路、地形與實際車輛位置仍需現場及官方公告確認。"));
}
