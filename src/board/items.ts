// 整合工作看板的資料：依「工作」排，不依 Agent 排。
// 這個 repo 是公開的，所以這裡只放狀態與數量，不放客戶名稱、Email、電話、草稿內容或試算表 ID。
// 私人資料（找客戶清單、草稿）只用連結指到需要 Michael 登入才看得到的地方。

export const BOARD_COLUMNS = [
  { id: 'todo', label: '待處理' },
  { id: 'doing', label: '進行中' },
  { id: 'review', label: '待你審核' },
  { id: 'done', label: '已完成' },
] as const;

export type BoardColumnId = (typeof BOARD_COLUMNS)[number]['id'];

export interface BoardLink {
  label: string;
  /** 站內路徑（/leads）或需要登入的外部網址。 */
  href: string;
}

export interface BoardItem {
  id: string;
  /** 工作名稱（一列一件工作）。 */
  title: string;
  column: BoardColumnId;
  /** 目前狀態，一兩句話，沒查到的寫「待確認」。 */
  status: string;
  /** 下一步。 */
  next: string;
  /** 是否卡在 Michael 這邊；true 時寫明要他做什麼。 */
  blockedOnMichael: boolean;
  michaelAction?: string;
  links: BoardLink[];
  /** 哪個 AI 在做，只當備註，不拿來分組。 */
  note?: string;
}

/** 看板內容的更新時間（台北時間）。 */
export const BOARD_AS_OF = '2026-12-16 19:35（台北時間）';

export const BOARD_ITEMS: readonly BoardItem[] = [
  {
    id: 'outreach-drafts',
    title: '開發信草稿待審',
    column: 'review',
    status: '34 封已放在 michael@moltiai.com 的草稿匣（12/16 18:42–18:44 建立），都還沒寄出。其中 26 封可直接審，8 封主旨標了【待確認】。',
    next: '你審完後，決定哪些可以寄；寄信仍由 09:45 中控或你本人執行。',
    blockedOnMichael: true,
    michaelAction: '審核草稿匣的 34 封開發信',
    links: [{ label: '打開 Gmail 草稿匣（需登入）', href: 'https://mail.google.com/mail/u/?authuser=michael@moltiai.com#drafts' }],
    note: '草稿由金總經理建立',
  },
  {
    id: 'leads-list',
    title: '找客戶名單（12/16）',
    column: 'done',
    status: '私人試算表已整理 21 家：可進入寄信前檢查 3 家、待確認 2 家、不寄 16 家；寄送狀態全部「尚未寄出」。只有你的帳號能開。',
    next: '明天起每天補新名單，撥打時段每小時 5 家。',
    blockedOnMichael: false,
    links: [{ label: '站內找客戶頁', href: '/leads' }],
    note: '金總經理整理',
  },
  {
    id: 'v2-leads-page',
    title: '線上 V2 找客戶頁（/leads）',
    column: 'doing',
    status: '預覽站目前跑的是 f7faa5e（12/16 15:05 建置），頁面在，但還沒接上試算表，登入後看不到名單。GitHub 上已有 5128e67（無金鑰唯讀），預覽站還沒部署它，原因待確認。',
    next: '登入 Vercel，只在 Preview 設定唯讀環境變數並重新部署 5128e67，再登入實測 /leads。',
    blockedOnMichael: true,
    michaelAction: '登入 Vercel（dk6338）時提供驗證器 App 當下的 6 位數',
    links: [{ label: '站內找客戶頁', href: '/leads' }],
    note: '程式由 Claude Code 寫，金總經理驗收',
  },
  {
    id: 'auto-send-0945',
    title: '09:45 自動寄信',
    column: 'doing',
    status: '每天都有跑，但用的是 12/09 的舊規則。12/16 合格 0 家、寄出 0 封。新規則 v4 只在乾跑，還沒接進 09:45。',
    next: 'Codex 雲端中控換成 v4 規則、拿掉「本批明確放行」，先寄 1 封測試並對帳，通過才開每天上限。',
    blockedOnMichael: false,
    links: [],
    note: 'Codex 雲端中控負責；金總經理盒子上乾跑 12/12 通過',
  },
  {
    id: 'customer-demo',
    title: '客戶示範頁（AI Agents 平台示範）',
    column: 'review',
    status: '示範頁已上線，可直接打開（12/16 19:20 實測可打開）。這是給客戶看的示範，不是內部看板。',
    next: '你看過後決定能不能拿給客戶看。',
    blockedOnMichael: true,
    michaelAction: '看一次示範頁，決定能否給客戶',
    links: [{ label: '打開示範頁', href: 'https://headless-omiufleeuop-dk6338-1406.wix-site-host.com' }],
    note: '金總經理製作',
  },
  {
    id: 'claude-duet-handoff',
    title: 'Claude Duet 接手',
    column: 'done',
    status: '接手文件已放在 Google 雲端硬碟「MoltiAI｜AI 工作書」與 Windows 電腦。金總經理用量用完時，你只要對 Claude Duet 說「請你接手金總經理的工作」。',
    next: '工作進度變動時更新文件的「現在最優先」。',
    blockedOnMichael: false,
    links: [{ label: '打開接手文件（需登入）', href: 'https://docs.google.com/document/d/1TTOWRiKnlbPlTGZb1eX7iKzLxv4ximcmfrrZUGYtiqo/edit' }],
    note: '金總經理維護',
  },
  {
    id: 'integrated-board',
    title: '整合工作看板（本頁）',
    column: 'doing',
    status: '看板、聯絡 AI、產品開發信都已在分支 board/1216-integrated 完成並通過本機測試，但還沒推上 GitHub，所以 V2 預覽站還看不到這一頁。',
    next: '推上 GitHub 預覽分支，部署後登入 V2 實測 /board。',
    blockedOnMichael: false,
    links: [{ label: 'V2 首頁', href: '/' }],
    note: '金總經理製作；推送需要有 GitHub 權限的環境',
  },
  {
    id: 'v2-to-production',
    title: 'V2 合併到正式站',
    column: 'todo',
    status: '正式站 main 仍是 0609c46，V2 預覽分支還沒合併。正式站與預覽站都有 Vercel 登入保護。',
    next: '預覽站的找客戶頁與看板都實測通過後，再排給你決定要不要合併。',
    blockedOnMichael: false,
    links: [{ label: 'V2 首頁', href: '/' }],
    note: '合併由你決定；金總經理先驗收',
  },
  {
    id: 'product-outreach',
    title: '依產品產生開發信（放到草稿／一鍵寄出）',
    column: 'doing',
    status: '本頁下方「今天要開發的產品」：選產品後列出這個產品的潛在客戶與聯絡資料，按「放到草稿」會把客製化信放進 Gmail 草稿匣；「一鍵全部寄出」不用先按「放到草稿」，會先顯示產品、封數和主旨，你按「確定寄出」才寄。本機已用假信箱測過，線上還沒開。',
    next: '線上要先接上名單試算表，並讓 Google 授權加上 Gmail 權限與回呼網址。',
    blockedOnMichael: false,
    links: [{ label: '跳到產品開發信', href: '#outreach' }],
    note: '已聯絡過的公司、RemotePC 不會放進新開發信',
  },
  {
    id: 'ai-contact',
    title: '頁面聯絡各 AI',
    column: 'done',
    status: '本頁上方「聯絡 AI」：金總經理、Claude、ChatGPT、Gemini、Copilot、DeepSeek、Muse。DeepSeek 開啟站內 DeepSeek 工作台（/deepseek）。按下會複製派工句並開啟那個 AI，到對方頁面貼上送出。',
    next: '線上部署後即可使用。',
    blockedOnMichael: false,
    links: [{ label: '跳到聯絡 AI', href: '#ai-contact' }],
    note: '不會自動替你送出訊息，也不呼叫付費 API',
  },
];

export function itemsInColumn(column: BoardColumnId, items: readonly BoardItem[] = BOARD_ITEMS): BoardItem[] {
  return items.filter((item) => item.column === column);
}

export function blockedOnMichael(items: readonly BoardItem[] = BOARD_ITEMS): BoardItem[] {
  return items.filter((item) => item.blockedOnMichael);
}
