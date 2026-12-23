import { describe, expect, it } from 'vitest';
import { FILMORA_PAGE, VIDGO_PAGE } from '../src/products/copy';

const all = [FILMORA_PAGE, VIDGO_PAGE];
const text = (p: (typeof all)[number]) => JSON.stringify(p);

describe('V2-M6／V2-M7 產品頁內容（只用草稿中已核對的官方資料）', () => {
  it('每頁都附官方來源網址與擷取日期', () => {
    for (const p of all) {
      expect(p.sources.length).toBeGreaterThan(0);
      for (const s of p.sources) {
        expect(s.url).toMatch(/^https:\/\//);
        expect(s.captured).toMatch(/^2026-12-\d{2}/);
      }
    }
    expect(FILMORA_PAGE.sources.map((s) => s.url)).toEqual(['https://filmora.wondershare.tw/', 'https://filmora.wondershare.tw/shop/buy/buy-video-editor.html']);
    expect(VIDGO_PAGE.sources.map((s) => s.url)).toEqual(['https://vidgo.co', 'https://vidgo.co/pricing']);
  });

  it('Filmora 價格與草稿一致，企業／教育方案為待確認', () => {
    const prices = Object.fromEntries(FILMORA_PAGE.plans.map((p) => [p.name, p.price]));
    expect(prices['進階年繳方案']).toBe('NT$1,880／年');
    expect(prices['超級年繳方案']).toBe('原價 NT$2,680／年');
    expect(prices['終身買斷方案']).toBe('NT$2,380 一次性支付');
    expect(FILMORA_PAGE.plans.find((p) => p.name === '企業／團隊與教育方案')).toMatchObject({ price: '待確認', pending: true });
  });

  it('Filmora 保留商用授權提醒', () => {
    expect(FILMORA_PAGE.caveats.join(' ')).toMatch(/商用授權提醒/);
    expect(FILMORA_PAGE.caveats.join(' ')).toMatch(/僅限非商業用途/);
  });

  it('VidGo 價格與草稿一致', () => {
    const prices = Object.fromEntries(VIDGO_PAGE.plans.map((p) => [p.name, p.price]));
    expect(prices).toMatchObject({ 基礎版: 'NT$699／月', 專業版: 'NT$1,499／月', 進階版: 'NT$1,999／月', 企業版: '詢價制' });
    expect(VIDGO_PAGE.extras?.items).toHaveLength(3);
  });

  it('沒有建置中字樣、沒有 Email 或客戶資料', () => {
    for (const p of all) {
      expect(text(p)).not.toMatch(/建置中/);
      expect(text(p)).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    }
  });
});
