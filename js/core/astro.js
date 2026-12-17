const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

function toJulianDate(utcDate) {
  return utcDate.getTime() / 86400000 + 2440587.5;
}

function raDecToAltAz(raDeg, decDeg, latDeg, lonDeg, jd) {
  const d = jd - 2451545.0;
  const gmst = (280.46061837 + 360.98564736629 * d) % 360.0;
  const lst = (gmst + lonDeg + 360.0) % 360.0;
  const ha = (((lst - raDeg + 540.0) % 360.0) - 180.0) * RAD;
  const dec = decDeg * RAD;
  const lat = latDeg * RAD;

  const sinAlt =
    Math.sin(dec) * Math.sin(lat) +
    Math.cos(dec) * Math.cos(lat) * Math.cos(ha);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * DEG;

  const cosAz =
    (Math.sin(dec) - Math.sin(alt * RAD) * Math.sin(lat)) /
    (Math.cos(alt * RAD) * Math.cos(lat) + 1e-12);
  let az = Math.acos(Math.max(-1, Math.min(1, cosAz))) * DEG;
  if (Math.sin(ha) > 0) az = 360.0 - az;
  return { alt, az };
}

export function getSunPosition(lat, lon, utcDate) {
  const jd = toJulianDate(utcDate);
  const d = jd - 2451545.0;
  const g = ((357.529 + 0.98560028 * d) % 360) * RAD;
  const q = (280.459 + 0.98564736 * d) % 360;
  const L = ((q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) % 360) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra = (Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) * DEG + 360) % 360;
  const dec = Math.asin(Math.sin(e) * Math.sin(L)) * DEG;
  return raDecToAltAz(ra, dec, lat, lon, jd);
}

export function getGalacticCenterPosition(lat, lon, utcDate) {
  return raDecToAltAz(266.4168, -29.0078, lat, lon, toJulianDate(utcDate));
}

export function findDailySunRiseSet(lat, lon, dateStr) {
  let rise = null;
  let set = null;
  let prevAlt = null;
  const baseMs = Date.parse(`${dateStr}T00:00:00+08:00`);
  for (let m = 0; m <= 1440; m += 5) {
    const pos = getSunPosition(lat, lon, new Date(baseMs + m * 60000));
    if (prevAlt !== null) {
      const hh = String(Math.floor(m / 60)).padStart(2, "0");
      const mm = String(m % 60).padStart(2, "0");
      if (prevAlt < -0.833 && pos.alt >= -0.833 && !rise) rise = { time: `${hh}:${mm}`, az: pos.az };
      if (prevAlt >= -0.833 && pos.alt < -0.833 && !set) set = { time: `${hh}:${mm}`, az: pos.az };
    }
    prevAlt = pos.alt;
  }
  return { rise, set };
}
