export async function fetchJsonWithTimeout(url, timeoutMs = 4500, options = {}) {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    clearTimeout(tid);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    clearTimeout(tid);
    throw err;
  }
}

export async function fetchPointElevation(lat, lon) {
  try {
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}`;
    const j = await fetchJsonWithTimeout(url, 4000);
    const val = j?.elevation?.[0];
    if (typeof val === "number" && Number.isFinite(val)) return Math.round(val);
  } catch {}
  return 0;
}
