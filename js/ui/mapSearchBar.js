import { searchPlaces } from "../services/geocodeService.js";
import { fetchPointElevation } from "../services/http.js";
import { getState, setState } from "../state/store.js";

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function initMapSearchBar(mountId, onToast) {
  const mount = document.getElementById(mountId);
  if (!mount) return { closeDropdown: () => {} };

  mount.innerHTML = `
    <div class="map-search-box">
      <input id="floatingPlaceInput" type="text" placeholder="搜尋地標、山頭或經緯度..." autocomplete="off" />
      <button id="floatingPlaceSearchBtn" type="button">🔍 搜尋</button>
    </div>
    <div id="floatingPlaceResults" class="map-search-dropdown"></div>
  `;

  const input = document.getElementById("floatingPlaceInput");
  const btn = document.getElementById("floatingPlaceSearchBtn");
  const dropdown = document.getElementById("floatingPlaceResults");
  let candidates = [];

  const closeDropdown = () => {
    dropdown.style.display = "none";
  };

  const runSearch = async () => {
    const q = input.value.trim();
    if (!q) return;
    btn.textContent = "⏳";
    try {
      candidates = await searchPlaces(q);
      if (candidates.length === 0) {
        closeDropdown();
        onToast("⚠️ 找不到該地標或座標");
        return;
      }
      dropdown.innerHTML =
        `<div class="search-head"><span>找到 ${candidates.length} 筆結果</span><button id="closeSearchDropBtn" type="button" style="background:none;border:none;color:#94a3b8;cursor:pointer;">✕</button></div>` +
        candidates
          .map(
            (item, idx) => `
          <div class="search-item" data-idx="${idx}">
            <div class="search-item-title">[${escapeHtml(item.tag)}] ${escapeHtml(item.title)}</div>
            <div class="search-item-sub">${escapeHtml(item.sub)}</div>
          </div>`
          )
          .join("");
      dropdown.style.display = "block";

      document.getElementById("closeSearchDropBtn")?.addEventListener("click", closeDropdown);
      dropdown.querySelectorAll(".search-item").forEach((el) => {
        el.addEventListener("click", async () => {
          const item = candidates[Number(el.dataset.idx)];
          if (!item) return;
          closeDropdown();
          const elev = item.elev !== null ? item.elev : await fetchPointElevation(item.lat, item.lon);
          const st = getState();

          if (st.mapClickMode === "target") {
            setState({ target: { lat: item.lat, lon: item.lon, elev } });
            onToast(`🎯 已設為目標：${item.title} (${elev}m)`);
          } else {
            setState({
              location: { name: item.title, lat: item.lat, lon: item.lon, elev, source: "search" },
              camera: { ...st.camera, az: item.az ?? st.camera.az },
              locMessage: `✅ 已定位至「${item.title}」`
            });
            onToast(`📍 已設為機位：${item.title} (${elev}m)`);
          }
        });
      });
    } finally {
      btn.textContent = "🔍 搜尋";
    }
  };

  btn.addEventListener("click", runSearch);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") runSearch();
  });

  return { closeDropdown };
}
