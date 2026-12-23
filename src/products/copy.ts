// V2-M6 Filmora、V2-M7 VidGo 產品頁內容。
// 只使用 /workspace/board-1216/m6-m7-copy-draft.md 草稿中已附官方網址與擷取日期的內容（Michael 2026-12-23 同意依官網整理）。
// 不放未經確認的折扣、不放客戶資料；企業／教育方案維持「待確認」。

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
  title: string;
  positioning: string;
  featuresTitle: string;
  features: string[];
  systems?: string[];
  plansTitle: string;
  plans: ProductPlan[];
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
  title: 'VidGo AI',
  positioning: 'VidGo AI 是瞬影科技整合商品攝影、智能去背、AI 試穿、商品短影音、AI 數位人與室內設計渲染的一站式電商與品牌視覺工作台。',
  featuresTitle: '核心功能',
  features: [
    'AI 商品情境攝影棚與智能去背：一鍵去背、生成白底圖與高轉換商品情境圖，支援無損放大至 4K。',
    'AI 模特換裝與產品代言人：虛擬模特展示服裝穿搭，並可建立會說話的產品代言人影片。',
    '商品動態短影音：將靜態商品圖轉為社群動態短片，適用於電商上架與 IG／TikTok 廣告投放。',
    '室內與建築外觀設計渲染：上傳實景照、空屋或草圖，一鍵預覽 20 種以上空間設計風格。',
    '品牌視覺工具：涵蓋商品換色、AI 圖片修飾、Logo 概念生成與包裝圖案設計。',
  ],
  plansTitle: '方案與定價（官網公告，支援台灣 ECPay 金流）',
  plans: [
    { name: '免費體驗', price: '註冊即贈 40 點起步', detail: '無需信用卡' },
    { name: '基礎版', price: 'NT$699／月', detail: '320 點／月、1080p、無浮水印' },
    { name: '專業版', price: 'NT$1,499／月', detail: '800 點／月、4K、批次處理、無浮水印' },
    { name: '進階版', price: 'NT$1,999／月', detail: '1,500 點／月、4K、優先佇列、批次處理、無浮水印' },
    { name: '企業版', price: '詢價制', detail: '客製化點數、4K、優先佇列與 API 存取' },
  ],
  extras: {
    title: '彈性點數包（有效訂閱可加購、點數永不過期）',
    items: ['輕量補量 NT$299（190 點）', '標準補量 NT$499（350 點）', '專業補量 NT$999（740 點）'],
  },
  caveats: ['價格為擷取日的官網公告，實際價格與活動以官網當期公告為準。'],
  cta: '立即前往 vidgo.co 免費試用 40 點，或聯繫瞬影科技洽談企業版客製點數與 API 整合。',
  officialLinks: [
    { label: 'VidGo 官網', url: 'https://vidgo.co' },
    { label: 'VidGo 方案頁', url: 'https://vidgo.co/pricing' },
  ],
  sources: [
    { url: 'https://vidgo.co', captured: '2026-12-17 官網快取' },
    { url: 'https://vidgo.co/pricing', captured: '2026-12-17 官網快取' },
  ],
};
