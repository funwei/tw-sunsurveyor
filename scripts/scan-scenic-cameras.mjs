// Scan official pages conservatively. oEmbed metadata does not prove playback.
import fs from "node:fs";
import vm from "node:vm";
import { pathToFileURL } from "node:url";

export function selectStatus(page, checks, previous, builtinVideo) {
  const keep = () => previous || null;
  if (page.status !== 200 || page.body.length < 500 || /captcha|access denied|service unavailable|維護中/i.test(page.body)) return { item: keep(), uncertain: true };
  if (!checks.length) return { item: keep(), uncertain: true };
  const good = checks.find(v => v.status === 200 && v.valid && v.id === (previous?.video || builtinVideo))
    || (checks.length === 1 ? checks.find(v => v.status === 200 && v.valid) : null);
  if (!good) return { item: keep(), uncertain: true };
  return { item: { state: "ok", video: good.id, title: good.title }, uncertain: false };
}

export function tooManyChanges(old, next, total) {
  const keys = new Set([...Object.keys(old), ...Object.keys(next)]);
  let changed = 0;
  for (const k of keys) {
    if (old[k]?.state !== next[k]?.state || old[k]?.video !== next[k]?.video) changed++;
  }
  return total > 0 && changed > total * 0.2;
}

async function main() {
  const cams = vm.runInNewContext(fs.readFileSync("js/data/scenic-cameras.js", "utf8") + ";SCENIC_CAMERAS");
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const ua = { "User-Agent": "Mozilla/5.0 (TW-SunSurveyor camera link check; +https://github.com/funwei/tw-sunsurveyor)" };
  async function get(url) {
    for (let i = 0; i < 3; i++) {
      try {
        const r = await fetch(url, { headers: ua, signal: AbortSignal.timeout(20000) });
        if (r.status !== 429 && r.status < 500) return { status: r.status, body: await r.text() };
      } catch {}
      if (i < 2) await wait(1500);
    }
    return { status: 0, body: "" };
  }
  const file = "data/scenic-camera-status.json";
  let old = {};
  try { old = JSON.parse(fs.readFileSync(file, "utf8")).items || {}; } catch {}
  const items = { ...old };
  let pages = 0, uncertain = 0;
  for (const c of cams) {
    if (c.image || ["private","youtube"].includes(c.sourceType)) continue;
    pages++;
    const key = c.county + "/" + c.name;
    const page = await get(c.page);
    await wait(400);
    const ids = [...new Set([...page.body.matchAll(/(?:youtube(?:-nocookie)?\.com\/(?:embed\/|live\/|watch\?v=)|youtu\.be\/)([\w-]{11})(?![\w-])/g)].map(m => m[1]))].slice(0, 6);
    const checks = [];
    if (page.status === 200) for (const id of ids) {
      const r = await get("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + id));
      let meta = {}; try { meta = JSON.parse(r.body); } catch {}
      checks.push({ id, status: r.status, valid: meta.provider_name === "YouTube" && typeof meta.title === "string", title: meta.title });
      await wait(400);
    }
    const result = selectStatus(page, checks, old[key], c.video);
    if (result.uncertain) { uncertain++; console.log("keep", key); }
    if (result.item) items[key] = result.item;
  }
  console.log(pages, "pages,", uncertain, "uncertain");
  if (uncertain > pages * 0.2 || tooManyChanges(old, items, pages)) {
    console.error("Too many uncertain or changed entries; status file unchanged");
    process.exitCode = 1; return;
  }
  if (uncertain === 0 || JSON.stringify(items) !== JSON.stringify(old))
    fs.writeFileSync(file, JSON.stringify({ version: 1, updated: new Date().toISOString(), items }, null, 1) + "\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
