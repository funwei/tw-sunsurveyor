// Shared, bounded nationwide observing forecast. Public built-in locations only.
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const {loadContext,fetchBatch,validateBatch}=require("./photo-outlook.cjs");
// Include existing mountain destinations even when their names omit 星 or 銀河.
function starCandidates(spots){
  return spots.filter(s=>/銀河|星空|觀星|阿里山|二延平/.test(s.name));
}
async function build(){
  const ctx=loadContext(),spots=vm.runInContext("TAIWAN_SPOTS",ctx);
  const candidates=starCandidates(spots);
  const result=ctx.newOutlook();
  for(let i=0;i<candidates.length;i+=20){
    const batch=candidates.slice(i,i+20);
    const data=validateBatch(ctx,batch,await fetchBatch(ctx.outlookQuery(batch)),result.days);
    ctx.addOutlookBatch(result,batch,data);
  }
  if(!candidates.length||Object.keys(result.points).length!==candidates.length||
     !Object.values(result.points).some(p=>Object.values(p.nights).some(n=>n.some(x=>Number.isFinite(x.cloud)&&Number.isFinite(x.rain)))))
    throw Error("Incomplete observing snapshot");
  if(Date.now()-result.received>=30*60000)throw Error("Snapshot expired during refresh");
  const dest=path.resolve(__dirname,"../data/star-outlook.json"),temp=dest+".tmp";
  try{fs.writeFileSync(temp,JSON.stringify(result)+"\n");fs.renameSync(temp,dest)}finally{if(fs.existsSync(temp))fs.unlinkSync(temp)}
}
if(require.main===module)build().catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={build,starCandidates};
