# TW-SunSurveyor 維護與驗證

2026-12-18 · M0–M2 基準 fd009b19f3015d1ef249395c85a62be8943f309a，備份分支 backup/pre-modules-20261218-v1。

## 載入及相依關係

網站入口仍為 index.html。完整部署時一起上傳 js 目錄。以文件中 script 順序同步載入，共用現有傳統 script 作用域，以維持 HTML 事件與舊版入口。更新檔案時一併更新對應的版本參數。若要回復，從備份分支恢復 index.html 即可回到單檔版。

| 檔案 | 職責 |
| --- | --- |
| js/state.js | planner 管理目前機位與台灣日期、分鐘。主畫面與地圖共用日期滑桿，compareDate 是獨立篩選條件。換位走 setLocation，收藏搜尋先用 saveDraft。 |
| js/api/cache.js | 快取、同座標請求、重試期限，忽略舊的兩位小數位置快取。 |
| js/api/cwa.js | 行政區定位、測站、週預報、12 小時區間與缺值。 |
| js/api/openmeteo.js | ECMWF、MET Norway 備援、逐時與比較資料。 |
| js/ui/cwa.js | 鄰站和鄉鎮卡、CWA 設定與重繪。 |
| js/ui/weather.js | 目前機位與光路的預報更新、請求版本判斷。 |
| index.html | 啟動、版面、98 筆機位與收藏、天文、比較、地圖、雲圖、風場、TDX、CCTV。地圖專用查詢仍由圖層處理。 |

## 測試

在隔離的專案副本根目錄，以 Node.js 和已安裝 Microsoft Edge 的環境執行。

```
npm install --no-save --ignore-scripts playwright-core@1.66.1 leaflet@1.9.4 taiwan-atlas@2021.9.20
node tests/regression.cjs
```

最終拆分版五輪均 PASS。每輪新建隔離瀏覽器，攔截所有請求，使用測試資料，不需授權碼。六地為瑞芳、北投、仁愛、阿里山、玉里及東河。今天、明天、第 3、7 天，晨昏各一次。390×844、844×390、1440×900。檢查比較卡、測站、水平溢出、機位切換、日出日落線與雲點資料、跨年、暫存收藏、缺值、無金鑰、授權失敗、限流、逾時、無效 JSON、網路失敗。此測試不代表手機實機、預報準確度或正式 API 連線驗證。
