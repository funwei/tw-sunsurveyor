const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

export function getCompassDirName(az) {
  const dirs = [
    "正北 N", "北北東 NNE", "東北 NE", "東北東 ENE",
    "正東 E", "東南東 ESE", "東南 SE", "南南東 SSE",
    "正南 S", "南南西 SSW", "西南 SW", "西南西 WSW",
    "正西 W", "西北西 WNW", "西北 NW", "北北西 NNW"
  ];
  return dirs[Math.round((((az % 360) + 360) % 360) / 22.5) % 16];
}

export function projectDestination(lat, lon, azDeg, distKm) {
  const R = 6371.0;
  const lat1 = lat * RAD;
  const lon1 = lon * RAD;
  const brng = (((azDeg % 360) + 360) % 360) * RAD;
  const dr = distKm / R;

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(dr) + Math.cos(lat1) * Math.sin(dr) * Math.cos(brng)
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(dr) * Math.cos(lat1),
      Math.cos(dr) - Math.sin(lat1) * Math.sin(lat2)
    );
  return [lat2 * DEG, lon2 * DEG];
}
