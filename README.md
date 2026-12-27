# 個人金融與資產管理系統

FinTech 期末報告系統二。純前端 HTML / CSS / Vanilla ES Modules，無需 build step，可直接部署到 GitHub Pages。

- 線上網址：https://jerry815109-ship-it.github.io/my-finance/
- 原始碼庫：https://github.com/jerry815109-ship-it/my-finance

## 功能

上方分頁包含「總覽」「收支」「報表」「股票與外幣」「分期試算」「權限設定」。

基本功能：
1. 收支記錄（收入／支出分類、編輯刪除、合計與結餘）
2. 月份報表、儲蓄率、Chart.js 圓餅圖與長條圖
3. 股票多次買入、損益、美股台幣換算、外幣持有
4. 分期試算、負債清單、資產總覽（總資產／總負債／淨資產／本月收支）
5. Google 登入與 Email 授權（`read` 唯讀、`write` 可寫）

加分功能：即時匯率、參考股價、每月預算提醒、收支搜尋篩選、CSV 匯出、資產配置圓餅圖、多方案分期比較、一鍵載入期末測試資料、`npm test` 單元測試。

股票與外幣頁面標示：「僅供紀錄與試算，不提供個股買賣建議」。

## 本機預覽

因為使用 ES Modules，請用靜態伺服器開啟，不要直接用 `file://`：

```bash
python3 -m http.server 8080
```

然後打開 `http://localhost:8080`。

## 測試

```bash
npm test
```

測試涵蓋官方收支、股票加權成本、外幣換算、分期公式、資產加總一致性與權限判斷。

## Firebase 設定

前端公開設定位於 `firebase-config.js`。若登入出現 `auth/configuration-not-found`，代表該 Firebase 專案尚未啟用 Authentication。請在 Firebase Console 完成：

1. Authentication 啟用 Google 登入。
2. Authentication → Settings → Authorized domains 加入：
   - `localhost`
   - `jerry815109-ship-it.github.io`
3. Cloud Firestore 建立資料庫後，將 repo 根目錄的 `firestore.rules` 完整貼上並發布。

資料使用獨立命名空間，避免與同一專案的其他系統衝突：

- `financeWorkspaces/{ownerUid}`：帳本主文件（現金覆寫、匯率、預算）
- `financeWorkspaces/{ownerUid}/transactions`
- `financeWorkspaces/{ownerUid}/stocks`
- `financeWorkspaces/{ownerUid}/fxHoldings`
- `financeWorkspaces/{ownerUid}/liabilities`
- `financeWorkspaces/{ownerUid}/acl/{email}`
- `financeShares/{email}/books/{ownerUid}`：被授權者用來列出共享帳本

權限規則摘要：
- 擁有者：讀寫自己的帳本，並可新增／修改／移除授權。
- `write`：可讀寫帳本資料，不能改權限。
- `read`：只能讀取。登入後可切換到被分享的帳本，畫面會顯示「唯讀模式」。
- 未登入或未授權：無法讀取任何帳本資料。

驗收時可由擁有者在「權限設定」加入 `willy117@gmail.com`，或按「載入期末測試資料」自動寫入該可讀授權。

## GitHub Pages

此專案沒有打包步驟。將 `main` 分支根目錄設為 GitHub Pages 來源即可。`index.html`、`styles.css`、`js/` 與 `firebase-config.js` 都使用相對路徑，可在 `https://jerry815109-ship-it.github.io/my-finance/` 運作。

## 文件

完整需求、規則、不做事項與驗收資料見 [docs/PRD.md](docs/PRD.md)。
