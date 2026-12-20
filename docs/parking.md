# 景區路外停車候選（2026-12-20）
- 官方 TDX [V1 停車資料 Swagger](https://tdx.transportdata.tw/api-service/swagger/basic/945f57da-f29d-4dfd-94ec-c35d9f62be7d)：`CarPark/Tourism`、`ParkingAvailability/Tourism`。依官方 OAS 欄位開發，並未取得真實授權回應。
- 公開版只提供官方規格連結與資料涵蓋警語；私人同源後端須由管理員確認實際權限、免費額度與費用，再明確啟用 `TDX_ENABLE=1`、`TDX_PARKING_ENABLE=1`。沿用已驗證帳號、Secrets、速率限制及每日共用 TDX 配額；不增加背景請求。
- 名錄最多回傳 300 筆、快取 6 小時，來源更新逾 7 日不顯示。無有效識別／座標的來源筆數另列；最高 8 個 5 km 內候選，本機依選定機位大圓直線距離排序，不上傳座標；不是步行距離、路線規劃或推薦保證。非所有縣市及所有合法停車場。
- 即時只查按下的名錄 CarParkID，字元限制與固定 OData 篩選；來源平台及該場回報時間均須在 5 分鐘內，瀏覽器／伺服器快取僅 30 秒。僅營業狀態 1、單一小客車 SpaceType 1、有效空位與總格數才顯示。0 是零格，-1、缺值、重複、異常、非營業、過期均未知。禁止跨車種總數代填。
- IsPublic 是所有權，不代表公眾可進入；不拿登記碼、過夜旗標或資料存在性背書合法性、開放時間或通行。實際使用需現場核對管理機關與告示。
- 測試：Node 離線模擬、Playwright 公開／私人模擬、GitHub CI；真實 TDX 回傳格式、完整度、延遲、成本、Cloudflare Access 尚待管理員有授權後實測。預設不啟用，不部署私人正式 Worker。
