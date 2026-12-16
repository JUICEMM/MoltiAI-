import { describe, expect, it } from 'vitest';
import { buildLeads, classifyStage, EMPTY_FILTER, filterLeads, safeHttpUrl, summarizeCrm, tableToRecords, type Table } from '../../src/leads/model';

// 合成測試資料（不是真實客戶）。
const LEADS: Table = [
  ['編號', '單位', '公開需求證據', '建議方案', '產品類別', '時機', '公開商務 Email', '有無公開信箱', '可否進入寄信前檢查', '原因／下一步', '寄送狀態', 'CRM 比對', '來源連結', '來源連結檢查（12/17 09:00 重測）'],
  ['1', '甲測試大學（圖書館）', 'PDF 軟體採購公告', 'PDFelement 教育版', 'PDFelement', '高', 'lib@a-test.edu.tw', '有', '可', '有公開 email', '尚未寄出', 'CRM 銷售追蹤無同名', 'https://example.org/a', '可開'],
  ['2', '乙測試局', '影音剪輯標案', 'Filmora 企業版', 'Filmora', '中', '無', '無', '否', '無公開 email', '尚未寄出', 'CRM 銷售追蹤無同名', 'javascript:alert(1)', ''],
  ['3', '丙測試國小', 'Filmora 教育版比價', 'Filmora 教育版', 'Filmora', '中', 'teacher@c-test.edu.tw', '有', '待確認', '疑似個人信箱', '尚未寄出', '', 'https://example.org/c', ''],
  ['', '', '', '', '', '', '', '', '', '', '', '', '', ''],
];
const CRM: Table = [
  ['收到時間', '公司名稱', '聯絡人', 'Email', '產品', '階段', '最後聯絡日'],
  ['', '甲測試大學', '王小明', 'secret@a-test.edu.tw', 'PDFelement', '需求確認', '2026-12-01'],
  ['', '丁公司', '李', 'x@d.test', 'Filmora', '成交／已交付', '2026-11-01'],
];

describe('classifyStage（固定規則，順序有效）', () => {
  it.each([
    ['成交', '成交'], ['成交／售後回覆完成', '成交'], ['Bounce／停止序列', '退信'], ['退信', '退信'],
    ['流失／預算未通過', '流失'], ['CLOSED_LOST', '流失'], ['排除｜供應商', '流失'], ['P5 Exclude｜x', '流失'], ['Low Fit｜y', '流失'],
    ['Nurture Hold｜D+3後無回覆', '無回覆或暫停'], ['暫停／No Response', '無回覆或暫停'], ['STOP｜真人NO', '無回覆或暫停'], ['PAUSE｜2027', '無回覆或暫停'],
    ['需求確認', '有回覆'], ['資格確認', '有回覆'], ['Warm Lead｜Hold', '有回覆'], ['暫無需求', '有回覆'],
    ['已寄出｜待回覆', '已寄出等待回覆'], ['已寄首封', '已寄出等待回覆'], ['已寄D0｜14日冷卻', '已寄出等待回覆'],
    ['培育', '未寄、培育或研究中'], ['RESEARCH_ONLY｜待驗證', '未寄、培育或研究中'], ['', '未寄、培育或研究中'],
  ])('%s → %s', (stage, expected) => expect(classifyStage(stage)).toBe(expected));

  it('「成交」只看開頭；退信優先於流失', () => {
    expect(classifyStage('未成交｜流失')).toBe('流失');
    expect(classifyStage('流失｜Bounce')).toBe('退信');
  });
});

describe('buildLeads', () => {
  const leads = buildLeads(LEADS, CRM, null);
  it('略過空白列，保留每家欄位', () => {
    expect(leads).toHaveLength(3);
    expect(leads[0]).toMatchObject({ name: '甲測試大學（圖書館）', email: 'lib@a-test.edu.tw', hasPublicEmail: true, precheck: 'yes', product: 'PDFelement', sendStatus: '尚未寄出' });
  });
  it('「無」不是 Email；危險連結被丟掉', () => {
    expect(leads[1].email).toBeNull();
    expect(leads[1].hasPublicEmail).toBe(false);
    expect(leads[1].sourceUrl).toBeNull();
  });
  it('待確認的寄信前檢查保持待確認', () => expect(leads[2].precheck).toBe('pending'));
  it('來源連結檢查欄名帶日期也讀得到', () => expect(leads[0].sourceCheck).toBe('可開'));
  it('CRM 即時比對只帶公司、階段與分類，不帶聯絡人或 Email', () => {
    expect(leads[0].crmLive).toEqual({ company: '甲測試大學', stage: '需求確認', crmClass: '有回覆' });
    expect(JSON.stringify(leads)).not.toContain('secret@a-test.edu.tw');
    expect(JSON.stringify(leads)).not.toContain('王小明');
  });
});

describe('summarizeCrm', () => {
  it('依分類計數，清單不含聯絡資料', () => {
    const s = summarizeCrm(CRM);
    expect(s.total).toBe(2);
    expect(s.counts.find((c) => c.crmClass === '成交')?.count).toBe(1);
    expect(s.counts.find((c) => c.crmClass === '有回覆')?.count).toBe(1);
    expect(s.won).toEqual([{ company: '丁公司', product: 'Filmora', stage: '成交／已交付', lastContact: '2026-11-01' }]);
    expect(JSON.stringify(s)).not.toMatch(/secret@|x@d\.test|王小明/);
  });
  it('表頭上方有標題列也找得到表頭', () => {
    expect(tableToRecords([['標題'], ['說明'], ['公司名稱', '階段'], ['A', '成交']], ['公司名稱', '階段'])).toEqual([{ 公司名稱: 'A', 階段: '成交' }]);
  });
});

describe('filterLeads（搜尋與篩選）', () => {
  const leads = buildLeads(LEADS, CRM, null);
  const names = (f: Partial<typeof EMPTY_FILTER>) => filterLeads(leads, { ...EMPTY_FILTER, ...f }).map((l) => l.name);
  it('空條件全部顯示', () => expect(names({})).toHaveLength(3));
  it('關鍵字搜尋單位、方案、Email，不分大小寫與全半形', () => {
    expect(names({ query: '乙測試' })).toEqual(['乙測試局']);
    expect(names({ query: 'ＦＩＬＭＯＲＡ' })).toEqual(['乙測試局', '丙測試國小']);
    expect(names({ query: 'LIB@A-TEST' })).toEqual(['甲測試大學（圖書館）']);
    expect(names({ query: 'filmora 教育版' })).toEqual(['丙測試國小']);
    expect(names({ query: '不存在的單位' })).toEqual([]);
  });
  it('依公開信箱、寄信前檢查、產品類別篩選，可組合', () => {
    expect(names({ email: 'yes' })).toEqual(['甲測試大學（圖書館）', '丙測試國小']);
    expect(names({ email: 'no' })).toEqual(['乙測試局']);
    expect(names({ precheck: 'yes' })).toEqual(['甲測試大學（圖書館）']);
    expect(names({ precheck: 'pending' })).toEqual(['丙測試國小']);
    expect(names({ product: 'Filmora', email: 'yes' })).toEqual(['丙測試國小']);
  });
  it('safeHttpUrl 只放行 http(s)', () => {
    expect(safeHttpUrl('https://a.test/x')).toBe('https://a.test/x');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,x')).toBeNull();
  });
});
