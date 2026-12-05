# 設定 Google 登入（站主操作手冊）

這份手冊帶你在 Google Cloud Console 建立「OAuth 用戶端」，讓同學能用 Google 帳號登入網站。全程免費，不需要信用卡。約 15 分鐘。

> 先搞懂兩件事：
> 1. **Google 只負責「證明你是誰」**。誰能進站，由網站自己的**名單**決定（見第 6 節）。就算有人有 Google 帳號，不在名單內也進不來。
> 2. 網站的 **回呼網址 = `BASE_URL` + `/auth/callback`**。這個網址要在 Google 登記，而且要一字不差（包含 `https`、網域、不能多斜線）。

## 0. 先準備

- 你的網站對外網址（`BASE_URL`），例如 Tailscale Funnel 給的 `https://你的電腦名.你的tailnet名.ts.net`。
- 一個要當站主的 Google 帳號（建議用你自己常用的，之後會填進 `OWNER_EMAIL`）。
- 要登入的同學的 Google 帳號 email 清單。

## 1. 建立 Google Cloud 專案

1. 用站主的 Google 帳號開啟 <https://console.cloud.google.com/>。第一次使用會要你同意服務條款。
2. 左上角專案選單 →「新增專案」→ 名稱填「福智研討班網站」（隨意）→「建立」。
3. 確認左上角顯示的是剛建立的專案。

## 2. 設定「同意畫面」（使用者看到的授權畫面）

Google 近年把這一區改名為「Google Auth Platform」（舊稱「API 和服務 → OAuth 同意畫面」），依畫面指示填寫：

1. 選單 →「API 和服務」→「OAuth 同意畫面」（或「Google Auth Platform」），按「開始使用」。
2. **應用程式資訊**：應用程式名稱填「福智研討班」；使用者支援電子郵件選你自己。
3. **目標對象（User type）**：
   - 一般個人 Google 帳號（@gmail.com）請選「**外部（External）**」。
   - 若你的帳號屬於 Google Workspace 組織，且**只有組織內的人**要登入，可選「內部（Internal）」（最簡單，不需測試使用者；但外部同學就進不來）。
4. **聯絡資訊**：填你的 email。
5. 同意條款 →「建立」。
6. **範圍（Scopes）**：只需要 `openid`、`email`、`profile`（資料存取 → 新增或移除範圍，勾這三個）。這三個是「非敏感」範圍，**不需要 Google 審核**。**不要加其他範圍。**
7. **發布狀態**（選擇其一）：
   - **測試中（Testing）**：先用這個開始。在「目標對象」→「測試使用者」按「Add users」，**加入所有要登入的 email**（含你自己；上限 100 人）。**不在測試使用者名單的帳號，Google 會直接擋下（顯示「存取權遭拒」），根本到不了我們的網站。**
   - **正式版（In production）**：按「發布應用程式」。因為只用上述非敏感範圍，不需要送審，也不會顯示「未經驗證」警告。之後**任何** Google 帳號都能走到我們的網站，但**只有網站名單內的人能登入**。人數多於 100 人，或不想在兩個地方維護名單時，建議用這個。

   > 「測試中」的授權會在 7 天後失效，這只影響 refresh token；我們不使用 refresh token，登入不受影響。

## 3. 建立 OAuth 用戶端

1. 選單 →「API 和服務」→「憑證」（或 Google Auth Platform →「用戶端」）→「建立憑證」→「OAuth 用戶端 ID」。
2. 應用程式類型選「**網頁應用程式**」，名稱填「福智研討班網站」。
3. **已授權的 JavaScript 來源**：不用填。
4. **已授權的重新導向 URI** →「新增 URI」，填入：

   ```
   https://你的電腦名.你的tailnet名.ts.net/auth/callback
   ```

   即 `BASE_URL` 後面加 `/auth/callback`。注意：
   - 必須是 `https`（本機測試的 `http://localhost` 例外，見第 7 節）。
   - 結尾**不要**多斜線；大小寫、連接埠都要與 `BASE_URL` 一致。
   - 可以登記多個 URI（例如正式網址與本機測試網址各一個）。
5. 按「建立」。畫面會顯示 **用戶端 ID**（`...apps.googleusercontent.com`）與 **用戶端密碼**（`GOCSPX-...`）。複製下來，下一步用。
   - 用戶端密碼之後在該用戶端的詳細頁面還能再看到或重設。
   - **密碼是祕密**：不要提交到 git、不要貼到聊天室或 issue。外洩時到用戶端頁面按「重設密碼」，再更新 `.env`。

> **⚠ `*.ts.net` 網址可能被 Google 拒絕**
> Google 對重新導向 URI 的網域有限制（例如不接受某些公用後綴／內部網域）。Tailscale 的 `ts.net` 是否能登記，**我們尚未實測**。按下「建立」或「儲存」時若出現類似「無效的重新導向：…頂層網域…」的錯誤，就是被拒絕了。
> 處理方式見第 7 節「測試與備案」。**先測試，被拒再換方案；不要因為擔心就先花錢買網域。**

## 4. 把金鑰填進 `.env`

在 repo 根目錄（有 `docker-compose.yml` 那一層）的 `.env`（由 `.env.example` 複製而來；`.env` 不入版控）填入：

```
BASE_URL=https://你的電腦名.你的tailnet名.ts.net      # 與第 3 步登記的網域一致，結尾不加斜線
GOOGLE_CLIENT_ID=1234567890-abcdefg.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-xxxxxxxxxxxxxxxxxxxx
OWNER_EMAIL=你的Google帳號@gmail.com
SESSION_SECRET=（隨機字串；Windows 不需要 openssl，產生方式見 INSTALL.md「產生兩個隨機密碼」）
```

然後重啟網站讓設定生效：

```
docker compose up -d
```

啟動時會自動把 `OWNER_EMAIL` 設為站主（不在名單就建立）。之後換 `OWNER_EMAIL` 再重啟，舊站主會降為一般使用者、新的成為站主（全站只有一位站主）。

## 5. 驗證（第 4 里程碑的手動驗收）

1. 用**無痕視窗**開啟 `BASE_URL`，右上角點「登入」。
2. 應轉到 Google 的選帳號畫面；選站主帳號並同意。
3. 回到網站，右上角顯示你的名稱與「登出」；站主另有「後台」連結。
4. 再用一個**不在名單**的 Google 帳號重試：應看到「您的帳號不在名單內，請聯絡班長。」。
5. 按「登出」，右上角應回到「登入」。
6. 請把步驟 3、4 的畫面截圖附在驗收回報。

## 6. 加入同學（名單）

名單由站主維護（ADR 0022）。後台介面在第 6 里程碑完成前，用指令加入：

```
docker compose exec app node dist/cli/add-user.js --email student@gmail.com --name 小華
```

- email 必須是同學**實際用來登入 Google 的帳號**，不分大小寫。
- 同一個 email 重複執行不會重複建立；加上 `--name` 可改顯示名稱。
- 第一次登入時，網站會綁定該 Google 帳號；之後即使同學改了 Google 上的 email，仍以綁定的帳號識別。
- 若選「測試中」發布狀態，**同一個 email 也要加到 Google 的「測試使用者」**（第 2 節第 7 步）。
- 不在名單的人登入時，只會看到「您的帳號不在名單內，請聯絡班長」，看不出名單裡有誰。

## 7. 測試與備案（`*.ts.net` 被拒時）

Google 一律接受 `http://localhost` 作為重新導向 URI（開發用）。所以可以**先在你的電腦上完整測試登入**，再處理對外網址。

### A. 先用本機測試（不需要 Funnel）

1. 在 Google 用戶端再「新增 URI」：`http://localhost:3000/auth/callback`（與正式的 `ts.net` 網址可並存）。
2. `.env` 暫時改成（測完記得改回來）：

   ```
   NODE_ENV=development
   BASE_URL=http://localhost:3000
   TRUST_PROXY=false
   ```

   > `NODE_ENV=production` 要求 `BASE_URL` 必須是 https，所以本機測試要改成 `development`。
3. `docker compose up -d`，用瀏覽器開 `http://localhost:3000`（不要用 `127.0.0.1`，網址與登記的要一致），照第 5 節走一遍。
4. 本機通過後，把 `.env` 改回正式的 `NODE_ENV=production`、`BASE_URL`、`TRUST_PROXY=1`，再 `docker compose up -d`。

### B. 測試 `ts.net` 網址是否被 Google 接受

在第 3 步登記 `https://…ts.net/auth/callback`：

- **能儲存** → 回到第 5 節，用 Funnel 網址完整走一遍。登入時若出現 `redirect_uri_mismatch`，表示 `BASE_URL` 與登記的不一致，請逐字比對（含 `https`、有沒有結尾斜線）。
- **被拒絕** → 改用自己的網域（備案）：
  1. 取得一個網域（網域註冊商約每年數百元台幣）。
  2. 讓網域指到你的電腦並提供 https：例如 Cloudflare Tunnel（把 `study.你的網域` 轉到本機 `http://localhost:3000`，免費；ADR 0021 曾選用，可再採用），或其他反向代理。
  3. 把 `BASE_URL` 改成 `https://study.你的網域`，到 Google 用戶端新增 `https://study.你的網域/auth/callback`，其餘照舊。**網站程式不需要改**，只改 `.env` 與 Google 登記（ADR 0039）。
  4. 這會取代 Tailscale Funnel 作為對外入口，屬於需要站主決定的變更（架構 §11.2-1），請先與開發協調。

## 8. 常見問題

| 畫面或現象 | 原因與處理 |
|---|---|
| Google 顯示 `redirect_uri_mismatch`（錯誤 400） | `BASE_URL + /auth/callback` 與 Google 用戶端登記的 URI 不一致。逐字比對：`http`／`https`、網域、連接埠、結尾斜線。 |
| Google 顯示「存取權遭拒」（`access_denied`）或「應用程式正在測試中」 | 發布狀態是「測試中」，而這個帳號不在 Google 的「測試使用者」。到「目標對象」加入，或改為正式版。 |
| 網站顯示「您的帳號不在名單內，請聯絡班長」 | 這個 Google 帳號的 email 不在網站名單（或已停用）。用第 6 節的指令加入。注意要用同學**登入的那個**帳號 email。 |
| 網站顯示「這個 Google 帳號的 email 尚未通過 Google 驗證」 | 該帳號的 email 在 Google 端未驗證。請同學改用已驗證的帳號。 |
| 網站顯示「登入已逾時或無效，請重新登入」 | 流程超過 10 分鐘、瀏覽器擋了 cookie、或換了網址（例如 `localhost` 與 `127.0.0.1` 混用）。回首頁重新點「登入」。 |
| 點「登入」顯示「登入尚未開放」 | `.env` 的 `GOOGLE_CLIENT_ID`／`GOOGLE_CLIENT_SECRET` 沒填或沒重啟。填好後 `docker compose up -d`。 |
| 登入後馬上又被登出 | `BASE_URL` 是 https 但實際用 http 開（Cookie 帶 `Secure`），請用 `BASE_URL` 那個網址。 |
| 忘記或洩漏了用戶端密碼 | 到 Google 用戶端頁面「重設密碼」，更新 `.env`，`docker compose up -d`。 |
| 想換站主 | 改 `.env` 的 `OWNER_EMAIL`，重啟。新站主需用該帳號登入（會自動加入名單）。 |
