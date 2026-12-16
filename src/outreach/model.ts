// 依產品產生客製化開發信（純函式，前後端共用，有單元測試）。
// 公開 repo：這裡只放產品範本與規則，不放任何客戶名稱、Email、電話或草稿全文。
// 客戶資料只在執行時從私人試算表讀進來（/api/v2/leads），不寫進 repo。

import type { Lead } from '../leads/model';

/** RemotePC 不進開發信（Michael 規則）。 */
export const EXCLUDED_PRODUCTS = ['RemotePC'] as const;

export interface ProductTemplate {
  /** 下拉選單顯示的名稱，也用來比對試算表「產品類別」欄（不分大小寫、包含即算）。 */
  name: string;
  /** 比對試算表產品類別用的關鍵字。 */
  match: string[];
  /** 信中產品段落：只寫一般用途，不寫未核實的數字、價格、優惠或試用承諾。 */
  pitch: string;
  /** 單一主 CTA（依公司簽名規範的保守版本）。 */
  cta: string;
}

export const PRODUCT_TEMPLATES: readonly ProductTemplate[] = [
  {
    name: 'PDFelement',
    match: ['pdfelement', 'pdf'],
    pitch: 'Wondershare PDFelement 可用來處理 PDF 編輯、掃描文件 OCR、表單與批次轉檔，適合文件量大、需要多人一起處理 PDF 的團隊。實際適用版本與席次，會依貴單位的使用情境確認。',
    cta: '若貴單位有評估需要，回覆預計席次與使用情境即可，我們先確認適用的企業方案及試用方式。',
  },
  {
    name: 'Filmora',
    match: ['filmora'],
    pitch: 'Wondershare Filmora 適合需要固定產出行銷、教學或宣導影片的團隊，剪輯、字幕與範本可以讓非專業剪輯人員也能完成日常影片。商用素材與團隊授權條件會依實際用途確認。',
    cta: '若貴單位有評估需要，回覆預計席次與使用情境即可，我們先確認適用的企業方案及試用方式。',
  },
  {
    name: 'EdrawMind',
    match: ['edrawmind', 'edraw mind'],
    pitch: 'Wondershare EdrawMind 是心智圖工具，適合需要整理構想、專案規劃或會議重點的團隊。適用版本與席次會依貴單位的使用情境確認。',
    cta: '若貴單位有評估需要，回覆預計席次與使用情境即可，我們先確認適用的企業方案及試用方式。',
  },
  {
    name: 'EdrawMax',
    match: ['edrawmax', 'edraw max'],
    pitch: 'Wondershare EdrawMax 是圖表工具，適合需要製作流程圖、組織圖或各類圖表文件的團隊。適用版本與席次會依貴單位的使用情境確認。',
    cta: '若貴單位有評估需要，回覆預計席次與使用情境即可，我們先確認適用的企業方案及試用方式。',
  },
  {
    name: 'ONLYOFFICE',
    match: ['onlyoffice'],
    pitch: 'ONLYOFFICE 提供文件、試算表與簡報的多人協作，可選擇雲端或自行部署，並可與既有系統整合。適用的 edition、部署方式與格式相容性，會依貴單位環境逐項確認。',
    cta: '可回覆預計人數及部署方式，我們先確認適用方案。',
  },
  {
    name: '1Password',
    match: ['1password'],
    pitch: '1Password 協助團隊集中管理帳號密碼與共用權限，人員到職、離職時的權限交接也比較好控管。SSO、MFA 等功能依方案不同，會依貴單位需求確認。',
    cta: '想先體驗 1Password 的團隊密碼管理？直接回覆「試用」，我們會先確認貴司是否符合免費試用資格及適用條件，再協助安排。',
  },
  {
    name: 'Splashtop',
    match: ['splashtop'],
    pitch: 'Splashtop 提供遠端存取與遠端支援，適合有分散據點或需要遠端協助同仁的 IT 團隊。商務供應條件與授權範圍會先確認，再提供建議。',
    cta: '可回覆需要連線的端點數量與支援方式，我們先確認適用方案。',
  },
  {
    name: 'ReelMate／Filmora.TV',
    match: ['reelmate', 'filmora.tv', '萬興劇廠'],
    pitch: 'ReelMate（萬興劇廠）與 Filmora.TV 適合需要批量產出短影音或 AI 內容的團隊。點數額度、充值與商用權利會依實際需求逐項確認，不先承諾價格。',
    cta: '若貴團隊有短影音／AI 內容批量產出需求，回覆此信即可，我們先確認適用方案與所需額度。',
  },
  {
    name: 'VidGo',
    match: ['vidgo'],
    pitch: 'VidGo 協助團隊把課程、產品介紹或宣導內容做成影片。實際可交付的內容與方案，會依貴單位的內容量與用途先確認。',
    cta: '可回覆每月大約需要的影片數量與用途，我們先確認可提供的做法。',
  },
  {
    name: 'GMI Cloud',
    match: ['gmi'],
    pitch: 'GMI Cloud 提供 GPU 算力，適合有 LLM 訓練、推論或模型部署需求的團隊。規格、容量與時程會依實際需求查核後再提供。',
    cta: '可回覆需要的 GPU 規格與使用期間，我們先確認可供應的方案。',
  },
  {
    name: 'AI 培訓課程',
    match: ['ai 培訓課程', 'ai培訓課程', '培訓課程', '線上課程', '課程'],
    pitch: '瞬影科技 MoltiAI 提供 AI 應用相關的培訓課程，協助團隊把 AI 工具用在日常工作上。課程內容、上課方式與適合的對象，會依貴單位的需求先確認。',
    cta: '可回覆預計參加人數與想學的主題，我們先確認適合的課程與安排。',
  },
];

export const isExcludedProduct = (product: string): boolean =>
  EXCLUDED_PRODUCTS.some((p) => product.toLowerCase().includes(p.toLowerCase()));

/** 試算表的產品類別 → 範本；找不到範本回 null（不硬套別的產品）。 */
/**
 * 產品類別只寫 Edraw、沒寫 Mind 或 Max：兩個是不同產品，不硬分到其中一個，標「待確認」。
 */
export const isAmbiguousEdraw = (product: string): boolean => {
  const p = product.toLowerCase();
  return p.includes('edraw') && !p.includes('mind') && !p.includes('max');
};

export function templateFor(product: string): ProductTemplate | null {
  if (isExcludedProduct(product)) return null;
  if (isAmbiguousEdraw(product)) return null;
  const p = product.toLowerCase();
  // 先比較長的關鍵字，避免「Filmora.TV」被當成「Filmora」。
  const candidates = PRODUCT_TEMPLATES.flatMap((t) => t.match.map((m) => ({ t, m }))).sort((a, b) => b.m.length - a.m.length);
  return candidates.find(({ m }) => p.includes(m))?.t ?? null;
}

/** 下拉選單：範本產品 + 名單裡出現、且有範本的產品；排除 RemotePC。 */
export function outreachProducts(leads: readonly Lead[]): string[] {
  const names = new Set(PRODUCT_TEMPLATES.map((t) => t.name));
  for (const lead of leads) {
    const t = templateFor(lead.product);
    if (t) names.add(t.name);
  }
  return [...names];
}

export type Eligibility = { ok: true } | { ok: false; reason: string };

/**
 * 這家能不能放進「新開發信」批次。只要有一項不確定就不放（HOLD），不猜。
 * 已聯絡過的公司（CRM 有紀錄、寄送狀態已寄）不再當新開發信。
 */
export function eligibility(lead: Lead): Eligibility {
  if (isExcludedProduct(lead.product)) return { ok: false, reason: 'RemotePC 不進開發信' };
  if (isAmbiguousEdraw(lead.product)) return { ok: false, reason: '產品只寫 Edraw，是 EdrawMind 還是 EdrawMax 待確認' };
  if (!templateFor(lead.product)) return { ok: false, reason: '這個產品還沒有核可的信件範本' };
  if (!lead.email || !lead.hasPublicEmail) return { ok: false, reason: '沒有公開商務 Email' };
  if (lead.crmLive) return { ok: false, reason: 'CRM 已有這家（已聯絡過），不當新開發信' };
  if (/已寄|寄出|sent/i.test(lead.sendStatus) && !/尚未|未寄/.test(lead.sendStatus)) return { ok: false, reason: '寄送狀態顯示已寄過' };
  if (lead.precheck !== 'yes') return { ok: false, reason: lead.precheck === 'no' ? '寄信前檢查：不可' : '寄信前檢查：待確認' };
  return { ok: true };
}

export function leadsForProduct(leads: readonly Lead[], productName: string): Lead[] {
  return leads.filter((lead) => templateFor(lead.product)?.name === productName);
}

export const SIGNATURE = [
  '--',
  '黃唯植 Michael Huang',
  'michael@moltiai.com',
  '瞬影科技 MoltiAI｜企業 AI 與正版軟體整合服務',
  '經濟部商發署數位轉型培訓機構',
  'TOPS 台北好購網科技服務供應商',
  '國際正版軟體代理與合作夥伴 ONLYOFFICE・Wondershare・1Password・Splashtop・RemotePC・GMI Cloud',
  'TEL 02-2634-2616',
  'WEB https://www.moltiai.com',
  '線上會議預約 https://calendar.app.google/VruV31X5Hkr87g439',
  '',
  '若不希望再收到此類資訊，回覆「停止聯絡」即可，我們會停止主動聯繫。',
].join('\n');

export interface OutreachEmail {
  leadId: string;
  to: string;
  subject: string;
  body: string;
  product: string;
}

const firstSentence = (text: string): string => {
  const t = text.replace(/\s+/g, ' ').trim();
  const cut = t.search(/[。；;！!？?]/);
  return (cut > 0 ? t.slice(0, cut + 1) : t).slice(0, 120);
};

/**
 * 產生一封客製化開發信（純文字）。客製化來源只用試算表裡已整理的「公開需求證據」與「建議方案」，
 * 證據寫成「我們看到」而不是斷定痛點；沒有證據就不產生（回 null），不用空泛內容湊。
 */
export function buildEmail(lead: Lead): OutreachEmail | null {
  const t = templateFor(lead.product);
  if (!t || !lead.email) return null;
  const evidence = firstSentence(lead.evidence);
  if (!evidence) return null;
  const plan = lead.plan ? firstSentence(lead.plan) : '';
  const lines = [
    lead.name + ' 您好：',
    '',
    '我是瞬影科技 MoltiAI 的黃唯植。我們在公開資料中看到：' + evidence,
    '想請教貴單位目前在這部分，是否也正在找更順手的工具？',
    '',
    t.pitch,
    ...(plan ? ['', '依我們目前的了解，初步建議：' + plan] : []),
    '',
    t.cta,
    '',
    SIGNATURE,
  ];
  return { leadId: lead.id, to: lead.email, subject: lead.name + '｜' + t.name + ' 使用情境請教', body: lines.join('\n'), product: t.name };
}

/** 一批信：只含合格的；同一個 Email 只留一封。 */
export function buildBatch(leads: readonly Lead[], productName: string): { emails: OutreachEmail[]; held: { leadId: string; name: string; reason: string }[] } {
  const emails: OutreachEmail[] = [];
  const held: { leadId: string; name: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const lead of leadsForProduct(leads, productName)) {
    const e = eligibility(lead);
    if (!e.ok) { held.push({ leadId: lead.id, name: lead.name, reason: e.reason }); continue; }
    const email = buildEmail(lead);
    if (!email) { held.push({ leadId: lead.id, name: lead.name, reason: '沒有公開需求證據，無法客製化' }); continue; }
    const key = email.to.toLowerCase();
    if (seen.has(key)) { held.push({ leadId: lead.id, name: lead.name, reason: '同一個 Email 已在這批' }); continue; }
    seen.add(key);
    emails.push(email);
  }
  return { emails, held };
}


/** 名單裡產品待確認的列（例如只寫 Edraw）。不放進任何產品的開發信。 */
export const ambiguousProductLeads = (leads: readonly Lead[]): Lead[] => leads.filter((lead) => isAmbiguousEdraw(lead.product));
