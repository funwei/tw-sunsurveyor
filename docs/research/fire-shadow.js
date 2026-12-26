// 火燒雲 V2 候選（Shadow Mode）。純函式：不發請求、不碰 UI、不影響 V1。
// 幾何為物理關係；雲層代表高度與「覆蓋率＝不透光比例」是未驗證假設。index 不是機率。
(function (root) {
  "use strict";
  const R_EFF = 6371 * 7 / 6;                 // km，以 7/6 倍地球半徑近似一般大氣折射
  const DISTANCES = [0, 50, 120, 200, 280];   // km，沿太陽方位
  // 雲底由下方受光的時段。只看最有利的一刻會讓遠端遮蔽失效，所以取整段平均。
  const SUN_ALTS = { high: [-1, -1.5, -2, -2.5], mid: [-0.5, -1, -1.5] };
  const CANVAS = { high: 8, mid: 4 };         // km，代表高度（假設）
  const rad = Math.PI / 180;
  const ok = v => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100;

  // 照到雲底 h 的光線，在往太陽方向 d km 處離地多高
  function rayHeight(h, d, sunAlt) { return h + d * Math.tan(sunAlt * rad) + d * d / (2 * R_EFF); }
  // Open-Meteo 分層：低 <2 km、中 2–6 km、高 >6 km
  function layerAt(z) { return z <= 0 ? "ground" : z < 2 ? "low" : z < 6 ? "mid" : "high"; }

  // samples 與 DISTANCES 同順序：[{low,mid,high}, ...]，單位 %
  function evaluate(samples) {
    const missing = [];
    DISTANCES.forEach((d, i) => ["low", "mid", "high"].forEach(k => { if (!ok(samples?.[i]?.[k])) missing.push(d + ":" + k); }));
    if (missing.length) return { status: "insufficient", index: null, missing };
    const here = samples[0], open = v => 1 - v / 100;
    // 從地面看得到這層雲的比例
    const seen = { high: here.high / 100 * open(here.mid) * open(here.low), mid: here.mid / 100 * open(here.low) };
    const result = {};
    for (const canvas of ["high", "mid"]) {
      const lights = SUN_ALTS[canvas].map(sunAlt => {
        let light = 1;
        for (let i = 1; i < DISTANCES.length; i++) {
          const layer = layerAt(rayHeight(CANVAS[canvas], DISTANCES[i], sunAlt));
          if (layer === "ground") return 0;
          if (layer !== canvas) light = Math.min(light, open(samples[i][layer]));
        }
        return light;
      });
      const light = lights.reduce((a, b) => a + b, 0) / lights.length;
      result[canvas] = { index: Math.round(100 * seen[canvas] * light), seen: +seen[canvas].toFixed(2), light: +light.toFixed(2) };
    }
    const canvas = result.high.index >= result.mid.index ? "high" : "mid";
    const index = result[canvas].index;
    return { status: "ok", index, canvas: index ? canvas : null, high: result.high, mid: result.mid };
  }
  const api = { DISTANCES, SUN_ALTS, rayHeight, layerAt, evaluate };
  if (typeof module === "object" && module.exports) module.exports = api; else root.FireShadow = api;
})(globalThis);
