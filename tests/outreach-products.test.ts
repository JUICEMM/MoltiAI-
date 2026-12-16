import { describe, expect, it } from 'vitest';
import type { Lead } from '../src/leads/model';
import { ambiguousProductLeads, buildBatch, buildEmail, eligibility, isAmbiguousEdraw, leadsForProduct, outreachProducts, templateFor } from '../src/outreach/model';

// 合成資料，沒有真實客戶。
const lead = (id: string, product: string): Lead => ({
  id, name: '測試' + id, evidence: '官網公告有相關需求。', plan: '', product, timing: '', email: id + '@x.example.invalid', hasPublicEmail: true,
  precheck: 'yes', precheckNote: '', sendStatus: '尚未寄出', crmNote: '', crmLive: null, inResearchPool: false, sourceUrl: null, sourceCheck: '',
});

describe('下拉選單產品', () => {
  it('列出公司代理／合作的產品，並包含 AI 培訓課程', () => {
    expect(outreachProducts([])).toEqual(['PDFelement', 'Filmora', 'EdrawMind', 'EdrawMax', 'ONLYOFFICE', '1Password', 'Splashtop', 'ReelMate／Filmora.TV', 'VidGo', 'GMI Cloud', 'AI 培訓課程']);
  });
  it('RemotePC 不在選單，也不產生信', () => {
    expect(outreachProducts([lead('r', 'RemotePC')])).not.toContain('RemotePC');
    expect(templateFor('RemotePC')).toBeNull();
    expect(buildEmail(lead('r', 'RemotePC'))).toBeNull();
  });
  it('AI 培訓課程、線上課程、課程 都對到 AI 培訓課程', () => {
    for (const p of ['AI 培訓課程', '線上課程', '課程']) expect(templateFor(p)?.name).toBe('AI 培訓課程');
    const mail = buildEmail(lead('c', 'AI 培訓課程'))!;
    expect(mail.subject).toContain('AI 培訓課程');
    expect(mail.body).not.toMatch(/優惠|折扣|免費|價格|付款|保證/);
  });
  it('EdrawMind 與 EdrawMax 分開', () => {
    expect(templateFor('EdrawMind')?.name).toBe('EdrawMind');
    expect(templateFor('EdrawMax')?.name).toBe('EdrawMax');
    const leads = [lead('1', 'EdrawMind'), lead('2', 'EdrawMax'), lead('3', 'Edraw')];
    expect(leadsForProduct(leads, 'EdrawMind').map((l) => l.id)).toEqual(['1']);
    expect(leadsForProduct(leads, 'EdrawMax').map((l) => l.id)).toEqual(['2']);
  });
  it('只寫 Edraw 不硬分，標待確認，不進任何批次', () => {
    expect(isAmbiguousEdraw('Edraw')).toBe(true);
    expect(isAmbiguousEdraw('EdrawMind')).toBe(false);
    expect(templateFor('Edraw')).toBeNull();
    expect(eligibility(lead('3', 'Edraw'))).toEqual({ ok: false, reason: '產品只寫 Edraw，是 EdrawMind 還是 EdrawMax 待確認' });
    expect(ambiguousProductLeads([lead('1', 'EdrawMind'), lead('3', 'Edraw')]).map((l) => l.id)).toEqual(['3']);
    expect(buildBatch([lead('3', 'Edraw')], 'EdrawMind').emails).toHaveLength(0);
    expect(buildBatch([lead('3', 'Edraw')], 'EdrawMax').emails).toHaveLength(0);
  });
  it('Filmora.TV 仍對到 ReelMate／Filmora.TV', () => {
    expect(templateFor('filmora.tv')?.name).toBe('ReelMate／Filmora.TV');
  });
});
