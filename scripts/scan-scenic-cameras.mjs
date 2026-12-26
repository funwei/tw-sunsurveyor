// 讀取每筆官方頁，列出頁面實際嵌入的影像，並查 YouTube 是否允許嵌入。只讀公開頁，不需金鑰。
// 結果寫到 data/scenic-camera-status.json，網站載入後以此更新影片網址並標示失效；不改內建資料。
// 官方頁一時讀不到時保留上次結果；超過兩成讀不到就不寫檔，避免誤標大量故障。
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
const FILE = "data/scenic-camera-status.json";
let old = {}; try { old = JSON.parse(fs.readFileSync(FILE, "utf8")).items || {}; } catch {}
const items = {}; let pages = 0, failed = 0;
for (const c of cams) {
  if (c.image) continue;
  const key = c.county + "/" + c.name, before = old[key];
  pages++;
  const keep = why => { failed++; console.log("keep", key, why); if (before) items[key] = before; };
  const r = await get(c.page);
  await wait(400);
  if (r.status !== 200 || r.body.length < 500) { keep("page " + r.status); continue; }
  const ids = [...new Set([...r.body.matchAll(/(?:youtube(?:-nocookie)?\.com\/(?:embed\/|live\/|watch\?v=)|youtu\.be\/)([\w-]{11})(?![\w-])/g)].map(m => m[1]))].slice(0, 6);
  if (!ids.length) { items[key] = { state: "novideo" }; continue; }
  const checks = [];
  for (const id of ids) checks.push({ id, ...(await get("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + id))) });
  const good = checks.find(v => v.status === 200 && v.id === (before?.video || c.video)) || checks.find(v => v.status === 200);
  if (good) { let title = ""; try { title = JSON.parse(good.body).title; } catch {} items[key] = { state: "ok", video: good.id, title }; }
  else if (checks.every(v => [400, 404].includes(v.status))) items[key] = { state: "gone" };
  else if (checks.some(v => [401, 403].includes(v.status))) items[key] = { state: "blocked" };
  else keep("oembed " + checks.map(v => v.status));
}
console.log(pages, "pages,", failed, "unreadable,", Object.values(items).filter(v => v.state === "ok").length, "ok");
if (failed > pages * 0.2) { console.error("too many unreadable pages; status file unchanged"); process.exit(1); }
if (JSON.stringify(items) !== JSON.stringify(old))
  fs.writeFileSync(FILE, JSON.stringify({ version: 1, updated: new Date().toISOString(), items }, null, 1) + "\n");
