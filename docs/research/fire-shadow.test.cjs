// 離線研究測試：不連網、不載入網站程式。只驗證計算，不驗證預報準確度。
const a = require("node:assert/strict"), test = require("node:test"), fs = require("node:fs"), path = require("node:path");
const F = require("./fire-shadow.js");
const S = (here, far) => F.DISTANCES.map((_, i) => { const [low, mid, high] = i ? far : here; return { low, mid, high }; });
const ev = (here, far) => F.evaluate(S(here, far));

test("同層雲：不假設完全透光，並標示厚度未知", () => {
  const clear = ev([0, 0, 50], [0, 0, 0]), blocked = ev([0, 0, 50], [0, 0, 100]);
  a.deepEqual([clear.min, clear.max], [50, 50]); a.deepEqual(clear.unknown, []);
  a.equal(blocked.max, 50); a.equal(blocked.min, 0); a.deepEqual(blocked.unknown, ["same-layer-optical-depth"]);
  const mid = ev([0, 40, 0], [0, 100, 0]);
  a.ok(mid.min < mid.max); a.deepEqual(mid.unknown, ["same-layer-optical-depth"]);
  let last = 50; for (let h = 0; h <= 100; h++) { const v = ev([0, 0, 50], [0, 0, h]).min; a.ok(v <= last + 1e-9, "同層雲越多，下限不會變高"); last = v; }
});

test("太陽高度角與地球曲率：與球面幾何一致", () => {
  const R = F.R_EFF;
  for (const h of [4, 8, 10]) for (const alt of [0, -0.5, -1, -1.5, -2, -2.5]) {
    a.equal(F.rayHeight(h, 0, alt), h);
    for (const d of [30, 50, 120, 200, 280]) {
      const phi = d / R, e = alt * Math.PI / 180;           // 直線光路的精確球面解
      const exact = (R + h) * Math.cos(e) / Math.cos(phi + e) - R;
      a.ok(Math.abs(exact - F.rayHeight(h, d, alt)) < 0.08, [h, alt, d, exact, F.rayHeight(h, d, alt)].join());
    }
  }
  a.ok(F.rayHeight(8, 200, 0) > 8, "太陽在地平線時，曲率使遠端光線離地更高");
  a.ok(F.rayHeight(8, 200, -2) < F.rayHeight(8, 200, -1), "太陽越低，光線越貼近地面");
  const low = -R * Math.tan(-2 * Math.PI / 180);
  a.ok(F.rayHeight(8, low, -2) < F.rayHeight(8, low - 20, -2) && F.rayHeight(8, low, -2) < F.rayHeight(8, low + 20, -2), "最低點位置");
});

test("雲層邊界", () => {
  a.deepEqual([-1, 0, 0.01, 1.999, 2, 5.999, 6, 12, NaN].map(F.layerAt), ["ground", "ground", "low", "low", "mid", "mid", "high", "high", "ground"]);
});

test("缺失與非法數值：不評分，不當成 0", () => {
  for (const bad of [null, undefined, NaN, Infinity, -1, 100.1, "50", ""]) for (const k of ["low", "mid", "high"]) {
    const s = S([0, 0, 50], [0, 0, 0]); s[3][k] = bad;
    const r = F.evaluate(s);
    a.equal(r.status, "insufficient"); a.equal(r.min, null); a.equal(r.max, null); a.deepEqual(r.missing, ["200:" + k]);
  }
  for (const bad of [null, undefined, [], S([0, 0, 50], [0, 0, 0]).slice(0, 4)]) a.equal(F.evaluate(bad).status, "insufficient");
});

test("範圍、連續性與邊界", () => {
  const base = [30, 20, 60, 25, 35, 45], split = v => ev(v.slice(0, 3), v.slice(3));
  for (let i = 0; i < 6; i++) {
    let prev = null;
    for (let x = 0; x <= 100; x += 0.5) {
      const v = [...base]; v[i] = x; const r = split(v);
      a.ok(0 <= r.min && r.min <= r.max && r.max <= 100);
      if (prev) for (const k of ["min", "max"]) a.ok(Math.abs(r[k] - prev[k]) <= 0.7, "雲量變 0.5% 不可跳分");
      prev = r;
    }
  }
  a.equal(ev([0, 0, 0], [0, 0, 0]).max, 0, "無雲沒有畫布");
  a.equal(ev([100, 0, 100], [0, 0, 0]).max, 0, "本地低雲滿，看不到高雲");
  a.equal(ev([0, 0, 100], [0, 0, 0]).min, 100, "滿天高雲且光路無雲");
  a.ok(ev([0, 0, 50], [0, 90, 0]).max < ev([0, 0, 50], [90, 0, 0]).max, "照高雲的光線先遇到中雲");
});

test("研究程式不發請求，也不依賴瀏覽器", () => {
  a.ok(!/fetch|XMLHttpRequest|https?:|document|window/.test(fs.readFileSync(path.join(__dirname, "fire-shadow.js"), "utf8")));
});
