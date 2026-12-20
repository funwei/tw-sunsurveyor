# 私人帳號模式（隔離預覽，尚未部署）

公開 GitHub Pages 和原本的 Worker 不變。此版本使用獨立名稱
`tw-sunsurveyor-private`；不是由既有正式 `wrangler.jsonc` 觸發部署。
未啟用 Cloudflare Access 或缺少後端必要設定時，私人 Worker 拒絕服務，
不會改回公開 API 或要求朋友貼金鑰。公開 GitHub Pages 本身仍是公開網頁。

## 架構與限制

- 朋友登入私人 Worker 網址。同源 CWA、AI API，不依賴跨站登入 Cookie。
- Worker 直接從 Cloudflare Access runtime 的 `ctx.access.getIdentity()`
  取得已驗證的 email；再核對 Secret 邀請名單。未經 Access、未受邀、
  無有效身分或設定錯誤，會拒絕。不用客戶端 email 或自填 header。
- 不使用 Workers Static Assets binding：其內部 router 不傳遞
  `ctx.access`。建置僅封裝 index 引用的 js、css；動態兩個公開 JSON
  經固定 GitHub Pages URL 取得，不會轉發 Cookie、Authorization 或任意網址。
- CWA 授權碼只在請求氣象署的 Authorization header，拒絕轉址、
  任意資料集、任意 URL、上游回傳錯誤、超過大小的結果。有效 CWA
  資料共用短期快取；每次仍檢查身份與配額。
  海岸卡按需請求 F-A0021-001（滿／乾潮預報）及 F-D0047-095（沿海三小時風浪預報）；兩者均使用既有 CWA 配額，不新增加值服務。
  逐時潮高年度原始資料 F-C0036-001 尚未取得實際授權下載檔，不新增猜測 REST 路徑或插值。
  F-D0047-095 格式、時效與欄位依官方文件測試；真實 REST 授權及回傳格式仍須驗收，不宣稱已實際取得資料。
- 單一 SQLite Durable Object 原子交易計數：每日全站共 220 次、
  每個帳號共 50 次；其中 CWA 全站 200 / 帳號 45，AI 全站 40 / 帳號
  10，TDX 全站 30 / 帳號 12。這些是初始保守的應用程式請求上限，不是 Cloudflare 的帳單或
  CWA API 官方額度。快取命中也計數，SQLite 不存 email 或金鑰，只存
  HMAC 代碼；UTC 00:00（台灣 08:00）重設。另有每帳號每種 API 約 8 次
  / 60 秒區域速率限制，非全站原子配額。超限或配額儲存故障直接拒絕。
- TDX 私人後端預設停用，只允許國道、省道、22 縣市道路 CCTV 資料集，
  不支援任意網址、公車、捷運或單車。私人模式手動載入最多三路網（國道、
  省道與最近縣市），移動地圖不自動加查，保留公路局免金鑰來源。
  TDX Client ID/Secret 只在伺服器交換權杖（短暫記憶體），權杖不送瀏覽器。
  投影必要鏡頭欄位、限制回傳大小、拒絕轉址與金鑰回傳；有效清單共用
  30 分鐘快取，仍逐次驗身分和配額。舊公開 AI Worker 仍有獨立使用量，尚未切換；
  私人配額不涵蓋舊 Worker 或帳號其他應用的用量。
- Cloudflare 的帳戶必須實際確認 Workers Free、AI 免費模型、
  Access 可用方案及無付費啟用。不可將請求配額當成保證零帳單。

## 部署前須確認（目前未實行）

1. 確認 Cloudflare 帳戶與 Worker 名稱、免費方案、Access 及 Durable
   Objects 可用。不可新增付費方案或付款方法。確認獨立 rate limit
   namespace ID 未與既有 Worker 撞號。
2. 使用獨立 `wrangler.private.jsonc` 做乾跑驗證、檢查 bundle，
   實際建置需 `node scripts/build-private.cjs`；該輸出已忽略，不提交 Git。
   不使用預設 wrangler 設定覆蓋原本的 Worker。
3. 管理員在 Cloudflare Dashboard 只對私人 Worker 設定 Access（不要
   Protect all Workers），利用指定 email 的 Allow policy；
   禁止全開、Bypass 或未授權服務 token。不設定陌生 email。
4. Dashboard 的私人 Worker Secrets 填入三個必要欄位：
   - `ALLOWED_EMAILS`：JSON 陣列，限受邀者的完整 email。
   - `ACCOUNT_HASH_KEY`：至少 32 bytes 的隨機穩定金鑰。
   - `CWA_API_KEY`：使用者自己的 CWA 授權碼。
   選用 TDX：確認實際方案與額度後，另設 Secrets `TDX_CLIENT_ID`、
   `TDX_CLIENT_SECRET`，最後才設定 `TDX_ENABLE=1`（預設停用）。
   不要把值貼到聊天、Git、環境變數設定檔或紀錄。撤銷朋友時從
   Access policy 和私有名單移除，並撤銷 Access 已存在的會話。
   不可輪替 HMAC 金鑰來重設當日帳號限額。
5. 驗收：未登入、非受邀、受邀手機、已撤銷朋友、Access 故障、
   CWA 成功回傳及真實雙站、配額達上限／服務故障都實測；
   檢查 DevTools 中沒有 CWA/TDX 金鑰或 TDX token、也無跨站 AI 呼叫。
   若啟用 TDX，另驗證實際道路 API、權杖交換、限流、方案費用與鏡頭可用性。
6. 完成後才能評估舊公開 AI Worker 是否可停用。不要刪除相依服務；
   保留公開 GitHub Pages 的核心 Open-Meteo/天文/地圖降級路徑。

官方參考：
- https://developers.cloudflare.com/workers/configuration/cloudflare-access/
- https://developers.cloudflare.com/workers/configuration/secrets/
- https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/
- https://developers.cloudflare.com/durable-objects/platform/pricing/
- https://developers.cloudflare.com/workers-ai/platform/pricing/
- https://opendata.cwa.gov.tw/opendatadoc/CWA_Opendata_API_V1.3.pdf
- https://opendata.cwa.gov.tw/dataset/forecast/F-C0036-001
- https://opendata.cwa.gov.tw/dataset/forecast/F-D0047-095
- https://opendata.cwa.gov.tw/opendatadoc/Forecast/F-D0047-095_096.pdf

- https://tdx.transportdata.tw/topic/detail/2d3cd077-8b13-496e-908f-665d6736d67d
- https://tdx.transportdata.tw/api-service/swagger/basic/7f07d940-91a4-495d-9465-1c9df89d709c

本機 Node 測試只驗證模擬 Access/CWA/AI/TDX、真正 SQLite 的同步交易、
客戶端資產建置與 Playwright fixture；不能替代 Cloudflare 執行環境及
實際帳號、授權政策、免費方案或 CWA 網路資料的驗收。

## 私人設定自我檢查（2026-12-20，本機與 CI 驗收，尚未部署）
設定頁「檢查後端設定」透過同源 GET /api/status，先經既有 Access 真實身分及邀請清單驗證，再檢查必要配置是否存在。僅顯示固定狀態（設定具備、未啟用、設定不完整），不返回金鑰、帳號/email、權杖、配額餘額、上游內容或任意錯誤訊息。禁止跨源、參數及非 GET；不查氣象、AI、TDX 或資料庫，不消耗其應用配額；本身仍為一次私人 Worker HTTP 請求。瀏覽器僅手動觸發，30 秒防重，離線禁查。具備配置不代表真實 API 授權、Worker 綁定健康、服務方案或實測精度已驗收。TDX 道路鏡頭需全站 TDX_ENABLE，台鐵/林鐵/道路事件/停車另有相應 opt-in（TDX_RAIL_ENABLE、TDX_AFR_ENABLE、TDX_ROAD_ENABLE、TDX_PARKING_ENABLE），所有服務皆須事先核對實際免費方案。
