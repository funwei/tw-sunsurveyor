(function (root) {
  'use strict';
  const valid = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
  const pct = v => valid(v) ? `${Math.round(v)}%` : '–%';
  const layers = s => `低雲 ${pct(s?.cloud_cover_low)} ／ 中雲 ${pct(s?.cloud_cover_mid)} ／ 高雲 ${pct(s?.cloud_cover_high)}`;

  // 以完全相同的時間字串取值（兩個請求須用同一 timezone），不退回鄰近小時
  function atTime(hourly, time) {
    const times = hourly?.time;
    if (!Array.isArray(times) || typeof time !== 'string' || !time) return null;
    const i = times.indexOf(time);
    // 同一時刻若有多筆資料，無法確定應採哪一筆。
    if (i < 0 || times.indexOf(time, i + 1) !== -1) return null;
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
    const localBlocked = l >= 80 || m >= 80 || (t >= 90 && h < 20);
    const remoteBlocked = rl >= 80 || rm >= 80;
    if (localBlocked || remoteBlocked)
      return { code: 'blocked', label: localBlocked
        ? (remoteBlocked ? '機位及遠端雲量偏多／霞光機會低' : '機位雲量偏多／霞光機會低')
        : '遠端光路可能受阻／霞光機會低', color: 'red' };

    if (h >= 30 && h <= 70 && l < 20 && m < 30 && rl < 20 && rm < 30)
      return { code: 'promising', label: '火燒雲有戲', color: 'orange' };
    return { code: 'watch', label: '局部有機會／觀望', color: 'yellow' };
  }

  // Cloud coverage is an hourly snapshot, not a minute forecast. For an
  // intermediate time inspect both bounding samples, without interpolating.
  function window(local, remote, date, clock, sunAlt) {
    const stamp = date + 'T' + clock;
    const ms = Date.parse(stamp + ':00+08:00');
    if (!Number.isFinite(ms)) return { ...judge(null, null), times: [] };
    const floor = Math.floor(ms / 3600000) * 3600000;
    const times = [...new Set([floor, Math.ceil(ms / 3600000) * 3600000])]
      .map(t => new Date(t + 8 * 3600000).toISOString().slice(0, 16));
    if (!Number.isFinite(sunAlt)) return { ...judge(null, null), times };
    const results = times.map(t => judge(atTime(local, t), atTime(remote, t)));
    const blocked = results.find(v => v.code === 'blocked');
    let result = results.some(v => v.code === 'nodata') ? judge(null, null)
      : blocked || (results.every(v => v.code === 'promising') ? results[0]
      : { code: 'watch', label: '局部有機會／觀望', color: 'yellow' });
    if (result.code === 'promising' && !(sunAlt >= -6 && sunAlt <= 6))
      result = { code: 'watch', label: '局部有機會／觀望（非晨昏時段）', color: 'yellow' };
    return { ...result, times };
  }

  // Leave historical/offline scoring unchanged. Live霞光 guidance may not
  // present a high index as a recommendation when the common screen disagrees.
  function liveScore(score, verdict, night, sunAlt) {
    if (night || (Number.isFinite(sunAlt) && (sunAlt < -12 || sunAlt > 6)) || !score?.dataValid ||
      verdict.code === 'promising' || score.fireScore < 72 ||
      (score.seaScore !== null && score.seaScore >= score.fireScore) ||
      !score.tag.includes('晨昏霞光條件值得留意')) return score;
    return { ...score, score: null, color: verdict.code === 'blocked' ? '#f87171' : '#fbbf24',
      tag: '霞光暫不評分',
      verdict: verdict.label + '；光路初篩未通過，不顯示原霞光指數。雲量不是實測雲高或光路遮蔽。' };
  }
  // The adjacent compactTotal already displays the local percentage.
  function compactLabel(verdict, local, sunAlt, probe, date) {
    if (!Number.isFinite(sunAlt)) return {label:'太陽位置未取得',color:'gray'};
    if (sunAlt < -12 || sunAlt > 6) {
      const total=local?.cloud_cover;
      return {label:valid(total)?'非晨昏霞光時段':'非晨昏霞光時段 · 雲量資料不足',color:'gray'};
    }
    return {label:verdict.label+(probe?'（'+(probe.phase==='rise'?'日出':'日落')+' 50km初篩 · '+verdict.times.map(t=>t.startsWith(date)?t.slice(11):'隔日 '+t.slice(11)).join('／')+'）':''),color:verdict.color};
  }
  const api = { judge, atTime, layers, pct, window, liveScore, compactLabel };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CloudVerdict = api;
})(globalThis);
