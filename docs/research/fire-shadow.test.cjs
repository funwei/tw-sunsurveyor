const a=require("node:assert/strict"),F=require("./fire-shadow.js");
const S=(l0,m0,h0,l=0,m=0,h=h0)=>F.DISTANCES.map((d,i)=>i?{low:l,mid:m,high:h}:{low:l0,mid:m0,high:h0});
const at=(...x)=>F.evaluate(S(...x)).index;
a.ok(Math.abs(F.rayHeight(8,0,-2)-8)<1e-9);
a.equal(at(0,0,0),0,"無雲沒有畫布");
a.equal(at(0,0,100),100,"滿天高雲且光路開，不因 >70% 扣分");
a.ok(at(0,100,50)<=100&&F.evaluate(S(0,100,50)).canvas==="mid","中雲滿：畫布是中雲，不是被擋的高雲");
a.equal(at(100,0,100),0,"本地低雲滿，看不到");
a.ok(at(0,0,50,90)<at(0,0,50)&&at(0,0,50,90)>0,"遠端低雲減分，但不歸零");
a.ok(at(0,0,50,0,90)<at(0,0,50,90),"對高雲而言，遠端中雲比低雲更會擋光");
a.ok(at(0,35,0,90)<at(0,35,0),"遠端低雲會擋中雲的光");
const miss=S(0,0,50);miss[3].low=null;const r=F.evaluate(miss);a.equal(r.index,null);a.equal(r.status,"insufficient");
let p=at(0,0,50,0,0);for(let l=0;l<=100;l++){const v=at(l,0,50);a.ok(p-v<=1.01,"連續，不跳分");p=v}
for(const [n,x] of Object.entries({理想:[0,0,50],滿天高雲:[0,0,100],中雲100高雲50:[0,100,50],遠端低雲90:[0,0,50,90],遠端中雲90:[0,0,50,0,90],中雲35:[0,35,0],本地低雲60:[60,0,50],中雲35遠端低雲90:[0,35,0,90]}))console.log(n,JSON.stringify(F.evaluate(S(...x))));
