import { getState, setState } from "../state/store.js";
import { fetchJsonWithTimeout, fetchPointElevation } from "./http.js";

export function isDesktopDevice() {
  const ua = navigator.userAgent || "";
  const isMobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const isSmallTouch = "ontouchstart" in window && window.innerWidth <= 820;
  return !isMobileUA && !isSmallTouch;
}

function getBrowserPosition(options) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("瀏覽器不支援定位"));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

export async function triggerSmartLocate() {
  const onDesktop = isDesktopDevice();
  setState({
    locStatus: "locating",
    locMessage: onDesktop
      ? "⏳ 電腦定位中（無原生 GPS，僅供參考，建議手動確認機位）..."
      : "⏳ 正在取得目前位置..."
  }, false);

  try {
    let lat, lon, elev = null, label = "", status = "success";

    try {
      const pos = await getBrowserPosition({
        enableHighAccuracy: !onDesktop,
        timeout: 5000,
        maximumAge: onDesktop ? 60000 : 10000
      });
      lat = pos.coords.latitude;
      lon = pos.coords.longitude;
      if (typeof pos.coords.altitude === "number" && Number.isFinite(pos.coords.altitude)) {
        elev = Math.round(pos.coords.altitude);
      }
      label = onDesktop
        ? `PC 瀏覽器定位 (${lat.toFixed(4)}, ${lon.toFixed(4)})`
        : `GPS 定位 (${lat.toFixed(4)}, ${lon.toFixed(4)})`;
      status = onDesktop ? "fallback" : "success";
    } catch {
      const ipData = await fetchJsonWithTimeout("https://ipapi.co/json/", 4000);
      if (typeof ipData?.latitude === "number" && typeof ipData?.longitude === "number") {
        lat = ipData.latitude;
        lon = ipData.longitude;
        label = `IP 概略位置 (${ipData.city || "台灣"})`;
        status = "fallback";
      } else {
        throw new Error("無法取得網路座標");
      }
    }

    if (elev === null) {
      elev = await fetchPointElevation(lat, lon);
    }

    const prevAz = getState().camera.az;
    setState({
      location: { name: label, lat, lon, elev, source: status },
      camera: { ...getState().camera, az: prevAz },
      locStatus: status,
      locMessage: onDesktop
        ? "💻 電腦定位可能存在偏差：已更新座標，請直接點選地圖、選機位或手動輸入經緯度微調。"
        : "✅ 已更新目前定位。"
    });
  } catch {
    setState({
      locStatus: "error",
      locMessage: onDesktop
        ? "⚠️ 電腦無法自動取得精準位置，請直接搜尋地標、點地圖或手動輸入座標。"
        : "⚠️ 無法取得定位，請點選地圖或搜尋地標設定位置。"
    }, false);
  }
}
