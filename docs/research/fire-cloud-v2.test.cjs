const test=require("node:test"), a=require("node:assert/strict");
const F=require("./fire-cloud-v2.js");
const samples=(local,far=local)=>[0,50,100,150].map((distanceKm,i)=>({distanceKm,...(i?far:local)}));
const score=(local,far)=>F.scoreSunsetFireCloudV2({samples:samples(local,far),rain:0,visibilityKm:30});
test("乾燒封頂",()=>a.ok(score({low:0,mid:0,high:0}).score<=45));
test("厚雲牆封頂",()=>a.ok(score({low:0,mid:32,high:50},{low:95,mid:90,high:100}).score<=25));
test("近端遮蔽降低畫布",()=>a.ok(score({low:100,mid:100,high:100}).score<45));
test("理想薄雲代理值較高",()=>a.ok(score({low:0,mid:32,high:50},{low:0,mid:0,high:0}).score>=80));
test("缺測及非法值禁止評分",()=>{
  for(const v of [null,undefined,NaN,Infinity,-1,101,"50"]){
    const s=samples({low:0,mid:32,high:50});s[2].low=v;
    const r=F.scoreSunsetFireCloudV2({samples:s,rain:0,visibilityKm:30});
    a.equal(r.score,null);a.equal(r.downgraded,true);a.equal(r.rankEligible,false);
  }
});
test("取樣與批次座標保留映射",()=>{
  const s=F.buildAzimuthSamples(25,121,270);
  a.deepEqual(s.map(x=>x.distanceKm),[0,50,100,150]);
  const b=F.buildOpenMeteoBatchUrl([...s,s[0]]);
  a.equal(b.unique.length,4);a.equal(new URL(b.url).searchParams.get("cell_selection"),"nearest");
  a.throws(()=>F.buildAzimuthSamples(NaN,121,0));
});
test("跨日完整時間戳及錯位陣列",()=>{
  const time=["2026-12-28T23:00","2026-12-29T00:00","2026-12-29T01:00"];
  const rows=F.selectWindow({time,cloud_cover_low:[1,2,3],cloud_cover_mid:[4]},Date.parse("2026-12-29T00:00:00+08:00"));
  a.equal(rows.length,3);a.equal(rows[1].low,2);a.equal(rows[1].mid,null);
  a.deepEqual(F.selectWindow({time:[time[0],time[0]]},Date.parse(time[0]+":00+08:00")),[]);
});
test("多模型須明確映射",()=>{
  const rows=F.selectWindow({time:["2026-12-29T00:00"],cloud_cover_low_ecmwf:[7]},
    Date.parse("2026-12-29T00:00:00+08:00"),{cloud_cover_low:"cloud_cover_low_ecmwf"});
  a.equal(rows[0].low,7);
});
test("快取合併請求、過期、失敗與容量",async()=>{
  let now=0,calls=0;
  const c=F.createBatchCache(()=>now), load=async()=>++calls;
  a.deepEqual(await Promise.all([c.get("a",load),c.get("a",load)]),[1,1]);
  now=30*60000;a.equal(await c.get("a",load),2);
  await a.rejects(c.get("bad",async()=>{throw Error("timeout")}));
  a.equal(await c.get("bad",load),3);
  for(let i=0;i<100;i++)await c.get(String(i),load);
  const before=calls;await c.get("a",load);a.equal(calls,before+1);
});
