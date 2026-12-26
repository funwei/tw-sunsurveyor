// 讀取每筆官方頁，列出頁面實際嵌入的影像，並查 YouTube 是否允許嵌入。只讀公開頁，不需金鑰。
// 結果寫到 data/scenic-camera-scan.json 供人工核對；不直接改 js/data/scenic-cameras.js。
import fs from "node:fs";
import vm from "node:vm";
const cams = vm.runInNewContext(fs.readFileSync("js/data/scenic-cameras.js", "utf8") + ";SCENIC_CAMERAS");
const wait = ms => new Promise(r => setTimeout(r, ms));
const UA = { "User-Agent": "Mozilla/5.0 (TW-SunSurveyor camera link check; +https://github.com/funwei/tw-sunsurveyor)" };
async function get(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
      if (r.status < 500) return { status: r.status, body: await r.text() };
    } catch (e) { if (i === 2) return { status: 0, body: "", error: String(e.cause?.code || e.message) }; }
    await wait(1500);
  }
  return { status: 0, body: "" };
}
const out = [];
for (const c of cams) {
  if (c.image) continue;
  const row = { name: c.name, county: c.county, page: c.page };
  const r = await get(c.page);
  row.http = r.status; if (r.error) row.error = r.error;
  const html = r.body.replace(/&amp;/g, "&");
  row.frames = [...new Set([...html.matchAll(/<(?:iframe|video|source|embed)[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi)].map(m => m[1].split("?")[0]))].filter(u => !/google\.com\/maps/.test(u)).slice(0, 8);
  row.youtube = [...new Set([...html.matchAll(/(?:youtube(?:-nocookie)?\.com\/(?:embed\/|live\/|watch\?v=)|youtu\.be\/)([\w-]{11})(?![\w-])/g)].map(m => m[1]))];
  row.videos = [];
  for (const id of row.youtube.slice(0, 6)) {
    const o = await get("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + id));
    let j = {}; try { j = JSON.parse(o.body); } catch {}
    row.videos.push({ id, oembed: o.status, title: j.title, author: j.author_name, author_url: j.author_url });
  }
  out.push(row);
  await wait(400);
}
fs.writeFileSync("data/scenic-camera-scan.json", JSON.stringify({ scanned: new Date().toISOString(), rows: out }, null, 1) + "\n");
console.log(out.length, "pages;", out.filter(r => r.videos.some(v => v.oembed === 200)).length, "with embeddable video");
