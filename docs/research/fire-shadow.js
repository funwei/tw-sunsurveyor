// 火燒雲候選算法，僅供離線研究；網站不得載入。純函式，不發請求，未經實景驗證。
// 覆蓋率不等於光學厚度：資料沒有雲厚，不能判斷雲透不透光。
// 因此輸出範圍而非單一分數：
//   max：與畫布同層的雲視為完全透光
//   min：與畫布同層的雲視為完全不透光
// 其他雲層仍以「覆蓋率＝遮蔽比例」近似，這也是未驗證假設。範圍不是信賴區間，也不是機率。
(function (root) {
  "use strict";
  const R_EFF = 6371 * 7 / 6;                 // km，以 7/6 倍地球半徑近似一般大氣折射
  const DISTANCES = [0, 50, 120, 200, 280];   // km，沿太陽方位
  // 雲底由下方受光的時段。只看最有利的一刻會讓遠端遮蔽失效，所以取整段平均。
  const SUN_ALTS = { high: [-1, -1.5, -2, -2.5], mid: [-0.5, -1, -1.5] };
  const CANVAS = { high: 8, mid: 4 };         // km，代表高度（假設）
  const rad = Math.PI / 180;
  const ok = v => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100;
  const open = v => 1 - v / 100;
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const round = v => Math.round(v * 10) / 10;

  // 照到雲底 h 的光線，在往太陽方向 d km 處離地多高
  function rayHeight(h, d, sunAlt) { return h + d * Math.tan(sunAlt * rad) + d * d / (2 * R_EFF); }
  // Open-Meteo 分層：低 <2 km、中 2–6 km、高 ≥6 km
  function layerAt(z) { return !(z > 0) ? "ground" : z < 2 ? "low" : z < 6 ? "mid" : "high"; }

  function light(samples, canvas, sunAlt, sameLayerOpaque) {
    // 光線離開畫布後必先穿過同一層，即使第一個取樣點已降到下一層。
    let value = sameLayerOpaque ? open(samples[1][canvas]) : 1;
    for (let i = 1; i < DISTANCES.length; i++) {
      const layer = layerAt(rayHeight(CANVAS[canvas], DISTANCES[i], sunAlt));
      if (layer === "ground") return 0;
      if (layer !== canvas || sameLayerOpaque) value = Math.min(value, open(samples[i][layer]));
    }
    return value;
  }

  // samples 與 DISTANCES 同順序：[{low,mid,high}, ...]，單位 %
  function evaluate(samples) {
    const missing = [];
    DISTANCES.forEach((d, i) => ["low", "mid", "high"].forEach(k => { if (!ok(samples?.[i]?.[k])) missing.push(d + ":" + k); }));
    if (missing.length) return { status: "insufficient", min: null, max: null, missing };
    const here = samples[0];
    // 從地面看得到這層雲的比例（假設各層隨機重疊）
    const seen = { high: here.high / 100 * open(here.mid) * open(here.low), mid: here.mid / 100 * open(here.low) };
    const layers = {};
    for (const canvas of ["high", "mid"]) {
      const at = opaque => 100 * seen[canvas] * mean(SUN_ALTS[canvas].map(a => light(samples, canvas, a, opaque)));
      layers[canvas] = { min: round(at(true)), max: round(at(false)) };
    }
    const min = Math.max(layers.high.min, layers.mid.min), max = Math.max(layers.high.max, layers.mid.max);
    return { status: "ok", min, max, layers, unknown: max > min ? ["same-layer-optical-depth"] : [] };
  }
  const api = { R_EFF, DISTANCES, SUN_ALTS, CANVAS, rayHeight, layerAt, evaluate };
  if (typeof module === "object" && module.exports) module.exports = api; else root.FireShadow = api;
})(globalThis);
