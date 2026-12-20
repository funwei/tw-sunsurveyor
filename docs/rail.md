# 臺鐵攝影查詢（第一階段）

拍攝條件 → 臺鐵車次查詢。公開版只提供臺鐵官方連結；私人版由使用者選擇臺灣營運日（今天起七天內）與 1–6 位數字車次，手動查表定時刻或今日動態。保留車次前導零、官方加班/停駛標記、到離時間、空值與 0 分鐘延誤。跨日只顯示原始時鐘及提醒。動態是車站回報，不是 GPS，不推算機位通過時間，不宣稱列車車身彩繪或編組。

核對官方 Swagger（2026-12-20）：
- [TDX V3 臺鐵 API](https://tdx.transportdata.tw/api-service/swagger/basic/5fa88b0c-120b-43f1-b188-c379ddb2593d)
- `/v3/Rail/TRA/DailyTrainTimetable/TrainDate/{TrainDate}` 固定車次條件 `$filter=TrainInfo/TrainNo eq '車次'`，上限 5，僅接受 0 或 1 筆精確匹配。
- `/v3/Rail/TRA/TrainLiveBoard/TrainNo/{TrainNo}` 只接受指定車次，最新車站事件及延誤；資料源與事件逾五分鐘拒絕。表定資料源逾 24 小時拒絕。以上時效為保守工程門檻，非官方可用性保證。

無自動背景查詢。私人 Worker 使用固定來源、現有 Access、帳號/站點限額、同源 API、共用 TDX token，表定快取 15 分鐘、動態 30 秒，禁止轉送任意 URL、query、瀏覽器金鑰或超出 512 KiB 的原始回應。前端 RAM 至多 8 筆，不寫入 localStorage；畫面過期隱藏結果、不自動重查。錯誤及 429 不重試。

預設不開啟：需管理者先確認現有 TDX 會員方案、各資料集授權與實際流量成本可維持免費，再於已驗證的私人 Worker 啟用 `TDX_ENABLE=1` 與 `TDX_RAIL_ENABLE=1`，共用既有 TDX secrets。勿把金鑰輸入 GitHub Pages。測試僅使用官方規格衍生固定樣本，未取得授權的真實回應，也未部署私人 Worker；正式啟用前須驗證真正的回應格式、時間戳、錯誤及免費限額。

未完成：彩繪車/觀光列車官方公告來源與身份比對、合法攝影地點、軌道幾何與通過窗口的實拍驗證。加班旗標不等於特殊塗裝。


## 阿里山林鐵定期班表
- 官網 Swagger 2026-12-20 確認 [指定車次定期班表](https://tdx.transportdata.tw/api-service/swagger/basic/5fa88b0c-120b-43f1-b188-c379ddb2593d#/AFR/LiteTrain_GeneralTrainTimetable_3285_1)：`/v3/Rail/AFR/GeneralTrainTimetable/TrainNo/{TrainNo}`。官方僅列定期班表，無每日班表或即時動態端點；與臺鐵不同。
- 獨立 `TDX_AFR_ENABLE=1`（另需 TDX_ENABLE）預設停用，沿用私人 Access、限額、同源交換及快取。1–6 位數字車次、固定查詢最多 5 筆，只手動查，暫存 15 分鐘；有效期已過、錯誤來源、車次不符、格式不符即拒絕，不當作停駛。程式不增加配額。
- 只顯示官方效期及定期營運日旗標（0/1/未知）、特殊日旗標、起迄站與到離時刻；未生效班表標示尚未生效，保留上游來源時間。禁止以定期班表推論某特定日期必然有車、實時位置或機位通過時間。公開版提供[林鐵官方時刻表](https://afrch.forest.gov.tw/0000705)，可自行核對後手動採用鐵道光向工具。
- 單元、API、瀏覽器測試使用 Swagger 衍生虛擬樣本，不是實際班表。真實權限、資料內容、費用及 Cloudflare 部署尚須確認，維持關閉。
