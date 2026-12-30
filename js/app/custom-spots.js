// Local custom-spot JSON: project known fields only. No upload, no URL lookup.
const MAX_CUSTOM_SPOTS=500,MAX_SPOT_JSON_BYTES=512*1024,MAX_SPOT_NAME=120;
const CUSTOM_FOCALS=new Set(["14","16","24","35","50","70","105","200","400"]);
function supportedSpotFocal(value){
  return value!==null&&value!==undefined&&CUSTOM_FOCALS.has(String(value))?String(value):null;
}
function normalizeCustomSpot(s){
  if(!s||typeof s!=="object"||Array.isArray(s))throw Error("機位必須為物件");
  const name=typeof s.name==="string"?s.name.trim():"";
  if(!name||name.length>MAX_SPOT_NAME||/[\x00-\x1f\x7f]/.test(name))throw Error("名稱缺少、過長或含控制字元");
  const {lat,lon}=s;
  if(!Number.isFinite(lat)||lat< -90||lat>90||!Number.isFinite(lon)||lon< -180||lon>180)throw Error("經緯度不是有效數字");
  const elev=s.elev??null,az=s.az??null,focal=s.focal??null;
  if(elev!==null&&(!Number.isFinite(elev)||elev< -500||elev>9000))throw Error("海拔超出有效範圍");
  if(az!==null&&(!Number.isFinite(az)||az<0||az>360))throw Error("朝向超出 0–360°");
  if(focal!==null&&!((typeof focal==="string"||Number.isFinite(focal))&&CUSTOM_FOCALS.has(String(focal))))throw Error("焦距不在支援選單內");
  return {name,lat,lon,elev,az:az===null?null:Math.round(az)%360,focal:focal===null?null:String(focal)};
}
function normalizeSpotList(value){
  if(!Array.isArray(value)||value.length>MAX_CUSTOM_SPOTS)throw Error("格式必須是機位陣列，最多 "+MAX_CUSTOM_SPOTS+" 筆");
  return value.map((s,i)=>{try{return normalizeCustomSpot(s)}catch(e){throw Error("第 "+(i+1)+" 筆："+e.message)}});
}
function parseSpotFile(text){
  if(typeof text!=="string"||new TextEncoder().encode(text).length>MAX_SPOT_JSON_BYTES)throw Error("機位檔案最多 512 KB");
  let value;try{value=JSON.parse(text.replace(/^\uFEFF/,""))}catch{throw Error("JSON 格式錯誤")}
  return normalizeSpotList(value);
}
function restoreCustomSpotList(raw){
  if(raw===null||raw===undefined)return {spots:[],issue:null};
  try{return {spots:parseSpotFile(raw),issue:null}}catch(e){
    // Keep the original file untouched. Recover valid rows only if the array
    // was within bounds; the original can be exported before explicit repair.
    let spots=[];
    try{
      if(typeof raw==="string"&&new TextEncoder().encode(raw).length<=MAX_SPOT_JSON_BYTES){
        const v=JSON.parse(raw.replace(/^\uFEFF/,""));
        if(Array.isArray(v)&&v.length<=MAX_CUSTOM_SPOTS)spots=v.flatMap(s=>{try{return [normalizeCustomSpot(s)]}catch{return []}});
      }
    }catch{}
    return {spots,issue:e.message};
  }
}
function planSpotImport(existing,incoming){
  const current=normalizeSpotList(existing),rows=normalizeSpotList(incoming),seen=new Set(current.map(x=>JSON.stringify(x)));
  const additions=[];let duplicate=0;
  for(const row of rows){
    const key=JSON.stringify(row);if(seen.has(key)){duplicate++;continue}seen.add(key);additions.push(row);
  }
  if(current.length+additions.length>MAX_CUSTOM_SPOTS)throw Error("合併後超過 "+MAX_CUSTOM_SPOTS+" 筆上限；原收藏不變");
  return {rows:[...current,...additions],added:additions.length,duplicate};
}
