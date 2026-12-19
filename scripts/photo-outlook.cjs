// Generate one shared snapshot from public built-in locations only.
const fs = require("node:fs");
const vm = require("node:vm");
const {execFileSync} = require("node:child_process");
const read = file => fs.readFileSync(file,"utf8");
const ctx = vm.createContext({URLSearchParams,
  RAD:Math.PI/180, DEG:180/Math.PI, astroThemeMode:"day",
  fmtMinToHHMM:m=>String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0")
});
for(const path of ["data/spots","map/astronomy","photo/scoring","photo/outlook-data"]) vm.runInContext(read("js/"+path+".js"),ctx);
const spots=vm.runInContext("TAIWAN_SPOTS",ctx);
const result=ctx.newOutlook();
for(let start=0;start<spots.length;start+=20){
  const batch=spots.slice(start,start+20);
  const raw=execFileSync("curl",["-fsSL","--max-time","30",ctx.outlookQuery(batch)],{encoding:"utf8",maxBuffer:4000000});
  ctx.addOutlookBatch(result,batch,JSON.parse(raw));
}
if(!ctx.hasOutlookData(result))throw Error("No usable samples");
const dest="data/photo-outlook.json";
fs.writeFileSync(dest+".tmp",JSON.stringify(result)+"\n");
fs.renameSync(dest+".tmp",dest);
console.log(spots.length,"locations",result.days);
