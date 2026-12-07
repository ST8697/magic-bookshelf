# 魔法書櫃 — 交接文件

> 最後更新：2026-12-07
> 狀態：**v1 已上線，手機實測通過**（機器人、書卡、圖文選單四格、書櫃網頁都打得開）

記錄看過、想讀的書的 LINE 行動圖書館。書櫃長得像魔法學院的木頭書櫃，給 ISBN 就能查出書名、作者、簡介，可以寫讀後感想和金色星星評分。

---

## 1. 架構

```
LINE 聊天室 ──(Webhook)──▶ Google Apps Script ◀──(fetch)── 書櫃網頁（LIFF，GitHub Pages）
   │                           │
   └─ 圖文選單 4 格 ──▶ LIFF    ├─▶ Google 試算表「魔法書櫃資料」（Books 分頁）
                               └─▶ Google Books API → Open Library（查書）
```

| 部分 | 位置 |
|---|---|
| 書櫃網頁（前端） | `web/`，由 GitHub Actions 自動部署到 https://st8697.github.io/magic-bookshelf/ |
| 後端 | `backend/Code.gs`，Apps Script 專案「魔法書櫃後端」 |
| 資料 | Google 試算表「魔法書櫃資料」→ `Books` 分頁，一本書一列 |
| 圖文選單、頭像 | `assets/`（HTML 原稿 + 用 Edge 無頭模式渲染的 PNG） |
| 原始碼 | GitHub `ST8697/magic-bookshelf`（**公開 repo**，裡面不可以放金鑰） |

## 2. 各服務的 ID（都不是機密）

| 項目 | 值 |
|---|---|
| LINE 官方帳號 | 魔法書櫃 `@515fovez` |
| LINE Provider | 魔法書櫃（2005913761） |
| Messaging API channel | 2013046045 |
| LINE Login channel | 魔法書櫃登入（2013046064），狀態仍是 Developing |
| LIFF ID | `2013046064-VYtmH4Uy`（Full、scope：openid＋profile） |
| Apps Script 專案 ID | `1QIEGpBXPbt7kud2o3vc8yqqN6uB3CaFGOkRKrPNCyWwAu9jvU9Sxl2_B` |
| 後端網址（部署作業） | `https://script.google.com/macros/s/AKfycbym7ZMBBxvYRNLiqvxpjyxtg2y4r8tnZN4sjUn1DeQEdXi6KPd9gwrEFUDZdo_zXU1p/exec` |
| 目前部署版本 | 第 4 版（改用 access token 驗證） |
| 試算表 ID | `11SUEsY6soa3uquFHWVY6UowY0Cr_OiSacWxcvbfdNqM` |
| Google Cloud 專案 | `magic-bookshelf-517014`（只啟用 Books API） |

**機密只存在 Apps Script「專案設定 → 指令碼屬性」**：`CHANNEL_ACCESS_TOKEN`、`GOOGLE_BOOKS_KEY`。其餘屬性：`LOGIN_CHANNEL_ID`、`LIFF_ID`、`SHEET_ID`、`OWNER_USER_ID`（書櫃主人，第一次傳訊息時自動寫入）、`LAST_AUTH_ERROR`（最後一次驗證失敗原因，除錯用）。

## 3. 已完成的功能

**書櫃網頁**
- 待讀之櫃（最前面，書會發微光）＋ 藏書之櫃 I、II…（依類別一層一類，類別內依讀完日期，最新在右）
- 4 層書架，書脊比例照真書：寬度跟頁數連動、高度有落差；書名一欄放不下時自動加寬成兩欄
- 點書：抽出 → 轉成封面 → 翻頁。頁序：封面／書籍資訊／評分與感想／閱讀札記（選填）／書籍設定
- 金色星星評分（可半顆）、讀後感想、開始與讀完日期、喜歡的句子、標籤
- 「我讀完了」→ 寫感想（可「之後再寫」）→ 書飛到藏書之櫃；沒寫感想的書，書脊上有羽毛筆
- 魔法放大鏡：搜尋書名或作者，篩選 4 星以上、年份、未寫感想
- 遺忘之匣（移除的書保留 30 天）、命運之書（從待讀之櫃隨機抽一本）、音效（預設關）
- 召喚新書：手動輸入 ISBN，或用鏡頭掃 EAN-13（ZXing，只認 978／979 開頭）
- 封面能跨網域讀取時，取主色當書脊顏色；機器人加入的書，打開書櫃時才補上顏色

**LINE 機器人（書櫃守護者貓頭鷹）**
- 傳 ISBN → 魔法風書卡（封面、簡介），按鈕「🕯️ 放入待讀」／「已讀過，去寫感想」
- 查不到 → 卡片附「手動填寫」和「到博客來查這本書」
- 已經在書櫃上 → 提醒並附「打開這本書」
- 只回應書櫃主人；歡迎訊息和自動回應已在官方帳號後台關閉

**圖文選單**（後端函式 `setupRichMenu` 建立）
| 格子 | 連到 |
|---|---|
| 📚 打開書櫃 | `?view=shelf` |
| 📷 掃描加書 | `?action=scan` |
| 🕯️ 待讀之櫃 | `?view=want` |
| 🎲 命運之書 | `?action=fate` |

其他網址參數：`?open=<書id>&page=<頁>`、`?isbn=…&as=read`、`?action=add&isbn=…`、`?demo`（本機用示範資料）。

## 4. 還沒驗證

- [ ] 手機鏡頭實際掃書背條碼（只確認了按鈕打得開）
- [ ] 寫感想、打星數後，資料有沒有正確寫回試算表
- [ ] 「已讀過，去寫感想」按鈕的完整流程
- [ ] 另一種手機系統（iPhone／Android）上的鏡頭權限與掃描

## 5. 第二版待辦（使用者已同意延後）

- 閱讀統計：今年讀幾本、各類別比例、平均星數
- 類別管理介面（新增、改名、拖曳排序）；目前類別寫死在 `web/data.js` 和 `backend/Code.gs` 的 `CATEGORIES`
- 用書名搜尋加書（目前只支援 ISBN）
- 開放分享書櫃給朋友參觀（唯讀）

## 6. 怎麼修改與部署

**前端**：改 `web/` → commit、push → GitHub Actions 自動部署。
- ⚠️ GitHub Pages 快取 10 分鐘，LINE 內建瀏覽器依完整網址分開快取，手機最多要等 10 分鐘才看到新版
- 改了 JS／CSS 要把 `web/index.html` 裡的 `?v=3` 版本號加一

**後端**：改 `backend/Code.gs` → push 到 GitHub → 在 Apps Script 編輯器用以下程式載入（剪貼簿貼不進編輯器）：
```js
const code = await (await fetch('https://raw.githubusercontent.com/ST8697/magic-bookshelf/<commit>/backend/Code.gs')).text();
monaco.editor.getModels()[0].setValue(code);
```
→ Ctrl+S → **部署 → 管理部署作業 → 編輯 → 版本選「建立新版本」→ 部署**（網址不變）。沒有發布新版本的話，LINE 和書櫃用的還是舊程式。

**本機預覽**：`.claude/launch.json` 的 `bookshelf`（http-server 跑 `web/`），網址加 `?demo` 就會用示範資料。

**後端測試函式**（在編輯器直接執行）：`checkSetup`（屬性與 LINE 連線、最後一次驗證失敗原因）、`testLookup`（Google Books 查書）、`testText`（模擬聊天室傳 ISBN）、`testFlex`（用 LINE API 驗證書卡格式）、`setupRichMenu`（重建圖文選單）。

## 7. 踩過的坑（下次先避開）

1. **Apps Script 沒綁定試算表**：用 `projects/create?parentId=` 建的專案其實是獨立的，`getActive()` 是 null → 用 `SHEET_ID` + `openById`
2. **Google Books 403 unknownLocation**：Apps Script 沒有地區資訊 → 網址加 `&country=TW`
3. **LIFF 在 LINE 裡拿不到 ID token** → 改用 access token：`/oauth2/v2.1/verify` 比對 client_id，再 `/v2/profile` 取 userId
4. **驗證失敗自動重新登入造成無限迴圈** → 每個分頁只重試一次（sessionStorage `mb-relogin`）
5. **Webhook Verify 顯示 302**：Apps Script 的正常行為，訊息照樣收得到，可忽略
6. **SVG 漸層線條消失**：寬度或高度是 0 的線用 `url(#gradient)` 不會畫出來 → 改用純色
7. **機密欄位**：API 金鑰、Channel access token 要由使用者親手貼上，Claude 不能代填或讀取

## 8. 重要檔案

| 檔案 | 用途 |
|---|---|
| `web/index.html` | 頁面骨架、載入 LIFF SDK |
| `web/style.css` | 魔法書櫃外觀（木紋、書脊、羊皮紙、動畫） |
| `web/app.js` | 排版演算法、抽書與翻頁動畫、搜尋、掃描、網址參數、啟動流程 |
| `web/data.js` | 類別、ISBN 檢查、查書、Store（雲端同步，0.7 秒合併送出）、示範資料 |
| `web/config.js` | LIFF ID 與後端網址 |
| `backend/Code.gs` | API、身分驗證、試算表、查書、機器人、魔法書卡、圖文選單、測試函式 |
| `assets/richmenu.html`、`assets/avatar.html` | 圖文選單、頭像原稿（Edge 無頭模式渲染成 PNG） |
| `.github/workflows/pages.yml` | 把 `web/` 部署到 GitHub Pages |
