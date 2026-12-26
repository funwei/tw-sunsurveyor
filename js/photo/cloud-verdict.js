(function (root) {
  'use strict';
  const valid = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
  const pct = v => valid(v) ? `${Math.round(v)}%` : '–%';
  const layers = s => `低雲 ${pct(s?.cloud_cover_low)} ／ 中雲 ${pct(s?.cloud_cover_mid)} ／ 高雲 ${pct(s?.cloud_cover_high)}`;

  // 以完全相同的時間字串取值（兩個請求須用同一 timezone），不退回鄰近小時
  function atTime(hourly, time) {
    const i = hourly?.time?.indexOf(time) ?? -1;
    if (i < 0) return null;
    const get = k => hourly[k]?.[i] ?? null;
    return {
      cloud_cover: get('cloud_cover'),
      cloud_cover_low: get('cloud_cover_low'),
      cloud_cover_mid: get('cloud_cover_mid'),
      cloud_cover_high: get('cloud_cover_high')
    };
  }

  // 門檻為暫定經驗規則，未經實景統計驗證
  function judge(local, remote) {
    const t = local?.cloud_cover, l = local?.cloud_cover_low, m = local?.cloud_cover_mid,
      h = local?.cloud_cover_high, rl = remote?.cloud_cover_low, rm = remote?.cloud_cover_mid;
    if (![t, l, m, h, rl, rm].every(valid)) return { code: 'nodata', label: '資料不足', color: 'gray' };
    if (l >= 80 || m >= 80 || rl >= 80 || rm >= 80 || (t >= 90 && h < 20))
      return { code: 'blocked', label: '蓋頂／機會低', color: 'red' };
    if (h >= 30 && h <= 70 && l < 20 && m < 30 && rl < 20 && rm < 30)
      return { code: 'promising', label: '火燒雲有戲', color: 'orange' };
    return { code: 'watch', label: '局部有機會／觀望', color: 'yellow' };
  }

  const api = { judge, atTime, layers, pct };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CloudVerdict = api;
})(globalThis);
