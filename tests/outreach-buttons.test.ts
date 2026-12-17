import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canCreateDrafts, canSendAll, type OutreachButtonState } from '../src/outreach/buttons';

const ok: OutreachButtonState = { product: 'PDFelement', leadsLoaded: true, readyCount: 2, gmailConnected: true, busy: false };

describe('開發信按鈕能不能按', () => {
  it('預設（還沒選產品、名單還沒讀到、狀態未知）兩個按鈕都不能按', () => {
    const initial: OutreachButtonState = { product: '', leadsLoaded: false, readyCount: 0, gmailConnected: false, busy: false };
    expect(canCreateDrafts(initial)).toBe(false);
    expect(canSendAll(initial)).toBe(false);
  });

  it('名單讀取失敗（503）後選了產品：一鍵全部寄出仍不能按，放到草稿也不能按', () => {
    const failed = { ...ok, leadsLoaded: false, readyCount: 0 };
    expect(canSendAll(failed)).toBe(false);
    expect(canCreateDrafts(failed)).toBe(false);
  });

  it('選了產品但符合條件 0 家：兩個都不能按', () => {
    expect(canSendAll({ ...ok, readyCount: 0 })).toBe(false);
    expect(canCreateDrafts({ ...ok, readyCount: 0 })).toBe(false);
  });

  it('名單成功、有符合條件的列，但 Gmail 沒連接：一鍵全部寄出不能按，放到草稿可以按', () => {
    expect(canSendAll({ ...ok, gmailConnected: false })).toBe(false);
    expect(canCreateDrafts({ ...ok, gmailConnected: false })).toBe(true);
  });

  it('名單成功、有符合條件的列、Gmail 已連接：兩個都可以按', () => {
    expect(canSendAll(ok)).toBe(true);
    expect(canCreateDrafts(ok)).toBe(true);
  });

  it('沒選產品或處理中：兩個都不能按', () => {
    expect(canSendAll({ ...ok, product: '' })).toBe(false);
    expect(canCreateDrafts({ ...ok, product: '' })).toBe(false);
    expect(canSendAll({ ...ok, busy: true })).toBe(false);
    expect(canCreateDrafts({ ...ok, busy: true })).toBe(false);
  });

  it('頁面實際用這兩個判斷，而且不再用「只看有沒有選產品」', () => {
    const page = readFileSync(new URL('../src/pages/outreach.tsx', import.meta.url), 'utf8');
    expect(page).toContain('disabled={!canSendAll(buttonState)}');
    expect(page).toContain('disabled={!canCreateDrafts(buttonState)}');
    expect(page).not.toContain('disabled={!product || busy !== null}');
    expect(page).toContain('leadsLoaded: leads !== null && leadsError === null');
  });
});
