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
| 4 | 授權：共用授權模組、Google 登入四端點、簽章 session cookie、所有 `/api/**` 授權、middleware、CORS、安全標頭、`GET /api/v2/health` | 規劃中 |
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

## 下一步

- Michael 最後確認：`.previewinfo`／`.rscinfo` 的 Next.js 金鑰記錄為已失效、不改寫歷史。
- 第 4 段（授權）進行中。
