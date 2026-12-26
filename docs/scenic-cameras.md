# 現場鏡頭（beta.33）

## 功能
- 天氣頁「現場鏡頭」卡片：依機位顯示對應鏡頭；沒有對應時明白告知。
- 「全台鏡頭」：120 處臺灣官方來源，可搜尋、依地區篩選。
- 12 處可在頁內看：8 處 YouTube 直播、4 處公路局快照。其餘開啟官方頁。

PR #69 的舊版只列連結，已於 PR #72 依擁有者要求移除。本版改為依機位顯示並可在頁內觀看，也是擁有者要求。

## 檔案
| 檔案 | 用途 |
|---|---|
| `js/data/scenic-cameras.js` | 來源資料 |
| `js/ui/scenic-cameras.js` | 卡片、清單、播放與停止 |
| `css/scenic-cameras.css` | 樣式 |
| `index.html` | `#sceneCard`、`#sceneDialog` 與載入標籤 |
| `js/ui/reader.js` | `showReading()` 呼叫 `syncScenicCameras` |
| `tests/scenic-cameras.test.cjs`、`tests/scenic-cameras-ui.cjs` | 資料與瀏覽器測試，已加入 CI |

沒有修改評分、預報、CWA、地圖監視器或 Worker。

## 維護規則
- 只收臺灣官方來源，不連第三方整理站。
- 不加入聊天室、留言；不遮蓋 YouTube 標誌與控制鈕。
- 點選才載入，同時最多一個；換機位、換頁、關閉、切到背景或離開網站時停止，卡片與全台清單規則相同。每分鐘更新不可中斷播放。
- 影片 ID 不可猜。從該筆 `page` 官方頁取得後填入 `video`。
- `spot` 依名稱比對，鏡頭方向未確認，不可寫成機位視角。
- `pause` 用於查得的維護或施工；恢復後移除並重新查 ID。

## iPhone 驗收（尚未完成）
測試使用替代影像，不能證明真實直播可在 iPhone 播放。YouTube App、桌面瀏覽器或模擬測試的結果都不算完成驗收。

預覽網址（不影響正式站，內容來自本分支）：
https://raw.githack.com/funwei/tw-sunsurveyor/beta33-scenic-cameras/index.html
先出現提示頁，按「Open the page」。這是第三方轉送服務，請勿在預覽頁輸入 CWA 授權碼或其他金鑰。

| 項目 | 結果 |
|---|---|
| iOS 版本／日期 | 待填 |
| 二延平：YouTube 直播在頁內播放 | 待驗收 |
| 多良：YouTube 直播在頁內播放 | 待驗收 |
| 武嶺：公路局快照出現 | 待驗收 |
| 切到背景再回來，影像已關閉 | 待驗收 |
| 按「關閉」後影像消失 | 待驗收 |
| 播不出來時「官方頁」可開啟 | 待驗收 |
| YouTube 標誌與控制鈕沒有被遮住 | 待驗收 |
| 沒有聊天室或留言 | 待驗收 |

已知：擁有者在 YouTube App 看過多良直播（2026-12-26 19:17），只證明來源正常。三仙台當時在雲端瀏覽器無法播放，原因未明。其餘 108 處的影片 ID 尚未逐一查證。
