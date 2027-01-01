// Shared display/scoring/export input guard. Missing and out-of-range data
// are never converted into zero or included in a photography score.
const PHOTO_WEATHER_LIMITS = {
  temperature_2m: [-100, 70], relative_humidity_2m: [0, 100],
  dew_point_2m: [-100, 70], precipitation_probability: [0, 100],
  cloud_cover_low: [0, 100], cloud_cover_mid: [0, 100], cloud_cover_high: [0, 100],
  wind_speed_10m: [0, 500], wind_direction_10m: [0, 360]
};
function photoWeatherKeys() { return Object.keys(PHOTO_WEATHER_LIMITS); }
function validPhotoWeatherValue(key, value) {
  const limits = PHOTO_WEATHER_LIMITS[key];
  return !!limits && Number.isFinite(value) && value >= limits[0] && value <= limits[1];
}

function computePhotographyScore(hourlyData, dateStr, hh, elev, remLow = null, sunAlt = 0, moonIllum = 0, moonAlt = -10, gcAlt = -10) {
  const noData = (tag, verdict) => ({
    score: null, fireScore: null, seaScore: null, astroScore: null,
    tag, verdict, color: "#94a3b8", isFog: false, dataValid: false
  });
  if (!hourlyData || !Array.isArray(hourlyData.time)) {
    return noData("⏳ 氣象資料不足", "尚未取得可用的逐時氣象資料；不計分，也不列入機位排名。");
  }
  const idx = findHourlyIndex(hourlyData, dateStr, hh);
  if (idx === -1) {
    return noData("📅 超出預報範圍", "所選日期或時刻不在目前預報資料範圍內；不計分。");
  }
  if (hourlyData.time.indexOf(hourlyData.time[idx], idx + 1) !== -1) {
    return noData("逐時預報重複", "所選整點有多筆預報，無法確認數值，不計分。");
  }
  // Layered cloud data is essential for these photography scores. Never fabricate
  // low/mid/high cloud cover from total cloud cover or silently substitute defaults.
  const required = photoWeatherKeys();
  const missing = required.filter(k => !Array.isArray(hourlyData[k]) || !validPhotoWeatherValue(k,hourlyData[k][idx]));
  if (missing.length) {
    const missingNames = missing.map(k => ({
      temperature_2m: "氣溫", relative_humidity_2m: "濕度", dew_point_2m: "露點",
      precipitation_probability: "降雨機率", cloud_cover_low: "低雲", cloud_cover_mid: "中雲",
      cloud_cover_high: "高雲", wind_speed_10m: "風速", wind_direction_10m: "風向"
    }[k] || k));
    return noData("⚠️ 預報欄位不完整", `缺少或異常的${missingNames.join("、")}資料；為避免錯誤評分，這個時段不列入排名。`);
  }

  const value = k => hourlyData[k][idx];
  const temp = value("temperature_2m");
  const rh = value("relative_humidity_2m");
  const dew = value("dew_point_2m");
  const pop = value("precipitation_probability");
  const total=hourlyData.cloud_cover?.[idx];
  const cTotal = Number.isFinite(total)&&total>=0&&total<=100 ? total : null;
  // External light-path samples follow the same missing/out-of-range guard.
  remLow=validPhotoWeatherValue("cloud_cover_low",remLow)?remLow:null;
  const cLow = value("cloud_cover_low");
  const cMid = value("cloud_cover_mid");
  const cHigh = value("cloud_cover_high");
  const windSpd = value("wind_speed_10m");
  const windDir = value("wind_direction_10m");
  // Optional aerosol optical depth (CAMS). Missing values are unknown, not zero.
  const aodRaw = hourlyData.aerosol_optical_depth?.[idx];
  const aod = Number.isFinite(aodRaw) && aodRaw >= 0 && aodRaw <= 10 ? aodRaw : null;
  // Heuristic haze penalties above AOD 0.25; thresholds are not calibrated.
  const hazeFire = aod === null ? 0 : Math.max(0, Math.min(10, (aod - 0.25) * 40));
  const hazeAstro = aod === null ? 0 : Math.max(0, Math.min(15, (aod - 0.25) * 60));

  const spread = Math.max(0, temp - dew);
  const lclAboveGround = spread * 125;
  const isFog = spread <= 1.5 || rh >= 96;
  const isNEMonsoon = windDir >= 30 && windDir <= 70 && windSpd >= 10;

  let fireScore = 50;
  if (cHigh >= 30 && cHigh <= 80) fireScore += 25;
  else if (cHigh > 80) fireScore += 10;
  else fireScore -= 10;
  if (cMid >= 15 && cMid <= 50) fireScore += 10;
  fireScore -= cLow * 0.45;
  fireScore -= hazeFire;
  if (remLow !== null && Number.isFinite(remLow)) {
    if (remLow < 20) fireScore += 20;
    else if (remLow >= 65) fireScore -= 35;
  }
  if (pop >= 50) fireScore -= 30;
  // Fire-cloud color is a twilight phenomenon; suppress misleading daytime/deep-night scores.
  if (!Number.isFinite(sunAlt) || sunAlt < -12 || sunAlt > 6) fireScore = 0;
  else fireScore = Math.max(5, Math.min(99, Math.round(fireScore)));

  let seaScore = Number.isFinite(elev) ? 20 : null;
  if (elev >= 600 && cLow >= 45) {
    seaScore = 55 + (cLow - 45) * 0.5;
    if (lclAboveGround <= 120) seaScore -= 40;
    else if (lclAboveGround >= 180 && lclAboveGround <= 450) seaScore += 18;
    if (isNEMonsoon) seaScore += 12;
  } else if (seaScore !== null && elev < 600) {
    seaScore = 15;
  }
  if (seaScore !== null) {
    if (pop >= 60) seaScore -= 25;
    seaScore = Math.max(5, Math.min(99, Math.round(seaScore)));
  }

  let astroScore = 95 - cLow * 0.85 - cMid * 0.55 - cHigh * 0.25;
  if (moonAlt > 0) astroScore -= (moonIllum * 0.45);
  if (gcAlt > 5) astroScore += 8;
  astroScore -= hazeAstro;
  if (pop >= 40) astroScore -= 35;
  astroScore = Math.max(0, Math.min(99, Math.round(astroScore)));

  if(sunAlt > -18 || gcAlt <= 0) astroScore=0;
  const isNightMode = astroThemeMode === "night";
  let mainScore = isNightMode ? astroScore : Math.max(fireScore, seaScore ?? fireScore);
  if (isFog) mainScore = Math.min(mainScore, 35);

  let tag = "⛅ 一般風景條件";
  let verdict = `總雲量 ${cTotal === null ? "無資料" : `${cTotal}%`}，高雲 ${cHigh}% / 低雲 ${cLow}%。`;
  let color = mainScore >= 75 ? "#34d399" : (mainScore >= 45 ? "#fbbf24" : "#f87171");
  if (pop >= 60) {
    tag = "🌧️ 降雨警戒";
    verdict = `降雨機率高達 ${pop}%，不建議架設相機器材。`;
    color = "#f87171";
  } else if (isFog) {
    tag = "🌫️ 起霧白牆＆結露警告";
    verdict = `露點溫差僅 ${spread.toFixed(1)}°C（濕度 ${rh}%），機位恐在霧中且鏡頭極易結露，務必留意除霧。`;
    color = "#fb923c";
  } else if (isNightMode) {
    if (sunAlt > -18 || gcAlt <= 0) {tag='銀心暫不可拍';verdict=sunAlt > -18?'天空未完全黑暗':'銀心位於地平線下';}
    else if (astroScore >= 80) {
      tag = "🌌 銀河星空條件良好";
      verdict = `低雲 ${cLow}%，${moonAlt > 0 ? `月光照明 ${moonIllum.toFixed(0)}% 可能干擾` : "目前月亮在地平線下"}；仍需留意銀心高度與現場能見度。`;
      color = "#c084fc";
    } else {
      const reasons = [
        moonAlt > 0 && moonIllum > 0 && ["月光干擾", moonIllum * .45],
        pop >= 40 && ["降雨風險", 35],
        cLow + cMid + cHigh > 0 && ["雲層遮蔽", cLow*.85+cMid*.55+cHigh*.25]
      ].filter(Boolean).sort((a,b)=>b[1]-a[1]);
      tag = reasons[0]?.[0] || "星空條件有限";
      verdict = reasons.map(r=>r[0]).join("、") + `。低／中／高雲 ${cLow}／${cMid}／${cHigh}%，降雨機率 ${pop}%。`;
    }
  } else if (seaScore !== null && seaScore >= fireScore && seaScore >= 70) {
    tag = "🌊 高山雲海潛力";
    verdict = `低雲 ${cLow}%，露點差近似凝結高度約 ${Math.round(lclAboveGround)}m（相對起始高度，非實測雲底或雲頂）；這是潛力指數，不是雲海機率。`;
    color = "#38bdf8";
  } else if (fireScore >= 72) {
    tag = "🔥 晨昏霞光條件值得留意";
    verdict = `太陽仰角 ${sunAlt.toFixed(1)}°，高雲 ${cHigh}%；遠端低雲 ${remLow !== null ? `${remLow}%` : "無資料"}。此分數是條件指數，非火燒雲發生機率。`;
    color = "#f97316";
  } else if (remLow !== null && remLow >= 65) {
    tag = "🧱 遠端低雲牆遮擋";
    verdict = `晨昏方向約 50 km 格點低雲達 ${remLow}%，可能遮擋低空光路；實際取決於雲高及路徑。`;
    color = "#fb923c";
  }
  if (windSpd >= 25) verdict += ` 💨 風速 ${windSpd} km/h，長焦/長曝請降低腳架重心。`;
  if (seaScore === null) verdict += " 海拔未取得，雲海評分暫缺。";
  if (aod === null) verdict += " 氣膠資料未取得，未納入霾的影響。";
  else if (aod > 0.4) verdict += ` 氣膠光學厚度 ${aod.toFixed(2)}，霾較重，色彩與能見度可能下降（經驗門檻）。`;
  return { score: mainScore, fireScore, seaScore, astroScore, tag, verdict, color, isFog, dataValid: true };
}

function evaluateSpotCompare(spot, hourly, date, period) {
  const empty = { fireScore: null, seaScore: null, summary: "" };
  if (!hourly || !Array.isArray(hourly.time)) return empty;
  const crossings = findDailyCrossing(spot.lat, spot.lon, date, getSunPosition, -0.833);
  const event = period === "dusk" ? crossings.set : crossings.rise;
  if (!event) return { ...empty, summary: "當日無法計算日出／日落時刻。" };
  const samples = [];
  const expectedHours = Array.from({length:24},(_,h)=>h).filter(h=>Math.abs(h*60-event.min)<=60);
  const seen = new Set();
  hourly.time.forEach((stamp, i) => {
    if (typeof stamp !== "string" || !stamp.startsWith(date + "T") || !stamp.endsWith(":00")) return;
    const hh = Number(stamp.slice(11, 13));
    const minute = hh * 60;
    if (!expectedHours.includes(hh) || seen.has(hh)) return;
    seen.add(hh);
    const dt = new Date(date + "T" + String(hh).padStart(2, "0") + ":00:00+08:00");
    const sun = getSunPosition(spot.lat, spot.lon, dt);
    const m = getMoonPosition(spot.lat, spot.lon, dt);
    const gc = getGalacticCenterPosition(spot.lat, spot.lon, dt);
    const one = {};
    Object.keys(hourly).forEach(k => { if (Array.isArray(hourly[k])) one[k] = hourly[k]; });
    one.time = hourly.time;
    const score = computePhotographyScore(one, date, String(hh).padStart(2, "0"), spot.elev, null, sun.alt, m.illum, m.alt, gc.alt);
    if (score.dataValid) samples.push({ score, i, hh });
  });
  if (!samples.length) return { ...empty, summary: "晨昏時段逐時資料不足或超出預報範圍，不評分。" };
  const complete = samples.length === expectedHours.length;
  const mean = key => Math.round(samples.reduce((sum, x) => sum + x.score[key], 0) / samples.length);
  const fireScore = mean("fireScore");
  const seaScore = Number.isFinite(spot.elev) && spot.elev >= 600 ? mean("seaScore") : null;
  const representative = samples[Math.floor(samples.length / 2)];
  const at = key => Number.isFinite(hourly[key]?.[representative.i]) ? hourly[key][representative.i] : null;
  const parts = ["高雲 " + (at("cloud_cover_high") ?? "—") + "%", "中雲 " + (at("cloud_cover_mid") ?? "—") + "%", "低雲 " + (at("cloud_cover_low") ?? "—") + "%", "降雨機率 " + (at("precipitation_probability") ?? "—") + "%"];
  if (at("dew_point_2m") !== null && at("temperature_2m") !== null) parts.push("露點差 " + (at("temperature_2m") - at("dew_point_2m")).toFixed(1) + "°C");
  const fogHours = samples.filter(x=>x.score.isFog).map(x=>x.hh+" 時");
  const rainRisk = samples.some(x=>hourly.precipitation_probability[x.i]>=50);
  const warning = [fogHours.length ? fogHours.join("、")+" 有霧或結露風險" : "", rainRisk ? "降雨風險" : ""].filter(Boolean).join("、");
  const coverage = (complete ? "資料齊全 " : "資料不足，暫不排名 ") + samples.length + "/" + expectedHours.length + " 小時";
  return { eventMin:event.min, warning, fireScore: complete && !warning ? fireScore : null, seaScore: complete && !warning ? seaScore : null, summary: (warning ? warning+"，暫不排名 · " : "")+"未查光路 · "+coverage + " · 評估窗 " + fmtMinToHHMM(event.min - 60) + "–" + fmtMinToHHMM(event.min + 60) + "（台灣時間） · " + fmtMinToHHMM(representative.hh*60) + " " + parts.join(" · ") };
}

function findHourlyIndex(hourlyObj, dateStr, hh) {
  if (!hourlyObj || !Array.isArray(hourlyObj.time) || hourlyObj.time.length === 0) return -1;
  const targetIsoHour = `${dateStr}T${hh}:00`;
  let idx = hourlyObj.time.indexOf(targetIsoHour);
  if (idx === -1) {
    const targetMs = Date.parse(`${dateStr}T${hh}:00:00+08:00`);
    let bestDiff = Infinity;
    for (let i = 0; i < hourlyObj.time.length; i++) {
      const diff = Math.abs(Date.parse(`${hourlyObj.time[i]}:00+08:00`) - targetMs);
      if (diff < bestDiff) { bestDiff = diff; idx = i; }
    }
    if (bestDiff > 0) idx = -1;
  }
  return idx;
}
