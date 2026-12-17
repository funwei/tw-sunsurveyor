import { loadLastState, saveLastState } from "../config/storage.js";

const initialSaved = loadLastState();

const state = {
  ...initialSaved,
  mapClickMode: "camera",
  locStatus: "idle",
  locMessage: "手動優先模式：可直接搜尋地標、點選地圖或手動輸入座標。"
};

const listeners = new Set();

export function getState() {
  return state;
}

export function setState(patch, persist = true) {
  Object.assign(state, patch);
  if (persist) {
    saveLastState(state);
  }
  listeners.forEach((fn) => fn(state));
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
