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
