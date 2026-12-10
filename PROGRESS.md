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
| 3 | Repo 清理：移除 log 與殘留檔；gitleaks 掃完整 git 歷史（只回報數量與位置） | 已完成（gitleaks 由總經理本機執行，結果見「第 3 段紀錄」；金鑰處置待 Michael 最後確認） |
| 4 | 授權：共用授權模組、Google 登入四端點、簽章 session cookie、所有 `/api/**` 授權、middleware、CORS、安全標頭、`GET /api/v2/health` | 程式與單元測試完成（見「第 4 段紀錄」）；待 Michael 設定環境變數後於 Preview 實測 |
| 5 | Neon：`task_audit`、`usage_counters`、migrations；`services/` 預算護欄骨架 | 規劃中 |
| 6 | Render worker 授權（只寫程式與部署說明，不部署） | 規劃中 |
| 7 | 前端：URL 路由、深色 tokens、側邊欄／手機選單、共用元件、登入頁、首頁中控台骨架、`/org`、移除三支補丁腳本與寫死資料、修 375px 溢出 | 規劃中 |
| 8 | `scripts/accept/viewport.mjs`（Playwright 375／1440 截圖與 scrollWidth） | 規劃中 |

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

## 待 Michael 提供（不阻擋第 2、3 段）

- Google Cloud OAuth client（網頁應用程式）＋ Vercel Preview 環境變數：`GOOGLE_OAUTH_CLIENT_ID`、`GOOGLE_OAUTH_CLIENT_SECRET`、`GOOGLE_OAUTH_REDIRECT_URI`、`AUTH_ALLOWLIST`、`SESSION_SECRET`、`V2_MACHINE_TOKEN`。
  - `GOOGLE_OAUTH_REDIRECT_URI` 必須是 `https://<分支固定網域>/api/auth/google/callback`（路徑固定）；同一網址登記在 Google Cloud 的「已授權的重新導向 URI」。
  - `SESSION_SECRET`、`V2_MACHINE_TOKEN` 各自獨立隨機產生，至少 32 字元（建議 48 bytes 以上的隨機值），不可與 `GROK_API_TOKEN` 相同。
- Neon 免費資料庫（建議經 Vercel 整合）→ `DATABASE_URL`。
- Render worker：`WORKER_SHARED_SECRET` 設定與重新部署（第 6 段完成後）。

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

## 下一步

- Michael 最後確認：`.previewinfo`／`.rscinfo` 的 Next.js 金鑰記錄為已失效、不改寫歷史。
- Michael 設定 Vercel Preview 環境變數（見「待 Michael 提供」）後，於分支固定網域實測 M0-f／g／h。
- 第 5 段（Neon、`task_audit`、`usage_counters`）待總經理派工。
