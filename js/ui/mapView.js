import { projectDestination } from "../core/geo.js";
import { fetchPointElevation } from "../services/http.js";
import { getState, setState } from "../state/store.js";

let map = null;
let baseLayer = null;
let camMarker = null;
let targetMarker = null;
let overlayGroup = null;
let lastCenteredKey = "";

export function initMap(onMapClick) {
  const st = getState();
  map = L.map("mapContainer", { zoomControl: true, attributionControl: false }).setView(
    [st.location.lat, st.location.lon],
    12
  );

  baseLayer = L.tileLayer(
    "https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}",
    { maxZoom: 18, crossOrigin: true }
  ).addTo(map);

  overlayGroup = L.layerGroup().addTo(map);

  camMarker = L.circleMarker([st.location.lat, st.location.lon], {
    radius: 8, color: "#ffffff", weight: 2.5, fillColor: "#ef4444", fillOpacity: 1
  }).addTo(map);

  targetMarker = L.circleMarker([st.target.lat, st.target.lon], {
    radius: 7, color: "#ffffff", weight: 2, fillColor: "#10b981", fillOpacity: 1
  }).addTo(map);

  map.on("click", async (e) => {
    if (onMapClick) onMapClick();
    const { lat, lng } = e.latlng;
    const elev = await fetchPointElevation(lat, lng);
    const cur = getState();
    if (cur.mapClickMode === "target") {
      setState({ target: { lat, lon: lng, elev } });
    } else {
      setState({
        location: {
          name: `地圖選點 (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
          lat, lon: lng, elev, source: "manual"
        },
        locMessage: "📍 已由地圖手動設定機位。"
      });
    }
  });
}

export function renderMap(state, sunPos, sunRiseSet) {
  if (!map || !overlayGroup) return;
  const { location, target, camera } = state;

  camMarker.setLatLng([location.lat, location.lon]);
  targetMarker.setLatLng([target.lat, target.lon]);

  const centerKey = `${location.lat.toFixed(5)}_${location.lon.toFixed(5)}_${location.source}`;
  if (centerKey !== lastCenteredKey && location.source !== "idle") {
    lastCenteredKey = centerKey;
    map.panTo([location.lat, location.lon]);
  }

  overlayGroup.clearLayers();
  const rayKm = 25;

  const camEnd = projectDestination(location.lat, location.lon, camera.az, rayKm);
  L.polyline([[location.lat, location.lon], camEnd], { color: "#22d3ee", weight: 2.5 }).addTo(overlayGroup);

  L.polyline([[location.lat, location.lon], [target.lat, target.lon]], {
    color: "#10b981", weight: 2, dashArray: "6,5"
  }).addTo(overlayGroup);

  const sunEnd = projectDestination(location.lat, location.lon, sunPos.az, rayKm);
  L.polyline([[location.lat, location.lon], sunEnd], { color: "#fbbf24", weight: 2 }).addTo(overlayGroup);

  if (sunRiseSet.rise) {
    const rEnd = projectDestination(location.lat, location.lon, sunRiseSet.rise.az, rayKm);
    L.polyline([[location.lat, location.lon], rEnd], { color: "#facc15", weight: 1.5, dashArray: "4,4" }).addTo(overlayGroup);
  }
  if (sunRiseSet.set) {
    const sEnd = projectDestination(location.lat, location.lon, sunRiseSet.set.az, rayKm);
    L.polyline([[location.lat, location.lon], sEnd], { color: "#f43f5e", weight: 1.5, dashArray: "4,4" }).addTo(overlayGroup);
  }
}

export function invalidateMapSize() {
  if (map) setTimeout(() => map.invalidateSize(), 60);
}
