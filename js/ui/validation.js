// Deliberately no localStorage, cookies, uploads, API, analytics or background capture.
let validationRows=[];
const validationLabels={dawn:"晨光",dusk:"夕光",night:"銀河",fire:"火燒雲",sea:"雲海",astro:"銀河",
  "seen":"觀察到","not-seen":"未觀察到","uncertain":"無法確認"};
const validationEvidenceLabels={"unknown":"未指定","in-person":"現場目視","photo":"照片紀錄","public-camera":"公開監視影像"};
const validationLocalInput=ms=>new Date(ms+28800000).toISOString().slice(0,16);
const validationSources={"om-summary":"Open-Meteo 全台摘要","om-point":"Open-Meteo 單點預報"};
function validationCaptureMessage(input){
  const record=validationCapture(input);
  if(!record)return "未保存：僅接受預設機位、有效且未開始的預報時段。";
  try{validationRows=validationMerge(validationRows,[record]);renderValidationJournal();return "已暫存；請到拍攝條件的私密出景紀錄匯出檔案。"}
  catch(e){return e.message}
}
function recordOutlookValidation(row){
  const risk=/有霧或結露風險|降雨風險/.test(row.reason||"");
  if(row.reason&&!risk)return "未保存：目前不是有效評分或已確認的氣象風險。";
  return validationCaptureMessage({spot:compareSpotKey(row.spot),date:row.date,minute:row.min,period:row.part,
    source:row.source,received:row.received,fire:row.fire,sea:row.sea,astro:null,risk:risk?"weather":"none"});
}
function recordNightValidation(){
  const status=document.getElementById("validationNightStatus");
  const {spot,date,minutes}=planner,w=currentWxData;
  const hh=Math.floor(minutes/60)*60;
  // Only the exact selected, still-future hour from the existing moonless window.
  const scores=moonlessForecastHours(spot,date,{start:hh,end:hh},w);
  const score=scores.find(x=>x.min===hh);
  const samePoint=w&&(wxCache.get(weatherPointKey(spot.lat,spot.lon))===w||spotWeekCache.get(compareSpotKey(spot))?.hourly===w);
  if(!samePoint||!validationSpot(compareSpotKey(spot))||w?._source!=="Open-Meteo"||!score){
    status.textContent="未保存：請選預設機位，且未來整點須符合無月光銀河條件並有有效預報。";return;
  }
  status.textContent=validationCaptureMessage({spot:compareSpotKey(spot),date,minute:hh,period:"night",source:"om-point",
    received:w._received,fire:null,sea:null,astro:score.score,risk:score.fog?"fog":"none"});
}
function renderValidationJournal(){
  const panel=document.getElementById("validationPanel");
  if(!panel?.open)return;
  const root=document.getElementById("validationRows"),count=document.getElementById("validationCount");
  const observed=validationRows.filter(r=>Object.values(r.observations).some(Boolean)).length;
  count.textContent=validationRows.length+" 筆預報 · "+observed+" 筆已填觀測（非命中率）";
  document.getElementById("validationExport").disabled=!validationRows.length;
  renderValidationSummary();
  root.replaceChildren();
  const make=(tag,txt)=>{const n=document.createElement(tag);n.textContent=txt;return n};
  for(const r of validationRows){
    const card=make("div","");card.className="validation-entry";
    card.append(make("strong",validationSpot(r.spot).name+" · "+validationLabels[r.period]),
      make("div",r.date+" "+fmtMinToHHMM(r.minute)+"（台灣時間）"),
      make("small",validationSources[r.source]+" · 取得 "+twStamp(r.received)+" · 保存 "+twStamp(r.saved)));
    const scores=[["fire",r.fire],["sea",r.sea],["astro",r.astro]].filter(([,v])=>v!==null).map(([k,v])=>validationLabels[k]+" "+v+" 分").join("／");
    card.append(make("div",r.risk==="weather"?"氣象風險，不排名":scores+(r.risk==="fog"?" · 霧或結露風險，不推薦":"")));
    const ended=Date.now()>=validationWindow(r.date,r.minute,r.period).end;
    if(!ended)card.append(make("small","時段結束後才可登記觀測。"));
    for(const kind of validationKinds(r)){
      const label=make("label",validationLabels[kind]+"　");
      const select=document.createElement("select");
      select.append(new Option("尚未核對",""),...VALIDATION_OUTCOMES.map(s=>new Option(validationLabels[s],s)));
      select.value=r.observations[kind]?.state||"";
      select.options[0].disabled=true;select.disabled=!ended;
      select.onchange=()=>{
        const next=validationObserve(r,kind,select.value);
        if(next){validationRows=validationRows.map(x=>x===r?next:x);renderValidationJournal()}
      };
      label.append(select);card.append(label);
      const observation=r.observations[kind];
      if(observation){
        card.append(make("small",validationLabels[kind]+"觀測登記："+twStamp(observation.logged)+"（台灣時間）"),
          make("small","實際觀測："+(observation.observed===null?"未提供":twStamp(observation.observed))+" · 證據來源："+validationEvidenceLabels[observation.evidence]));
        const actual=document.createElement("input"),evidence=document.createElement("select");
        const timeLabel=make("label","實際觀測時間（台灣時間，選填） ");
        actual.type="datetime-local";
        const window=validationWindow(r.date,r.minute,r.period);
        actual.min=validationLocalInput(window.start);
        actual.max=validationLocalInput(window.end);
        actual.value=observation.observed===null?"":validationLocalInput(observation.observed);
        timeLabel.append(actual);card.append(timeLabel);
        const evidenceLabel=make("label","證據來源（選填） ");
        evidence.append(...VALIDATION_EVIDENCE.map(k=>new Option(validationEvidenceLabels[k],k)));
        evidence.value=observation.evidence;
        evidenceLabel.append(evidence);card.append(evidenceLabel);
        const save=make("button","儲存觀測時間及來源"),status=make("small","");
        save.type="button";save.className="btn-tool";status.setAttribute("role","status");
        save.onclick=()=>{
          const observed=actual.value?Date.parse(actual.value+":00+08:00"):null;
          const next=validationRecord({...r,observations:{...r.observations,[kind]:{...observation,observed,evidence:evidence.value}}});
          if(!next){status.textContent="未保存：實際時間須位於此預報時段內。";return}
          validationRows=validationRows.map(x=>x===r?next:x);renderValidationJournal();
        };
        card.append(save,status);
      }
    }
    const remove=make("button","移除此筆暫存");remove.type="button";remove.className="btn-tool";
    remove.onclick=()=>{validationRows=validationRows.filter(x=>x!==r);renderValidationJournal()};
    card.append(remove);root.append(card);
  }
}
function exportValidationJournal(){
  if(!validationRows.length)return;
  const url=URL.createObjectURL(new Blob([validationStringify(validationRows)],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download="tw-sunsurveyor-validation.json";a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  document.getElementById("validationStatus").textContent="已要求下載；請妥善保存本機檔案。";
}
async function importValidationJournal(input){
  const f=input.files?.[0],status=document.getElementById("validationStatus");
  if(!f)return;
  input.value="";
  try{
    if(f.size>VALIDATION_BYTES)throw Error("檔案過大");
    // Await file input before reading the current journal; edits and other imports
    // may complete during file I/O. The synchronous merge remains atomic.
    const incoming=validationParse(await f.text());
    const next=validationMerge(validationRows,incoming);
    validationRows=next;renderValidationJournal();
    status.textContent="已載入本機檔案；未傳送任何資料。";
  }catch(e){status.textContent="匯入失敗："+e.message}
}

function renderValidationSummary(){
  const root=document.getElementById("validationSummary"),groups=validationSummary(validationRows);
  root.replaceChildren();
  if(!groups.length){root.textContent="尚無預報樣本；匯入或暫存後顯示。";return}
  const make=(tag,txt)=>{const el=document.createElement(tag);el.textContent=txt;return el};
  for(const g of groups){
    const section=make("div","");section.className="validation-entry";
    section.append(make("strong",validationLabels[g.kind]+" · "+validationSources[g.source]),
      make("small",g.lead==="within-day"?"預報取得於時段開始前 24 小時內":"預報取得於時段開始前超過 24 小時"));
    for(const [key,label] of [["high","80 分以上"],["low","未滿 80 分"],["risk","已知氣象／霧風險"]]){
      const b=g[key],total=Object.values(b).reduce((a,n)=>a+n,0);
      if(!total)continue;
      section.append(make("div",label+"："+total+" 筆｜看到 "+b.seen+"／未看到 "+b.unseen+
        "／不確定 "+b.uncertain+"／未登記 "+b.unlogged+"／時段未結束 "+b.future));
    }
    root.append(section);
  }
}
