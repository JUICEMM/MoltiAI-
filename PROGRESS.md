# MoltiAI V2 — 開發進度（PROGRESS）

> 每次開工先讀這份。規格見 `CLAUDE_HANDOFF.md`、`PRD.md`、`TASKS.md`、`ACCEPTANCE.md`（由 Michael 提供，未放進 repo）。
> 狀態標記：已完成／進行中／規劃中／暫停／未知。開發者不得自行判 PASS，驗收由總經理依 ACCEPTANCE 判定。

## 目前任務卡

- 任務卡：**V2-M0 前置：安全與基礎**
- 分支：`v2/m0-security-foundation`（自 `main` `0609c460b4fe05af191b354012faf3492bb3e077` 分出）
- 狀態：進行中

## V2-M0 分段計畫

| # | 內容 | 狀態 |
|---|---|---|
| 1 | `PROGRESS.md`（本檔）＋ 基準紀錄 ＋ 補 `.gitignore` | 已完成 |
| 2 | 工具鏈：修 lock 使 `npm ci` 成功；前端整併到根 `src/`；單一 strict tsconfig；ESLint flat config；Vitest；`typecheck`／`lint`／`test` scripts；`build` 先跑 typecheck＋lint；`npm test` 不打線上端點 | 已完成（見下方「第 2 段紀錄」） |
| 3 | Repo 清理：移除 log 與殘留檔；gitleaks 掃完整 git 歷史（只回報數量與位置） | 已完成（gitleaks 由總經理本機執行，結果見「第 3 段紀錄」；Michael 已決定：Next.js 金鑰記錄為已失效、不改寫歷史） |
| 4 | 授權：共用授權模組、Google 登入四端點、簽章 session cookie、所有 `/api/**` 授權、middleware、CORS、安全標頭、`GET /api/v2/health` | 已完成；總經理 2026-12-10 驗收 PASS（Preview 實測） |
| 5 | Neon：`task_audit`、`usage_counters`、migrations；`services/` 預算護欄骨架；API 接上用量計數與稽核 | 程式層面總經理 2026-12-11 驗收 PASS；Neon Preview 已 migrate；**M0-d PASS、M0-k PASS**（2026-12-11 開發者實測，證據見「第 5 段實測」，待總經理複核） |
| 6 | Render worker 授權（只寫程式與部署說明，不部署） | 程式與單元測試完成（見「第 6 段紀錄」）；**M0-j 待部署後實測** |
| 7 | 前端：URL 路由、深色 tokens、側邊欄／手機選單、共用元件、登入頁、首頁中控台骨架、`/org`、移除三支補丁腳本與寫死資料、修 375px 溢出 | 已完成（`f616aee`；本機實測，見「第 7 段紀錄」；**待總經理在 Preview 驗收**） |
| 8 | `scripts/accept/viewport.mjs`（Playwright 375／1440 截圖與 scrollWidth） | 已完成（`f6cb06a`；本機實測全部通過；**待總經理在 Preview 驗收**） |

## 基準檢查（2026-12-10，Asia/Taipei；`main` @ `0609c46`；本機 Windows 11）

環境：Node v22.16.0、npm 10.9.2、Git 2.55.0。

| 檢查 | 結果 |
|---|---|
| `npm ci` | **失敗**（EUSAGE）：lock 缺 `@emnapi/core@2.0.0-beta.2`、`@emnapi/runtime@2.0.0-beta.2`。另有 EBADENGINE 警告：`nitro@3.0.261103-rc` 要求 Node `>=22.22.0` |
| 根目錄 `tsc --noEmit` | exit 2，`TS18003: No inputs were found`（`include:["src"]`，根目錄沒有 `src/`；等於沒檢查） |
| `tsc -p MoltiAI-/apps/web/tsconfig.json` | exit 0，0 errors |
| `npm run build`（只有 `vite build`） | 成功，產出 `.output/`。注意：build 時 workflow 外掛會自動在 `.gitignore` 加 `/.swc` |
| lint | 不存在（沒有 ESLint） |
| `npm test` | **未執行**：`scripts/test-production.mjs` 會打 production 的 `/api/smoke*`（含渲染），有副作用、耗額度 |
| 375px（本機 build，外部請求阻擋） | `scrollWidth` 670（＞375，水平溢出）；`color-scheme` 為 `normal`；小於 44×44 的可點擊元素 9 個 |
| 1440px | `scrollWidth` 1440；小於 44×44 的可點擊元素 9 個 |
| 秘密樣式掃描（目前工作樹，只計數） | `sk-…`、`AIza…`、`ghp_…`、私鑰標頭：0 筆。完整歷史待 gitleaks（第 3 段） |

## 與 CLAUDE_HANDOFF 第 2 節不符或未列出之處

1. Node：nitro 要求 `>=22.22.0`；Vercel 使用的 Node 版本待 Michael 確認。
2. build 會改寫 `.gitignore`（`/.swc`），已在本次 `.gitignore` 預先加入。
3. Render worker 是兩層：`worker-server-v2.mjs` 會再啟動舊的 `worker-server.mjs` 並代理；`/render` 接受 SVG、最多 8 個檔（含影片）；`/out/*` 公開；CORS 反射請求 Origin。
4. 前端用 `VITE_VIDEO_WORKER_URL` 直連 worker（`VITE_` 變數會進 bundle）。
5. 其他殘留／重複檔：`cache-life.d.ts`、`routes.d.ts`、`validator.ts`（Next.js 殘留）、根目錄 `competitor-fix.js`（與 `public/` 重複）、`push-to-github.ps1`、`UPLOAD_TO_GITHUB.md`、`MoltiAI-/apps/web/api/agents/run.mjs`（重複）、`MoltiAI-/package.json` 與其 lock。
6. `package.json` 的 `worker`、`create-video`、`render`、`studio` scripts 指向根目錄不存在的檔案。
7. 同一用途多個環境變數名稱：`YOUTUBE_API_KEY`／`GOOGLE_YOUTUBE_API_KEY`／`YOUTUBE_DATA_API_KEY`；另有規格未列的 `CODEX_TASK_SERVICE_*`、`COPILOT_SERVICE_*`。
8. 「Blob 403」：repo 內沒有 `@vercel/blob` 或任何 Blob 相關程式，確認不在本 repo。

## Michael 的決定（本卡相關）

- Preview 的 Google OAuth callback：**(a) 用分支固定網域登記一次**（2026-12-10）。
- 非 allowlist 測試帳號：使用 Michael 提供的個人 Google 帳號（不寫在 repo）。
- **`jose@5.10.0` 核准**（2026-12-10，經總經理轉達）。
- **`.previewinfo`／`.rscinfo` 的 Next.js 金鑰：記錄為已失效（框架已改為 Nitro），不改寫 git 歷史**（2026-12-10，經總經理轉達）。
- Vercel 已連 GitHub；Preview 分支固定網域 `molti-ai-git-v2-m0-security-foundation-dk6338-9131s-projects.vercel.app`，受 Vercel Authentication 保護。

## 待 Michael 提供（不阻擋第 2、3 段）

- Google Cloud OAuth client（網頁應用程式）＋ Vercel Preview 環境變數：`GOOGLE_OAUTH_CLIENT_ID`、`GOOGLE_OAUTH_CLIENT_SECRET`、`GOOGLE_OAUTH_REDIRECT_URI`、`AUTH_ALLOWLIST`、`SESSION_SECRET`、`V2_MACHINE_TOKEN`。
  - `GOOGLE_OAUTH_REDIRECT_URI` 必須是 `https://<分支固定網域>/api/auth/google/callback`（路徑固定）；同一網址登記在 Google Cloud 的「已授權的重新導向 URI」。
  - `SESSION_SECRET`、`V2_MACHINE_TOKEN` 各自獨立隨機產生，至少 32 字元（建議 48 bytes 以上的隨機值），不可與 `GROK_API_TOKEN` 相同。
- Neon 免費資料庫（建議經 Vercel 整合）→ `DATABASE_URL`；之後執行 `npm run db:migrate`（第 5 段）。可選：`BUDGET_<SERVICE>_DAILY`／`_MONTHLY` 調整額度（未設定即用保守預設）。
- Render worker：`WORKER_SHARED_SECRET` 設定與重新部署（步驟見「第 6 段紀錄」的部署順序）。

## 第 2 段紀錄（工具鏈）

- 前端從 `MoltiAI-/apps/web/src/` 以 `git mv` 移到根 `src/`；`index.html` 改載入 `/src/App.tsx`；刪除根 `App.tsx` 單行轉接、根 `vite-env.d.ts`（重複）、`MoltiAI-/apps/web/tsconfig.json`。
- 根 `tsconfig.json`：`strict`，`include` 為 `src`、`server`、`services`、`scripts`、`tests`、`vitest.config.ts`（`allowJs:false`，既有 `.mjs` 不在型別檢查範圍；第 4 段起新程式用 `.ts`）。
- ESLint 10 flat config（`eslint.config.js`）＋ `typescript-eslint` ＋ `eslint-plugin-react-hooks`；`npm run lint` = `eslint . --max-warnings=0`。忽略 `MoltiAI-/**`（worker 原型，第 6 段處理）與 `public/**`（三支補丁腳本，第 7 段移除）。`no-empty` 允許空 catch（既有 legacy 程式風格）。
- 修 lint 錯誤：移除未用 import、`let text: string`、legacy 正則多餘跳脫、Gemini health 錯誤補 `cause`。
- 移除 Next.js 殘留（未被引用，只出現在 `.tsbuildinfo`）：`validator.ts`、`routes.d.ts`、`cache-life.d.ts`；移除根目錄重複的 `competitor-fix.js`（`index.html` 載入的是 `public/` 版本）。
- Vitest 5（`vitest.config.ts`）；`npm test` = `vitest run`；新增 `tests/no-network.test.ts` 防止 `npm test` 再指向 production smoke。原腳本保留為 `npm run smoke:production`（**會打 production、有副作用，只能人工決定是否執行**）。
- `build` = `npm run typecheck && npm run lint && vite build`。
- `package.json`：移除指向不存在檔案的 `worker`、`create-video`、`render`、`studio` scripts；`dev`／`preview` 改綁 `127.0.0.1`。
- lock 重新產生：補上 `@emnapi/*`，加入新 devDependencies。
- 新增套件（全部免費開源，devDependencies）：`eslint`、`@eslint/js`、`typescript-eslint`、`eslint-plugin-react-hooks`、`globals`、`vitest`。
- 本機 Node 升級到 v22.24.0（滿足 nitro `>=22.22.0`）。

## 第 3 段紀錄（Repo 清理＋歷史掃描，2026-12-10）

- 移除追蹤（`fccc974`）：`MoltiAI-/apps/web/web.log`、`web.err`、Next.js 建置殘留 `.previewinfo`、`.rscinfo`、`.tsbuildinfo`、`trace`、`trace-build`、`build-diagnostics.json`、`framework.json`。逐一 grep：除 `.gitignore`／文件外無任何引用；Vite＋Nitro 建置不讀這些檔。`.gitignore` 補 `/framework.json`、`.next/`、`next-env.d.ts`、`*.key`、`token.txt`、`gitleaks*.json`。
- 移除（`2d04976`）：`push-to-github.ps1`、`UPLOAD_TO_GITHUB.md`（只互相引用，舊的手動上傳流程）。
- **保留（不是重複檔）**：`MoltiAI-/apps/web/api/agents/run.mjs` 是 `/api/agents/run` 的實際實作，`legacy-api/agents/run.mjs` re-export 它，`server/api/agents/run.mjs` 再引用 legacy-api。第 4 段整併時再搬。
- **保留待決定**：`MoltiAI-/apps/web/index.html`、`MoltiAI-/apps/web/package.json`、`MoltiAI-/package.json`＋lock（舊 monorepo workspace，根建置未引用，但 `MoltiAI-/README.md` 仍描述此結構）；根目錄 `remotion.config.ts`、`sample-input.json`（無程式引用，但 remotion CLI 會依慣例讀 `remotion.config.ts`）。
- gitleaks 已用 winget 安裝（winget 回報已安裝、無更新）；`gitleaks git --redact ...` 執行時被本機 Claude Code 權限設定攔下（需人工核准），**尚未產出 gitleaks 報告**。
- 補充掃描（`git log --all -G`，只輸出 commit 與檔名，不看內容；共 111 個 commit）：
  - `sk-…`、`AIza…`、`ghp_…`、`github_pat_`、`AKIA…`、`xox?-`、私鑰標頭、一般 `api_key/secret/token/password = 長字串`：**0 筆**。
  - Next.js 金鑰欄位（`encryption.key`／`previewModeSigningKey`）：**2 個檔**——`.previewinfo`、`.rscinfo`，於 `0450d87`（2026-06-25 "Add files via upload"）加入，`fccc974` 移除。公開 repo 歷史中仍可取得，視為已外洩；目前框架已非 Next.js，實際影響待 Michael 判斷。
- **gitleaks 完整歷史掃描結果（2026-12-10，總經理於本機以 `gitleaks --redact` 執行，111 個 commit）**：命中 **3 筆**，規則全部為 `generic-api-key`；`.rscinfo` 1 筆、`.previewinfo` 2 筆；全部位於 commit `0450d87`。與上方補充掃描（同兩檔、同 commit）一致。
  - 處置建議：**Next.js 金鑰，框架已改為 Nitro，建議記錄為已失效、不改寫歷史，待 Michael 最後確認。**
- 保留決定（總經理 2026-12-10）：`MoltiAI-/` 舊 workspace、根目錄 `remotion.config.ts`、`sample-input.json` 先保留不刪。
- `AGENTS.md` 的 Required checks 已更新為目前實際指令：`npm run typecheck`、`npm run lint`、`npm test`、`npm run build`。
- 四個檢查（本機，`2d04976`）：`npm run typecheck` exit 0；`npm run lint` exit 0（0 warnings）；`npm test` 1 檔 1 測試通過；`npm run build` 成功（含 `/api/agents/run` 路由），build 後工作樹乾淨。

## 第 4 段紀錄（授權，2026-12-10）

Commits：`8224804`（文件）、`9ae3f7b`（共用授權模組）、`1c58aa8`（Google 登入）、`07dc5a0`（全 `/api/**` 授權、health、安全標頭）。

**架構**
- `server/lib/auth/`：`config.ts`（只讀環境變數名稱；缺少即拒絕）、`crypto.ts`（HMAC 簽章、timing-safe 比對）、`session.ts`（簽章 session，12 小時）、`cookies.ts`、`google.ts`（OAuth＋ID token 驗證）、`handlers.ts`（登入端點）、`authorize.ts`（中央授權判斷）。
- `server/middleware/00.auth.ts`：Nitro 全域 middleware，所有 `/api/**` 在 route handler 之前先過 `authorizeApiRequest`（權威檢查）。
- `middleware.js`（Vercel 層，縱深防禦）：拿掉對 `/api/video/competitors` 的排除；只檢查 `/api/**` 有無憑證，無憑證 401。是否在 Nitro 部署上生效待 Preview 確認；不生效也不影響，權威檢查在 Nitro。

**端點**
| 端點 | 授權 |
|---|---|
| `GET /api/v2/health` | 公開；只回 `{ok, commit, builtAt}`（commit 取 `VERCEL_GIT_COMMIT_SHA`，build 時 fallback） |
| `GET /api/auth/google/start` | 公開；產生 `state`、`nonce`、PKCE S256，簽章交易 cookie（10 分鐘）後導向 Google |
| `GET /api/auth/google/callback` | 公開；驗 `state` → 換 code → 伺服器端驗 ID token（`jose`＋Google JWKS：RS256 簽章、`iss`、`aud`、`exp`、`nonce`、`email_verified===true`）→ allowlist；通過發 session cookie 並導回，否則 403 且不發 cookie、不洩漏 allowlist |
| `POST /api/auth/logout`、`GET /api/auth/session` | 需登入 |
| `/api/agents/run`、`/api/video/analyze`、`/api/video/competitors`、`/api/grok/*` | 需 session 或機器 Bearer（`V2_MACHINE_TOKEN`）；`/api/grok/*` 另接受既有 `GROK_API_TOKEN`（只限該路徑，handler 仍自行再驗） |
| `/api/smoke`、`/api/smoke-v2`、`/api/smoke-platforms`、`/api/autopilot-smoke` | production（`VERCEL_ENV=production`）回 404；其他環境只接受機器 Bearer |

**規則**
- 未登入 401；session 不在 allowlist（含登入後被移出）403；竄改／過期 cookie 401；錯誤 Bearer 401。
- 缺設定：帶 cookie 但缺 `SESSION_SECRET`、或帶 Bearer 但缺 `V2_MACHINE_TOKEN` → 503 `auth_not_configured`；登入端點缺任一變數 → 503 並列出缺少的**變數名稱**。`SESSION_SECRET`、`V2_MACHINE_TOKEN` 少於 32 字元視為未設定。`AUTH_ALLOWLIST` 未設定時依規格預設 `michael@moltiai.com`。
- Cookie：`__Host-molti_session`，`HttpOnly; Secure; SameSite=Lax; Path=/`。
- CSRF：以 cookie 授權的寫入（POST／PUT／PATCH／DELETE）必須帶同源或白名單 `Origin`，否則 403；非白名單 Origin 的寫入一律 403。
- CORS：明確白名單（`https://molti-ai-drab.vercel.app`、Vercel 自動提供的 `VERCEL_URL`／`VERCEL_BRANCH_URL`／`VERCEL_PROJECT_PRODUCTION_URL`、`GOOGLE_OAUTH_REDIRECT_URI` 的 origin）；不使用 `*`、不反射任意 Origin；預檢只回應白名單。移除 `/api/video/analyze` 與 `/api/agents/run` 的 `Access-Control-Allow-Origin: *`。
- 安全標頭（Nitro `routeRules`）：`/api/**` 用 `default-src 'none'; frame-ancestors 'none'` 的 CSP；頁面 CSP 含 `frame-ancestors 'none'`；另有 `X-Content-Type-Options`、`Referrer-Policy`、`X-Frame-Options`、`Permissions-Policy`、HSTS。
- `/api/video/analyze` 改為行程內呼叫 competitors handler（原本自己打自己的 HTTP，加授權後會 401）。

**新增套件**：`jose@5.10.0`（MIT、免費、零相依；原本已是間接相依，改為直接相依）。理由：用成熟函式庫驗 JWKS／JWT，不手刻簽章驗證；比 `google-auth-library` 小很多。

**測試**（`npm test`，全部 mock，不連網）：4 檔 51 項通過。涵蓋未登入 401、非 allowlist 403（不發 cookie）、allowlist 通過、竄改／過期 cookie 失敗、偽造簽章／過期／`aud` 不符／`iss` 不符／nonce 不符／`email_verified=false` 的 ID token 被拒、state 不符、CSRF、CORS 不反射、smoke 在 production 404、health 公開且只回三欄。另以 h3 實際跑 Nitro middleware 做整合測試。

**已知限制**
- 前端登入頁屬第 7 段；在那之前，前端呼叫 `/api/**` 會 401，需先手動開 `/api/auth/google/start` 登入。
- 環境變數未設定前，Preview 上所有受保護 API 皆 401／503（預期的安全失敗）。
- smoke 端點內部自呼叫未轉送憑證，非 production 環境下其子檢查會 401；待後續移除或改寫。
- 前端仍直連 worker（第 6、7 段處理）；頁面 CSP 的 `connect-src` 暫時允許 worker 網域。
- CSP 尚未在瀏覽器實測；本機啟動 build 後的伺服器需權限核准，未執行，改以 h3 整合測試與檢查 build 輸出確認 middleware 與標頭已註冊。
- 未對 Preview／Production 做任何呼叫；Google 實際登入待 OAuth client 建立後驗收。

## 第 4 段驗收（2026-12-10）

總經理於 Preview 實測 PASS：`/api/v2/health` 公開、未登入 401、Google 登入後 session 正確。

## 第 5 段紀錄（Neon、預算護欄、用量與稽核，2026-12-10）

Commits：`49d5e62`（migration＋資料存取層）、`7d0ef50`（預算護欄）、`340e75f`（API 接上計數與稽核、bridge 移出路由目錄）。每個 commit 皆單獨驗證（其餘變更暫存後）typecheck、lint、test、build 通過。

**資料表**（`migrations/0001_task_audit_usage_counters.sql`；冪等、無種子資料）
- `task_audit`：`id`、`workspace_id`、`occurred_at`、`route`、`services text[]`、`target`、`task_key`（≤200）、`status`、`http_status`、`actor_kind`（user／machine／anonymous）、`detail jsonb`（只放錯誤代碼與額度數字）。**不存 prompt、回應內容、email。** 索引 `(workspace_id, occurred_at)`、`(workspace_id, target, occurred_at)`。
- `usage_counters`：PK `(workspace_id, service, usage_date)`，`count`、`updated_at`；`usage_date` 為台北日期；月用量＝當月加總。
- `schema_migrations`：已套用的 migration id。

**執行 migration**：在已設定 `DATABASE_URL` 的環境執行 `npm run db:migrate`（只讀行程環境變數、不讀 `.env`、不印出網址）；`npm run db:migrate -- --dry-run` 只列出內容、不連線。每個檔案一個 transaction，重跑安全。

**程式**
- `services/db/`：`client.ts`（只讀 `DATABASE_URL` 名稱；缺少或非 `postgres://` 視為未設定；Neon HTTP driver）、`task-audit.ts`、`usage-counters.ts`（`INSERT … ON CONFLICT … WHERE count < 日上限` 原子保留額度；月上限為快照檢查，高併發時最多超出同時進行中的請求數）。
- `services/budget/`：`limits.ts`（額度設定檔）、`guard.ts`、`time.ts`（Asia/Taipei）。
- `server/lib/metering.ts`＋`server/lib/legacy-bridge.mjs`：先過護欄再執行原 handler，結束後寫稽核。`workspace_id` 由伺服器依登入身分決定（目前單一工作區 `moltiai`），不接受前端傳入。

**護欄規則**
- 缺 `DATABASE_URL` → **503 `database_not_configured`**（「資料庫未設定（DATABASE_URL），需計費或耗用額度的動作已停止」），handler 不執行。
- DB 錯誤 → 503 `budget_check_failed`（fail closed）。
- 達上限 → **429 `budget_exceeded`「已達免費額度上限，需要 Michael 核准。」**，並寫一筆 `status=blocked_budget` 稽核（含服務、日／月、上限、已用）。
- 80% 時加回應標頭 `x-budget-warning` 與 log。計數以「放行的嘗試次數」計（呼叫前保留，失敗也算，保守）。多服務請求先全部預檢，任一不足就不消耗其他額度。
- 上限：環境變數 `BUDGET_<SERVICE>_DAILY`／`_MONTHLY`（例 `BUDGET_DEEPSEEK_DAILY`）；`BUDGET_DEFAULT_DAILY`／`_MONTHLY` 只能調低內建預設；無效值（負數、小數、>100000）採內建預設。內建預設（日／月）：deepseek 20／200、openai 10／100、gemini 20／300、youtube 30／500、render-worker 20／200、codex-service 10／100、copilot-service 10／100。

**接上的端點**
| 端點 | 計數服務 | 稽核 |
|---|---|---|
| `POST /api/agents/run`（有 prompt） | deepseek | 是 |
| `POST /api/video/analyze` | deepseek；YouTube 網址加 render-worker＋youtube；其他網址加 render-worker | 是 |
| `GET /api/video/competitors` | youtube | 是 |
| `POST /api/grok/tasks` | chatgpt／codex→openai（codex 有 task service 時→codex-service）、gemini→gemini、copilot→copilot-service；只有 `GROK_API_TOKEN` 呼叫者且格式正確時才計數 | **一律稽核**（含被拒的請求；M0-d） |
| `/api/smoke`、`/api/autopilot-smoke`（非 production、限機器） | render-worker | 是 |
| 不計數：`GET /api/agents/run`（只回設定）、`GET /api/grok/health`（只查模型清單，不耗生成額度）、`GET /api/grok/tasks/:id`（讀狀態）、`/api/smoke-v2`、`/api/smoke-platforms`（只呼叫本站已計數的端點） | — | — |

**順帶修正**：`server/api/grok/_bridge.mjs` 被 Nitro 註冊成路由 `/api/grok/_bridge`（無 default export，登入後打會 500）；移到 `server/lib/legacy-bridge.mjs`，並加測試防止 `server/api` 再出現 `_` 開頭或 `.d.mts` 檔。Agent 頁面可顯示 `{error:{message}}` 格式的錯誤（原本會顯示 `[object Object]`）。

**新增套件**：`@neondatabase/serverless@1.2.2`（MIT、免費、零相依、約 440 KB）——**待 Michael 核准**。理由：Neon 官方 driver，走 HTTPS、無需連線池，適合 Vercel Functions；比 `pg` 少原生相依。Neon 本身用 free 方案。

**測試**（`npm test`，全部 mock，不連網）：7 檔 83 項通過。新增：寫入稽核（不含 prompt／email）、計數累加、日／月上限拒絕且不累加、達上限寫 `blocked_budget`、缺 DB 時 503 且 handler 未執行、DB 錯誤 503、80% 警示、台北日期跨日／跨月、環境變數覆寫與無效值、h3 整合（200→200→429）。

**建置警告（本機 `npm run build`）**
1. `[nitro] WARN The rollup:before hook is deprecated` — 來自 `@workflow/nitro@5.0.20`（`workflow` 套件內部，已是最新版）。保留：無法在本 repo 修，不影響輸出；待上游更新。
2. `i Ensure your production environment matches the builder OS and architecture (win32-x64)` — 追蹤到 `cbor-extract` 原生模組（`workflow` → `@workflow/world-vercel` → `cbor-x` 的選用加速）。只在 Windows 本機出現；Vercel 在 Linux 建置會帶對應的 Linux 版本。保留（資訊級）。
3. 已修：`/api/grok/_bridge` 誤被註冊為路由（見上）。
4. 未處理（範圍外）：`npm audit` 36 項（19 moderate／16 high／1 critical），來自 `zod`、`@remotion/*`、`@vercel/*` 間接相依，與本段新增套件無關；需另開卡評估（`audit fix --force` 會有破壞性升級）。Vercel 雲端建置記錄本機看不到，若有其他警告請提供建置記錄。

**已知限制**
- 尚未連真實資料庫；migration 未執行。
- `/api/grok/tasks` 稽核記錄的是派工結果（queued／failed 等）；workflow 執行中的 running／done 仍只寫 log，M1 再接。
- 預算護欄目前在 route 層（bridge）；M8a 建 `services/*.service.ts` 後，移到 service 層。

## 第 5 段驗收（2026-12-11）

總經理在 GitHub 核對 `49d5e62`、`7d0ef50`、`340e75f`、`3a5c3aa`，程式層面 PASS。**待實測：M0-d（稽核持久化）、M0-k（預算護欄達上限）**——需先由 Michael 核准 `@neondatabase/serverless` 並建立 Neon 資料庫；開發者不自行建立資料庫。

## 第 5 段實測（M0-d、M0-k，2026-12-11，總經理授權）

**資料庫**：Vercel Marketplace Neon 資源 `neon-byzantine-door`，只連 `molti-ai` 的 **Preview**。方案 **Free**（`free_v3`，`vercel integration resource inspect` 查得）；**區域：vercel CLI 查不到**（`integration list`／`resource inspect --format json` 都沒有區域欄位），需 Michael 在 Neon 主控台確認。

**方式**：`npx vercel@69.0.0 env pull .env.preview.tmp --environment=preview --yes` 取得 Preview 變數到暫存檔（`.env.*` 已在 `.gitignore`），`node --env-file=.env.preview.tmp …` 執行，跑完立即刪除暫存檔（migrate 後刪一次，實測前重新拉、實測後再刪）。未印出、記錄或 commit 任何連線字串或密鑰；未使用 `NEON_AI_GATEWAY_*`；未呼叫 Production、未跑 `smoke:production`；未呼叫任何 AI／外部服務（測試走與 bridge 相同的 `meterBefore` → `finish` 路徑，handler 結果用固定值代替）。測試腳本放在 `tmp/m0-live/`（已被 `.gitignore` 排除，未 commit），用 Node 22 內建 type stripping 載入原始 `.ts`。

**Migration**：`node --env-file=.env.preview.tmp scripts/db-migrate.mjs` → `applied 0001_task_audit_usage_counters (5 statements)`。

**結果（runId `m0-live-1796985261261`，12/12 通過）**

| 項目 | 檢查 | 結果與證據 |
|---|---|---|
| M0-d | `POST /api/grok/tasks`，非 grok 呼叫者（只稽核、不派工、不耗額度）→ gate 放行並寫稽核 | PASS：`task_audit` 一筆 `workspace_id=moltiai, route=POST /api/grok/tasks, services={}, target=codex, status=failed, http_status=403, actor_kind=machine, detail={"error":"forbidden"}` |
| M0-d | 不存 prompt 內容 | PASS：查詢結果不含送出的 prompt 字串 |
| M0-d | `listRecentTaskAudit`（以 workspace 過濾）讀得到 | PASS |
| M0-k | 隔離測試 workspace、`BUDGET_DEEPSEEK_DAILY=2`：第 1、2 次放行，第 3 次 | PASS：第 3 次 **429 `budget_exceeded`**；`usage_counters.count=2`（未超過上限）；寫入 `status=blocked_budget, http_status=429, detail={service:deepseek, period:daily, limit:2, used:2}` |
| M0-k | `POST /api/agents/run` 完整 gate、`BUDGET_DEEPSEEK_DAILY=0` | PASS：**429**「已達免費額度上限，需要 Michael 核准。」；`moltiai` 的 deepseek 用量前後皆 0（被擋的請求不耗額度） |
| M0-k | 缺 `DATABASE_URL` | PASS：`/api/agents/run` 與 `/api/grok/tasks`（只稽核）皆 **503 `database_not_configured`** |

**留在 Preview 資料庫的資料**：隔離測試 workspace 的 `usage_counters`／`task_audit` 已刪除；`moltiai` workspace 留下 2 筆測試稽核（上面 M0-d 的 403 那筆，以及 `/api/agents/run` 的 `blocked_budget` 429 那筆），保留作為稽核證據。`moltiai` 的 `usage_counters` 未增加。

**尚未涵蓋**：本次在本機用 Preview 資料庫驗證伺服器程式路徑；未對已部署的 Preview 網址發出 HTTP 請求（Preview 的 `DATABASE_URL` 已設，部署後即會生效）。

## 第 6 段紀錄（Render worker 認證與授權，2026-12-11）

Commits：`c881812`（worker 端）、`470dc8e`（網站端呼叫與代理）。每個 commit 單獨通過 typecheck、lint、test、build。

**與派工說明不同之處（以規格文件為準）**：worker 憑證用 **`WORKER_SHARED_SECRET`**（CLAUDE_HANDOFF §V2-M0、TASKS M0-A-3、PRD §10-11 皆指定此名稱，且 PRD 要求不同用途的 token 分開），**不是** `V2_MACHINE_TOKEN`。`V2_MACHINE_TOKEN` 仍只用於呼叫本站 `/api/**`；worker 不接受它（有測試）。

**Worker 端**（`MoltiAI-/vidgo-video-prototype/scripts/`；只用 Node 內建模組，**無新增套件**）
- `worker-auth.mjs`：`Authorization: Bearer <WORKER_SHARED_SECRET>`，SHA-256 後 `timingSafeEqual` 常數時間比對；只認 header（不接受 query、cookie）。
- 未設定或少於 32 字元 → **所有請求 503**（安全失敗，只回變數名稱）；缺憑證／錯誤憑證 → **401**（`WWW-Authenticate: Bearer`）。
- 適用**所有端點**：`/render`、`/out/*`、`/health`、`/analyze`、`/api/diagnose` 及其他。`/health` 預設也要授權；只有明確設 `WORKER_PUBLIC_HEALTH=1` 時才公開，且只回 `{ok:true}`（給平台健康檢查用，需 Michael 決定）。
- CORS：`ALLOWED_ORIGIN` 精確比對白名單，忽略 `*`、只接受 https（或 localhost）；非白名單 Origin → 403，且不回 `Access-Control-Allow-Origin`。預檢只回應白名單，本身不給授權。
- 大小限制：`Content-Length` 超過上限 → 413（先驗證身分再檢查，匿名一律 401）；Busboy 串流限制每檔 20 MB、最多 9 檔、欄位 64 KB；JSON 64 KB。可用 `WORKER_MAX_FILE_BYTES`／`WORKER_MAX_BODY_BYTES` 調整。
- 上傳型別：副檔名白名單＋檔頭 magic bytes 比對；**SVG 與偽裝的執行檔 → 422**。
- 舊渲染器 `worker-server.mjs` 也套用同一檢查，且被 v2 啟動時**只聽 127.0.0.1**；v2 轉送時自行帶憑證。
- 工作檔清理：每次請求後刪除 `tmp/incoming/<job>`；`out/` 超過 `WORKER_OUTPUT_TTL_HOURS`（預設 24）的檔案每小時清除。
- 錯誤回應不再帶內部訊息（路徑等）；憑證不寫入 log、不出現在任何回應。

**網站端（Vercel）**
- `server/lib/video-worker.ts`：`workerFetch()` 自動帶 Bearer、移除 cookie、拒絕 redirect（避免憑證被轉到別的主機）；缺 `WORKER_SHARED_SECRET` 時**完全不送出請求**。worker 網址讀 `VIDEO_WORKER_URL`（相容舊的 `VITE_VIDEO_WORKER_URL`），必須 https（localhost 例外）。
- 新端點（都在 `/api/**` 授權之後；未登入 401）：
  | 端點 | 說明 |
  |---|---|
  | `POST /api/video/render` | 轉送到 worker `/render`；計入 `render-worker` 額度並寫稽核；上限 4 MB（Vercel 請求上限 4.5 MB）；回傳的 `videoUrl` 改寫為 `/api/video/media/<檔名>` |
  | `GET /api/video/media/:file` | 從 worker `/out/*` 串流 MP4、轉送 Range；檔名白名單（`*.mp4`，無路徑） |
- 改用 `workerFetch`：`/api/video/analyze`（未設定時退回手動資料，不中斷）、`/api/smoke`、`/api/autopilot-smoke`（測試圖改成 PNG）。
- 前端 Video Factory 改呼叫 `/api/video/render`，**不再直連 worker**；頁面 CSP `connect-src` 移除 worker 網域；檔案選擇移除 SVG；送出前檢查總大小 4 MB。
- worker 的 401／403／503 對瀏覽器一律顯示為 502 `worker_auth_failed`，不洩漏細節。

**測試**（`npm test`，全部 mock，不連網、不啟動 worker）：9 檔 136 項通過（新增 53 項）。涵蓋各端點無憑證／錯誤憑證 401、正確憑證通過、未設定 503、短憑證視為未設定、`V2_MACHINE_TOKEN` 不被 worker 接受、query／cookie 帶憑證無效、非白名單 Origin 403、CORS 不回 `*`、預檢、413、SVG／偽裝 exe 422、拒絕回應不含憑證且不寫 log、網站端缺憑證時不送請求、Bearer 正確附加、拒絕 redirect、代理路徑檢查、Range、預算護欄拒絕時不呼叫 worker；另以 `node --check` 檢查兩支 worker 檔語法。

**已知限制**
- 4 MB 上傳上限（Vercel Functions 請求本體限制）：大圖需先壓縮；M5 改為 Blob 上傳＋job API 後解除。
- 影片由 `/api/video/media` 串流；Vercel 對大型串流回應的實際行為，以及 iOS Safari 需要的 Range（worker `/out/*` 目前回 200 全檔），需在 Preview 實測。
- 渲染仍為同步請求（最長約 280 秒），M5 改成 job＋佇列＋進度。
- 未對任何執行中的 worker 或 Preview／Production 發出請求。

**部署順序（需 Michael 同意，由有權限的人執行；開發者不部署、不改服務設定）**
1. **Michael**：產生一組新的隨機值（至少 32 字元，建議 48 bytes 以上），只用於 worker，不可與 `V2_MACHINE_TOKEN`、`GROK_API_TOKEN` 相同；不要貼在聊天室。
2. **Michael（Vercel Preview）**：設定 `WORKER_SHARED_SECRET`、`VIDEO_WORKER_URL`（worker 的 https 網址），重新部署分支。舊 worker 會忽略多出的 header，此時 Preview 仍可運作。
3. **有 worker 主機權限的人**（Render 服務或 Windows 主機，依實際部署位置）：在 worker 環境設定相同的 `WORKER_SHARED_SECRET`、`ALLOWED_ORIGIN=https://molti-ai-drab.vercel.app,<Preview 網域>`（可選 `WORKER_PUBLIC_HEALTH=1`），部署本分支的 worker 程式並重新啟動。前面的反向代理（如 Caddy）不需改設定，`Authorization` header 會原樣轉送。
4. **時機注意**：步驟 3 之後，**目前的 Production（`main`）仍是瀏覽器直連 worker，Video Factory 渲染會失效**（URL 分析會退回手動資料）。建議等本分支合併上 Production 時再做步驟 3，或由 Michael 接受短暫停用。
5. **總經理（Preview 實測 M0-j）**：不帶憑證、帶錯誤憑證呼叫 worker `/render`、`/out/x.mp4`、`/health` → 401；帶非白名單 `Origin` → 403 且無 `Access-Control-Allow-Origin`；登入後在 Video Factory 渲染一支，Network 面板只出現 `/api/video/*`。

## 第 7 段紀錄（前端路由、深色主題、首頁骨架，2026-12-14）

Commit：`f616aee`（每個 commit 單獨通過 typecheck、lint、test、build）。Michael 2026-12-14 指示「照原本範圍繼續做第 3 到 8 段」，故未等總經理另行派工。

**路由**（`src/routes.ts` 純函式＋`src/router.tsx` History API；**無新增套件**）
- `/`、`/kpi`、`/war-room`、`/video-analysis`、`/video-factory`、`/filmora`、`/vidgo`、`/org`、`/agents/:id`（`grok`／`codex`／`gemini`），其他路徑顯示 404 頁（不是首頁、不是空白）。
- 舊連結導向：`?view=dashboard|sales|agents|management|analyze|create|video-factory`、`/dashboard`、`/sales`、`/analyze`、`/create`；`/?intake=1` → `/war-room?intake=1`（開啟新增潛在客戶表單）；結尾斜線正規化；保留其他 query 參數。
- `/api/*` 未被 SPA fallback 吃掉（`/api/v2/health` 本機實測仍回 JSON）。

**登入（前端）**：`src/auth.tsx` 只呼叫 `GET /api/auth/session`；未登入時任何路徑都顯示「使用 Google 登入」畫面，按鈕連到 `/api/auth/google/start?returnTo=<目前頁面>`（只接受站內路徑、不接受 `/api/`）；403（帳號不在 allowlist）、503（伺服器未設定）、連線錯誤各有說明。側邊欄有登出（`POST /api/auth/logout`）。前端不判斷登入結果，一律以伺服器 session 為準。

**移除**
- 寫死的工作區登入 `src/workspace-auth.tsx`（`michaelWorkspaceSession`）。
- Sales OS 示範種子（`seedState`）；舊版本存在瀏覽器裡的那一筆占位商機（`demo@example.com`＋`https://example.com`）載入時自動濾掉。空看板顯示空狀態。
- 首頁寫死的 `100%`、`30 日` 指標與 `SalesDashboardSnapshot`。
- 三支 DOM 補丁腳本 `public/ai-org-layout.js`、`public/competitor-fix.js`、`public/video-factory-v2.js` 與 `index.html` 的載入。必要行為併回 React：
  - 分析報告改用瀏覽器列印（`window.print()`＋列印樣式只印報告），中文不亂碼；移除原本手刻 Type1 字型 PDF（會亂碼）。
  - 競品清單中的已驗證 YouTube 連結變成可點連結（`rel="noopener noreferrer"`），標題「市場競品與標竿內容分析」附已驗證數量。
  - 影片生成按鈕下方的冷啟動說明。
  - `ai-org-layout.js` 的「DeepSeek 任務路由」與「角色工作台」沒有搬：與 `/org` 既有的部門 Agent 工作台功能重複；其「實際引擎皆為 DeepSeek」的揭露改為 `/org` 頁首的明確說明。
  - `video-factory-v2.js` 只是把 SVG 加回上傳類型（第 6 段已刻意移除）與改標題文字，不需保留。

**頁面**
- `/`（Command Center 骨架）：三張 Agent 卡（Grok Premium、ChatGPT Codex Plus、Gemini Pro）只顯示名稱、職責、「建置中」徽章、Open（`/agents/:id`）與 Open in New Tab（決策 6 的三個網址）；KPI、Pipeline 區塊顯示「建置中（V2-M2／M3）」，**不顯示任何數字**；快捷入口：ANALYZE URL、SCRIPT / 15S VIDEO、Filmora、Vidgo。
- `/kpi`、`/filmora`、`/vidgo`、`/agents/:id`：建置中頁，說明將來的資料來源，不編造內容。
- `/war-room`：沿用 Sales OS（9 階段），頁首標示「資料只存在這個瀏覽器（localStorage）；V2-M3 改為資料庫與七階段看板」。
- `/video-analysis`、`/video-factory`：沿用既有功能（M4、M5 重做）。
- `/org`：原組織圖與管理／自動化藍圖，頁首揭露「實際執行引擎：DeepSeek」。
- 瀏覽器既有資料遷移：舊工作區鍵 `ws_moltiai_michael` 的 Sales OS 與 Agent 執行紀錄一次性搬到 V2 工作區 `moltiai`（不覆蓋已存在的新資料），並清掉舊的本機登入資料。

**版面與主題**（`src/theme.css`、`src/layout.tsx`、`src/components/ui.tsx`）
- 單一深色 token（CSS 變數）、`color-scheme: dark`、`<meta name="color-scheme" content="dark">`、`theme-color`。
- 桌面固定側邊欄（順序依 CLAUDE_HANDOFF §6）；900px 以下改為頂部列＋漢堡選單（滑出、Esc／點背景關閉、切頁自動關閉）。
- 共用元件：`Card`、`StatusBadge`、`EmptyState`、`ErrorState`、`LoadingState`、`BuildingState`、`DataSourceNote`。
- 可點元素最小 44×44；grid 子元素 `min-width:0`，寬內容在自己的容器內捲動。

**本機實測（2026-12-14，`npm run build` 後以 `node .output/server/index.mjs` 在 127.0.0.1 啟動，Edge＋Playwright）**
- 登入狀態用本機臨時 `SESSION_SECRET`（只存在被 `.gitignore` 排除的 `tmp/`，非真實密鑰）簽一個 `michael@moltiai.com` 的 session；未登入狀態另跑一次。
- `scripts/accept/viewport.mjs`：12 個路徑 × 2 個尺寸 × 已登入／未登入，**全部 PASS**——HTTP 200、`scrollWidth ≤ 375／1440`（基準 670）、`color-scheme: dark`、亮色區塊 0、小於 44px 的可點元素 0、預期頁面有渲染（未登入時為登入頁）；`/api/v2/health` 回 JSON。
- 互動檢查 11 項全部 PASS：`?view=analyze` 導向、`?intake=1` 開表單、手機選單開關與 44px、側邊欄切頁不重新載入、選單切頁後關閉、瀏覽器上一頁、F5 留在原頁、Open in New Tab `rel`、未登入時 `returnTo` 帶原路徑、未登入呼叫受保護 API 仍 401。
- `npm test` 11 檔 170 項通過（新增 `tests/routes.test.ts` 29 項、`tests/storage.test.ts` 5 項）；typecheck 0、lint 0 warnings、build exit 0、`npm ci` exit 0。
- 驗收 grep：`michaelWorkspaceSession|seedState|示範` in `src` → 0；`index.html` 補丁腳本 → 0；`public/*.js` → 0；建置輸出 `sk-`／`AIza` → 0。A-DATA grep（`demo|示範|mock|fixture|faker|Math.random`）在正式程式命中 4 處，皆非假資料：`src/legacy/sales-os.tsx` 兩行註解、一行過濾舊占位商機的條件、一行回覆意圖分類關鍵字（客戶回信寫「demo」視為 HOT）。

**已知限制**
- 尚未在 Preview 上驗收（需總經理以 Google 登入或 session 執行 `scripts/accept/viewport.mjs`）。
- （已於裁判審查後修正：AI 失敗改為錯誤＋重試，見下方「獨立裁判審查後的修正」。）
- `/war-room` 資料仍在瀏覽器 localStorage，評分為本機規則（已標示「非 AI」）；M3 重做。
- 部門 Agent 執行紀錄仍存在瀏覽器（只是方便查看的歷史）。
- A-DARK 的 `axe-core` 對比檢查尚未加入腳本（目前以 token 設計確保：主要文字對背景約 15:1、次要文字約 7:1）。
- Google 登入失敗（例如 403 非 allowlist）時，callback 回傳的是 JSON 錯誤頁（伺服器端第 4 段行為），沒有導回前端錯誤畫面。

## 第 8 段紀錄（驗收截圖腳本，2026-12-14）

Commit：`f6cb06a`。`scripts/accept/viewport.mjs`（Playwright，唯讀，不送表單、不呼叫付費端點）：

```
node scripts/accept/viewport.mjs <BASE> [OUT_DIR=evidence]
# 選用環境變數（不會印出值）：
#   VERCEL_PROTECTION_BYPASS  Preview 的 Deployment Protection 繞過標頭
#   MOLTI_SESSION_COOKIE      已登入 session cookie 的值（檢查登入後頁面）
#   PLAYWRIGHT_CHANNEL        例如 msedge／chrome，使用本機已安裝的瀏覽器
```

- 路徑：上述 11 個路由＋一個不存在路徑（應為 404 頁）；尺寸 375×812、1440×900；每頁全頁截圖＋`report.json`。
- 檢查：HTTP 200、`scrollWidth ≤ 寬度`、`color-scheme: dark`、背景亮度 > 0.5 的區塊數 0、小於 44×44 的可點元素數 0（含核取方塊，`1f88484` 起）、預期的 `data-testid` 已渲染；另測 `GET /api/v2/health` 回 JSON。任一失敗 exit 1。
- 新增套件：`@playwright/test@1.57.0`（Apache-2.0、免費，devDependency）。不下載瀏覽器亦可用 `PLAYWRIGHT_CHANNEL=msedge`；在 CI 或 Linux 需另執行 `npx playwright install chromium`（免費）。

## 獨立裁判審查後的修正（2026-12-14）

開發者自己不判 PASS，所以另開一個沒看過實作過程的 AI 裁判，以 `224e1f4` 依 ACCEPTANCE 實測，並要求「當作真人操作」。裁判判 FAIL 的項目與處理：

| # | 裁判發現 | 處理 | Commit |
|---|---|---|---|
| 1 | G9（P0）War Room 把猜測當事實：訊號預設勾選、人數預設 20–49、產生草稿就把階段改成「已聯繫」、「AI Qualification」其實是規則、缺聯絡人直接標「未成交」、草稿寫了沒根據的「持續成長」 | 預設全不勾、產業/人數預設「未填」，沒證據時推薦「待評估」；按鈕改「規則評分（非 AI）」「依表單整理摘要」；缺聯絡人只是提示；本機草稿不改階段；刪掉無根據句子 | `099580a` |
| 2 | 已登入時不存在的 `/api/*` 回 200 HTML | `server/api/[...].ts` 回 404 JSON `not_found` | `5caa0da` |
| 3 | 影片分析 AI 失敗時仍顯示規則範本報告與 PDF；錯誤顯示原始 JSON、怪罪 DeepSeek；未設定 Google 登入時按鈕跳到原始 JSON 頁 | 失敗只顯示原因＋重試，不出範本；錯誤碼翻成白話（預算護欄、登入、權限）；登入按鈕先檢查，未設定時顯示可讀訊息 | `099580a` |
| 4 | 登出只清 cookie，複製的 cookie 12 小時內仍可用 | 登出寫入每位使用者的截止時間（`auth_session_cutoff`，migration 0002，以 email 的 sha256 為鍵），之前簽發的 session 一律 401 `session_revoked`；沒有資料庫時照樣清 cookie 並回報 `allSessionsRevoked:false`；資料庫檢查出錯時拒絕（503） | `5caa0da` |
| 5 | 手機：War Room 表單 11 個核取方塊只有 13×13；檢查腳本把核取方塊排除；品牌色白字對比 4.2:1 | 核取方塊 44×44；腳本不再排除；accent 改 `#5a43e6`（6.2:1） | `1f88484` |
| — | M0-a gitleaks 歷史 3 筆 | Michael 已決定：視為作廢、不改寫歷史（結案） | — |

**本機實測（build 後 127.0.0.1:3999，Edge）**：viewport 12 路徑 × 2 尺寸 × 已登入／未登入全部 PASS；互動檢查由 11 項增為 22 項全部 PASS（新增：表單核取方塊 44×44 且未預先勾選、產業/人數顯示「未填」、無證據推薦「待評估」、規則評分不把缺聯絡人標成未成交、草稿不改階段、舊標籤已消失、已登入的未知 API 回 404 JSON、登出回報是否撤銷全部 session、未設定 Google 時登入按鈕顯示可讀訊息）。`npm test` 12 檔 178 項、typecheck 0、lint 0、build 0、gitleaks staged 0。

**待辦（需授權）**：migration 0002 尚未套用到任何資料庫。

### 裁判第二輪（`f91cb8e`）與修正

裁判判定：上輪 FAIL 項目本機全部修正、回歸全過，但整卡 FAIL，原因兩項：

- **P0-1**：`f91cb8e` 在資料庫已設定、但沒有 `auth_session_cutoff` 表時，每個已登入 API 都會回 503（連登出也是），Preview 正是這個狀態。上一版本節寫的「套用前登出只會清 cookie」與實際不符。**修正**：查不到該表（Postgres 42P01）視同沒有撤銷功能——照常放行，登出回 `allSessionsRevoked:false`；其他資料庫錯誤仍回 503。新增單元測試。
- **P1-2**：勾了「明確拒絕聯絡」的名單仍可產生開發信、開 Gmail。**修正**：拒絕聯絡或疑似停業的名單不顯示產生草稿、跟進、Gmail 按鈕，函式層也擋。
- 同批修正 P2：評分摘要與表單摘要列出全部已勾選訊號（原本只列 5 項）；「標記未成交」不再自動寫入沒人填的原因。

修正後本機：`npm test` 12 檔 179 項、build 0；viewport 已登入／未登入 exit 0；互動檢查 24 項全 PASS。

**尚未處理的 P2（記錄，下一輪）**：Audit Log 每打一字記一筆、報價欄位打字就改階段；「自動化工作佇列」實為人工；Day 7 跟進文案不看產業、主旨用 Re:；預約連結預設首頁；成交金額可為 0；登出畫面未告知其他 session 未撤銷；同秒登出再登入會被拒；`DATABASE_URL` 格式錯時撤銷檢查略過；大寫 `/API/x` 回 HTML；未登入時 Google start 列出缺少的環境變數名稱。

### 裁判第三輪（`076a39d`，只測 P0-1／P1-2）與修正

- P0-1 已關閉（含真實 `NeonDbError` 的中介層端對端模擬：缺表放行、其他錯誤 503）。
- P1-2 未完全關閉：已有跟進信的名單改成拒絕聯絡／疑似停業後，Automation 分頁仍列出跟進信。**修正**：佇列排除這類名單。
- P3：只要錯誤碼 42P01 就放行，不看是哪張表。**修正**：訊息必須點名 `auth_session_cutoff` 才放行；新增「別的表 42P01 → 503」測試。
- 修正後：`npm test` 179 項、裁判自己的資料庫測試 14 項、裁判的介面腳本 28/28、互動檢查全 PASS、build 0。

## 下一步

- 獨立裁判確認第三輪修正後，V2-M0 可判「本機 PASS，Preview 待總經理驗收」。
- 「找客戶」需求草案交 Michael 與總經理審（規格目前沒有任何模組負責找新客戶）。
- 總經理：在 Preview 驗收第 7、8 段（Google 登入後取得 session，或用 `MOLTI_SESSION_COOKIE` 執行 `scripts/accept/viewport.mjs`），並判定 V2-M0 整卡。
- 總經理：複核「第 5 段實測」M0-d、M0-k 證據。
- Michael：在 Neon 主控台確認資料庫區域（vercel CLI 查不到）；Production 目前未連 Neon，上線前需另外決定是否連接並 migrate。
- Michael：依上方「部署順序」處理 `WORKER_SHARED_SECRET` 與 worker 部署；之後總經理實測 M0-j。
- V2-M0 八段皆已有程式；整卡 PASS 前不開始 V2-M8a。
