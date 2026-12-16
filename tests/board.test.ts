import { describe, expect, it } from 'vitest';
import { BOARD_COLUMNS, BOARD_ITEMS, blockedOnMichael, itemsInColumn } from '../src/board/items';
import { AGENT_IDS } from '../src/routes';

describe('整合工作看板', () => {
  it('只有四個欄位：待處理、進行中、待你審核、已完成', () => {
    expect(BOARD_COLUMNS.map((c) => c.label)).toEqual(['待處理', '進行中', '待你審核', '已完成']);
  });

  it('每件工作都落在其中一欄，欄位加總等於全部工作', () => {
    const total = BOARD_COLUMNS.reduce((n, c) => n + itemsInColumn(c.id).length, 0);
    expect(total).toBe(BOARD_ITEMS.length);
    expect(new Set(BOARD_ITEMS.map((i) => i.id)).size).toBe(BOARD_ITEMS.length);
  });

  it('依工作排而不是依 Agent 排：沒有以 Agent 名稱當欄位或工作', () => {
    const agentWords = [...AGENT_IDS, 'claude', 'chatgpt', 'gemini', 'copilot', 'muse'];
    for (const c of BOARD_COLUMNS) expect(agentWords.some((a) => c.label.toLowerCase().includes(a))).toBe(false);
    for (const i of BOARD_ITEMS) expect(agentWords.includes(i.title.toLowerCase())).toBe(false);
  });

  it('涵蓋必要工作', () => {
    const ids = BOARD_ITEMS.map((i) => i.id);
    for (const id of ['leads-list', 'outreach-drafts', 'v2-leads-page', 'auto-send-0945', 'customer-demo', 'claude-duet-handoff']) expect(ids).toContain(id);
  });

  it('卡在 Michael 的工作都寫明要他做什麼', () => {
    for (const i of blockedOnMichael()) expect(i.michaelAction && i.michaelAction.length > 0).toBe(true);
  });

  it('公開 repo 不放客戶個資：除了 Michael 本人信箱，沒有 Email、電話或試算表 ID', () => {
    const text = JSON.stringify(BOARD_ITEMS);
    const emails = text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? [];
    expect(emails.filter((e) => e !== 'michael@moltiai.com')).toEqual([]);
    expect(text).not.toMatch(/0\d{1,2}-?\d{6,8}/);
    expect(text).not.toMatch(/spreadsheets\/d\//);
  });
});
