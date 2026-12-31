const test = require('node:test');
const assert = require('node:assert');
const { judge, atTime, layers, pct } = require('../js/photo/cloud-verdict.js');

const L = { cloud_cover: 50, cloud_cover_low: 0, cloud_cover_mid: 0, cloud_cover_high: 50 };
const R = { cloud_cover_low: 0, cloud_cover_mid: 0 };
const run = (l = {}, r = {}) => judge({ ...L, ...l }, { ...R, ...r }).code;

test('高雲 30–70 含邊界', () => {
  for (const [v, c] of [[20,'watch'],[29,'watch'],[30,'promising'],[70,'promising'],[71,'watch'],[80,'watch'],[90,'watch']])
    assert.equal(run({ cloud_cover_high: v }), c, `high=${v}`);
});
test('低雲 20、中雲 30 門檻', () => {
  assert.equal(run({ cloud_cover_low: 19 }), 'promising');
  assert.equal(run({ cloud_cover_low: 20 }), 'watch');
  assert.equal(run({}, { cloud_cover_low: 20 }), 'watch');
  assert.equal(run({ cloud_cover_mid: 30 }), 'watch');
  assert.equal(run({}, { cloud_cover_mid: 30 }), 'watch');
});
test('80% 蓋頂', () => {
  for (const k of ['cloud_cover_low', 'cloud_cover_mid']) {
    assert.equal(run({ [k]: 80 }), 'blocked');
    assert.equal(run({}, { [k]: 80 }), 'blocked');
  }
});
test('總雲 90 且高雲低於 20', () => {
  assert.equal(run({ cloud_cover: 90, cloud_cover_high: 19 }), 'blocked');
  assert.equal(run({ cloud_cover: 90, cloud_cover_high: 20 }), 'watch');
  assert.equal(run({ cloud_cover: 89, cloud_cover_high: 19 }), 'watch');
});
test('缺值優先於蓋頂', () => {
  for (const bad of [null, undefined, NaN, '50', -1, 101]) {
    assert.equal(run({ cloud_cover: bad, cloud_cover_low: 90 }), 'nodata');
    assert.equal(run({}, { cloud_cover_mid: bad }), 'nodata');
    assert.equal(pct(bad), '–%');
  }
  assert.equal(judge(null, null).code, 'nodata');
  assert.equal(pct(0), '0%');
  assert.equal(layers(null), '低雲 –% ／ 中雲 –% ／ 高雲 –%');
});
test('同時間取值，跨日不錯位', () => {
  const h = { time: ['2026-12-24T23:00', '2026-12-25T00:00'], cloud_cover_mid: [10, 40] };
  assert.equal(atTime(h, '2026-12-25T00:00').cloud_cover_mid, 40);
  assert.equal(atTime(h, '2026-12-25T00:00').cloud_cover_low, null);
  assert.equal(atTime(h, '2026-12-26T00:00'), null);
});

test('機位和遠端風險分開描述，不宣稱實際蓋頂', () => {
  const local={cloud_cover:60,cloud_cover_low:10,cloud_cover_mid:20,cloud_cover_high:50};
  const remote={cloud_cover_low:10,cloud_cover_mid:90,cloud_cover_high:40};
  assert.match(judge(local,remote).label,/遠端光路可能受阻/);
  assert.match(judge({...local,cloud_cover_mid:90},{...remote,cloud_cover_mid:10}).label,/機位雲量偏多/);
});
test('非整點檢查前後整點、跨日、安全降級，不補造缺值', () => {
  const {window:assess}=require('../js/photo/cloud-verdict.js');
  const time=['2026-12-26T23:00','2026-12-27T00:00'];
  const w={time,cloud_cover:[60,60],cloud_cover_low:[10,10],cloud_cover_mid:[20,20],cloud_cover_high:[50,50]};
  const far={...w,cloud_cover_mid:[20,90]};
  assert.equal(assess(w,far,'2026-12-26','23:00',-3).code,'promising');
  assert.equal(assess(w,far,'2026-12-26','23:59',-3).code,'blocked');
  assert.equal(assess(w,w,'2026-12-26','23:59',-3).code,'promising');
  assert.equal(assess(w,w,'2026-12-26','23:59',-7).code,'watch');
  assert.deepEqual(assess(w,w,'2026-12-26','23:59',-3).times,time);
  assert.equal(assess(w,{...w,time:[time[0]]},'2026-12-26','23:59',-3).code,'nodata');
});
test('缺少太陽高度不可當成地平線，正常 0° 及晨昏邊界仍可評估', () => {
  const {window:assess,liveScore,compactLabel}=require('../js/photo/cloud-verdict.js');
  const time=['2026-12-31T06:00','2026-12-31T07:00'];
  const w={time,cloud_cover:[60,60],cloud_cover_low:[10,10],cloud_cover_mid:[20,20],cloud_cover_high:[50,50]};
  const check=alt=>assess(w,w,'2026-12-31','06:39',alt);
  const fire={dataValid:true,score:90,fireScore:90,seaScore:40,tag:'晨昏霞光條件值得留意'};
  const sea={...fire,seaScore:95,tag:'高山雲海潛力'};
  for(const alt of [null,undefined,NaN,Infinity,false,'','0']){
    const v=check(alt);
    assert.equal(v.code,'nodata');
    assert.deepEqual(v.times,time);
    assert.equal(compactLabel(v,null,alt).label,'太陽位置未取得');
    assert.equal(liveScore(fire,v,false,alt).score,null);
    assert.equal(liveScore(sea,v,false,alt),sea);
    assert.equal(liveScore(fire,v,true,alt),fire);
  }
  for(const alt of [-6,0,6])assert.equal(check(alt).code,'promising');
});

test('高霞光分數不得覆蓋共同光路風險；雲海及星空維持原分數', () => {
  const {liveScore}=require('../js/photo/cloud-verdict.js');
  const score={dataValid:true,score:99,fireScore:99,seaScore:15,astroScore:0,tag:'🔥 晨昏霞光條件值得留意',verdict:'原文字'};
  for(const code of ['blocked','nodata','watch']){
    const v={code,label:'光路待確認'};
    assert.equal(liveScore(score,v,false,-3).score,null);
    assert.equal(liveScore(score,v,true,-3),score);
    assert.equal(liveScore(score,v,false,-20),score);
    const sea={...score,seaScore:99,tag:'高山雲海潛力'};
    assert.equal(liveScore(sea,v,false,-3),sea);
  }
  assert.equal(liveScore(score,{code:'promising'},false,-3),score);
});

test('前後整點有缺值時即使另一整點受阻也標示資料不足', () => {
  const {window:assess}=require('../js/photo/cloud-verdict.js');
  const w={time:['2026-12-26T23:00','2026-12-27T00:00'],cloud_cover:[60,60],cloud_cover_low:[10,10],cloud_cover_mid:[90,null],cloud_cover_high:[50,50]};
  assert.equal(assess(w,w,'2026-12-26','23:59',-3).code,'nodata');
});

test('非晨昏首頁只顯示一次總雲量，缺值不當零', () => {
  const {compactLabel}=require('../js/photo/cloud-verdict.js');
  const v={label:'霞光機會低',color:'red',times:['2026-12-27T22:00']};
  for(const total of [0,34,100]){
    for(const alt of [-40,30]){
      assert.equal(compactLabel(v,{cloud_cover:total},alt,{phase:'set'}).label,'非晨昏霞光時段');
    }
  }
  assert.match(compactLabel(v,{cloud_cover:null},-40,null).label,/資料不足/);
  assert.doesNotMatch(compactLabel(v,{cloud_cover:100},-40,{phase:'set'}).label,/日落|霞光機會低/);
  assert.match(compactLabel(v,null,30,null).label,/資料不足/);
  assert.equal(compactLabel(v,null,-3,null).label,v.label);
});

test('跨年光路只接受唯一對應的整點，時間欄異常不誤報', () => {
  const { window: assess } = require('../js/photo/cloud-verdict.js');
  const time = ['2026-12-31T23:00', '2027-01-01T00:00'];
  const w = { time, cloud_cover:[60,60], cloud_cover_low:[10,10], cloud_cover_mid:[20,20], cloud_cover_high:[50,50] };
  const dup = { ...w, time:[...time,time[1]], cloud_cover_low:[10,10,90], cloud_cover_mid:[20,20,20],
    cloud_cover:[60,60,95], cloud_cover_high:[50,50,50] };
  for (const bad of [dup, {...w,time:time[0]}, {...w,time:{}}]) {
    for (const [local,remote] of [[w,bad],[bad,w]]) {
      const v = assess(local,remote,'2026-12-31','23:59',-3);
      assert.equal(v.code,'nodata');
      assert.deepEqual(v.times,time);
    }
  }
  assert.equal(atTime({...w,time:time[0]},time[0]),null);
  assert.equal(assess(w,dup,'2026-12-31','23:00',-3).code,'promising');
  assert.equal(assess(w,w,'2026-12-31','23:59',-3).code,'promising');
});
