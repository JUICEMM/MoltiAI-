// V2-M6 Filmora、V2-M7 VidGo 產品頁內容。
// 只使用 /workspace/board-1216/m6-m7-copy-draft.md 中已附官方網址與擷取日期的內容。
// Michael 2026-12-23 17:29（台北時間）：Filmora 文案定稿；VidGo 定稿並改為「內部使用來交付客戶服務」。
// 不放未經確認的折扣、不放客戶資料；Filmora 企業／教育方案價格未知，維持「待確認」。

export interface ProductPlan {
  name: string;
  price: string;
  detail?: string;
  pending?: boolean;
}

export interface ProductSource {
  url: string;
  captured: string;
}

export interface ProductContent {
  id: 'filmora' | 'vidgo';
  module: 'V2-M6' | 'V2-M7';
  /** 頁首小標，預設「產品頁」。 */
  eyebrow?: string;
  title: string;
  positioning: string;
  featuresTitle: string;
  features: string[];
  systems?: string[];
  /** 沒有方案表時省略 plansTitle／plans（例如 VidGo 內部使用頁不列對外訂閱價格）。 */
  plansTitle?: string;
  plans?: ProductPlan[];
  extras?: { title: string; items: string[] };
  caveats: string[];
  cta: string;
  officialLinks: { label: string; url: string }[];
  sources: ProductSource[];
}

export const FILMORA_PAGE: ProductContent = {
  id: 'filmora',
  module: 'V2-M6',
  title: 'Wondershare Filmora 16',
  positioning: 'Wondershare Filmora 16 是結合 AI 剪輯流程與多軌時間軸的影片剪輯軟體，適合社群創作者、企業行銷與教育培訓團隊快速完成從素材整理到成片輸出。',
  featuresTitle: '核心功能',
  features: [
    'AI 媒體分析與快速初剪：自動辨識人物、場景、語音與重點片段，支援以文字編輯影片與移除停頓。',
    '語音與字幕整合：支援語音轉文字自動字幕、動態字幕樣式與文字轉語音（33 種語言，含台灣繁體中文）。',
    'AI 生成與強化工具：支援文字／圖片轉影片、AI 影片延長、AI 智慧長片剪短片、AI 臉部馬賽克與畫面去噪增強。',
    '調色與多軌錄製：可同步錄製螢幕、攝影機與音訊分軌剪輯，內建色彩遮罩、曲線與色輪。',
    '創意素材與多平台交付：內建 290 萬以上創意素材，支援 4K 無浮水印輸出（付費方案）與 Final Cut Pro 7 XML 匯入匯出。',
  ],
  systems: ['Windows、macOS（桌面版）', 'iOS、iPadOS、Android（Filmora App）'],
  plansTitle: '官方方案與參考定價（個人版，台灣官網公告）',
  plans: [
    { name: '進階年繳方案', price: 'NT$1,880／年', detail: '含 1,000 AI 點數／月、10GB 雲端空間' },
    { name: '超級年繳方案', price: '原價 NT$2,680／年', detail: '含 2,000 AI 點數／月、100GB 雲端空間；活動折價依官網當期公告為準' },
    { name: '終身買斷方案', price: 'NT$2,380 一次性支付', detail: '含 1,000 AI 點數、僅限 Filmora 16 更新' },
    { name: '企業／團隊與教育方案', price: '待確認', detail: '採企業授權報價', pending: true },
  ],
  caveats: [
    '商用授權提醒：依官網常見問題，標示「可商用」之素材與 AI 音樂可用於商業用途；AI 繪畫、貼圖、文字轉影片及 AI 音效目前僅限非商業用途。',
    '價格為擷取日的官網公告，實際價格與活動以官網當期公告或報價單為準。',
  ],
  cta: '需要企業多席次授權、教育方案或線上產品展示，歡迎聯繫瞬影科技（MoltiAI）洽詢報價與 Demo。',
  officialLinks: [
    { label: 'Filmora 台灣官網', url: 'https://filmora.wondershare.tw/' },
    { label: 'Filmora 官方方案頁', url: 'https://filmora.wondershare.tw/shop/buy/buy-video-editor.html' },
  ],
  sources: [
    { url: 'https://filmora.wondershare.tw/', captured: '2026-12-23' },
    { url: 'https://filmora.wondershare.tw/shop/buy/buy-video-editor.html', captured: '2026-12-23' },
  ],
};

export const VIDGO_PAGE: ProductContent = {
  id: 'vidgo',
  module: 'V2-M7',
  eyebrow: '內部工具',
  title: 'VidGo AI（內部使用）',
  positioning: 'VidGo AI 是瞬影科技內部使用的 AI 影音與視覺工具，用來交付客戶服務，例如影音製作、商品與品牌素材產出，以及客戶專案的交付。',
  featuresTitle: '內部可用來交付客戶服務的功能',
  features: [
    '商品素材與智能去背：為客戶製作白底商品圖、商品情境圖，並可無損放大至 4K，用於客戶的商品頁與宣傳素材。',
    'AI 模特換裝與產品代言人：為客戶的服裝與商品產出模特展示圖，以及會說話的產品代言人影片。',
    '商品動態短影音：將客戶的靜態商品圖轉成社群動態短片，交付給客戶用於社群與廣告素材。',
    '室內與建築外觀設計渲染：依客戶提供的實景照、空屋或草圖，預覽 20 種以上空間設計風格，作為提案與交付素材。',
    '品牌視覺素材：為客戶處理商品換色、AI 圖片修飾、Logo 概念與包裝圖案設計。',
  ],
  extras: {
    title: '內部使用方式',
    items: [
      '由瞬影科技內部操作 VidGo，依客戶需求產出影音與視覺素材，再交付給客戶。',
      'VidGo 不在本看板作為對外自助訂閱或線上銷售的產品。',
      '客戶專案的報價、交付範圍與交期，由瞬影科技依個案確認後提供。',
    ],
  },
  caveats: [
    '交付前確認素材授權與使用範圍，並依客戶需求檢查成品內容。',
    '功能說明依 VidGo 官網擷取日的資料整理，實際可用功能以 VidGo 當期版本為準。',
  ],
  cta: '客戶需要影音製作、素材產出或專案交付時，由瞬影科技內部使用 VidGo 完成並交付；需求與交付內容請聯繫瞬影科技（MoltiAI）。',
  officialLinks: [
    { label: 'VidGo 官網（功能參考）', url: 'https://vidgo.co' },
  ],
  sources: [
    { url: 'https://vidgo.co', captured: '2026-12-17 官網快取' },
  ],
};
