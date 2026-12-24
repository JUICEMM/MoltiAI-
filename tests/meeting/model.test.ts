import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { splitSqlStatements } from '../../scripts/db-migrate.mjs';
import { MEETINGS_DDL } from '../../services/db/meetings';
import { AGENTS } from '../../src/config/agents';
import {
  aiStatusLabel, formatDecisionReply, hasUnansweredMention, isRecentlyActive, MEETING_AI_MEMBERS, MEETING_MEMBERS, memberById, mentionInsert, parseMentions, splitMentionParts, summonNote, summonPrompt, taipeiTime, truncate, unreadLabel, unreadMembers, validateConclusion, validateDecisionReply, withCopilotProxyPrefix,
  type Meeting, type MeetingMessage,
} from '../../src/meeting/model';

const meeting: Meeting = { id: 'M-20261223-AB12', title: '回報今天進度', topic: '', status: 'open', conclusion: null, messageCount: 1, pendingDecisions: 0, createdBy: 'boss', closedBy: null, createdAt: '2026-12-23T10:00:00Z', closedAt: null, updatedAt: '2026-12-23T10:00:00Z' };
const message: MeetingMessage = { id: '1', meetingId: meeting.id, seq: 1, senderId: 'grok', senderName: '金總經理（Grok Bot）', roleLabel: '', content: '進度正常', needsDecision: true, decisionResolved: false, createdAt: '2026-12-23T16:30:00Z' };

describe('會議室成員', () => {
  it('老闆加七位 AI，與 V2 名單一致；探吉與 Muse 只有一個座位', () => {
    expect(MEETING_MEMBERS.map((m) => m.id)).toEqual(['boss', 'grok', 'chatgpt', 'claude', 'gemini', 'muse', 'copilot', 'deepseek']);
    expect(MEETING_AI_MEMBERS.map((m) => m.name)).toEqual(AGENTS.map((a) => a.name));
    expect(MEETING_MEMBERS.filter((m) => /探吉|Muse/i.test(m.name)).map((m) => m.name)).toEqual(['探吉（Muse AI）']);
    expect(memberById('tanji')?.id).toBe('muse');
    expect(memberById('manus')).toBeNull();
  });
});

describe('已讀與結論', () => {
  it('列出還沒讀到最新的人；沒有紀錄的人也算未讀', () => {
    const all = MEETING_MEMBERS.map((m) => ({ memberId: m.id, lastReadSeq: 3, lastActiveAt: '' }));
    expect(unreadMembers(all, 3)).toEqual([]);
    expect(unreadMembers(all.filter((r) => r.memberId !== 'muse').map((r) => (r.memberId === 'boss' ? { ...r, lastReadSeq: 2 } : r)), 3)).toEqual(['boss', 'muse']);
    expect(unreadMembers([], 0)).toEqual([]);
  });

  it('沒有發言時不說「全員已讀」', () => {
    const active = { meeting: { ...meeting, messageCount: 0 }, messages: [], receipts: [], unread: [] };
    expect(unreadLabel(null)).toBe('目前沒有會議');
    expect(unreadLabel(active)).toBe('還沒有發言');
    expect(unreadLabel({ ...active, meeting })).toBe('全員已讀');
    expect(unreadLabel({ ...active, meeting, unread: ['boss', 'muse'] })).toBe('老闆、探吉（Muse AI）');
  });

  it('結論必填，最多 4000 字', () => {
    expect(validateConclusion({ conclusion: ' 通過 ' })).toEqual({ ok: true, value: '通過' });
    for (const v of [null, {}, { conclusion: '　' }, { conclusion: 1 }, { conclusion: '字'.repeat(4001) }]) expect(validateConclusion(v).ok).toBe(false);
  });

  it('待拍板回覆會帶上原發言編號與名稱', () => {
    expect(formatDecisionReply(2, 'Claude Pro／Duet', '先做這個')).toBe('回覆 #2（Claude Pro／Duet）：先做這個');
    expect(validateDecisionReply({ content: ' 先做這個 ' }, 2, 'Claude Pro／Duet')).toEqual({ ok: true, value: '回覆 #2（Claude Pro／Duet）：先做這個' });
    expect(validateDecisionReply({ content: '  ' }, 2, 'Claude').ok).toBe(false);
  });
});

describe('顯示與叫人進場', () => {
  it('時間一律是台北時間，午夜不會寫成 24 時', () => {
    expect(taipeiTime('2026-12-23T16:00:00Z')).toBe('2026/12/24 00:00');
    expect(taipeiTime('壞資料')).toBe('時間不明');
  });

  it('綠點只看 15 分鐘內；截斷不會切壞表情符號', () => {
    expect(isRecentlyActive('2026-12-23T10:00:00Z', '2026-12-23T10:15:00Z')).toBe(true);
    expect(isRecentlyActive('2026-12-23T10:00:00Z', '2026-12-23T10:16:00Z')).toBe(false);
    expect(isRecentlyActive(undefined, '2026-12-23T10:16:00Z')).toBe(false);
    expect(truncate('😀😀😀', 2)).toBe('😀😀…');
  });

  it('進場內容帶會議、成員代號與端點，不含權杖；每位 AI 都有接法說明', () => {
    const text = summonPrompt({ member: MEETING_AI_MEMBERS[4], meeting, messages: [message], endpoint: 'https://example.com/api/mcp/meeting', isHost: true });
    for (const part of [meeting.id, meeting.title, 'member_id 填 muse', 'https://example.com/api/mcp/meeting', '#1 金總經理（Grok Bot） 2026/12/24 00:30［待老闆拍板］：進度正常', '協調中心主持人']) expect(text).toContain(part);
    expect(text).not.toMatch(/Bearer|TOKEN|權杖/i);
    for (const m of MEETING_AI_MEMBERS) expect(summonNote(m.id)).toBeTruthy();
  });

  it('被 @ 的 AI 在進場內容會看到優先回覆標記', () => {
    const asked = { ...message, content: '@探吉 請回報今天內容進度' };
    const text = summonPrompt({ member: MEETING_AI_MEMBERS[4], meeting, messages: [asked], endpoint: 'https://example.com/api/mcp/meeting', isHost: false });
    expect(text).toContain('［@你，請優先回覆］');
    expect(summonPrompt({ member: MEETING_AI_MEMBERS[0], meeting, messages: [asked], endpoint: 'https://example.com/api/mcp/meeting', isHost: false })).not.toContain('［@你，請優先回覆］');
  });
});

describe('@ 點名 AI', () => {
  it('插入名稱與解析結果一致，可同時點名多位', () => {
    expect(MEETING_AI_MEMBERS.map((m) => mentionInsert(m.id))).toEqual(['@金總經理 ', '@ChatGPT ', '@Claude ', '@Gemini ', '@探吉 ', '@Copilot ', '@DeepSeek ']);
    expect(parseMentions('@金總經理 @ChatGPT 請一起看')).toEqual(['grok', 'chatgpt']);
    expect(parseMentions('@Claude @claude 重複只算一次')).toEqual(['claude']);
    expect(parseMentions('@探吉（Muse AI） 與 @Muse')).toEqual(['muse']);
    expect(parseMentions('請 @DeepSeek 直接回答')).toEqual(['deepseek']);
    expect(parseMentions('@探吉 @Muse @金總經理 @Grok @ChatGPT @Claude @Gemini @Copilot @DeepSeek')).toEqual(['muse', 'grok', 'chatgpt', 'claude', 'gemini', 'copilot', 'deepseek']);
    expect(parseMentions('@copilot 與 @muse')).toEqual(['copilot', 'muse']);
  });

  it('代班前綴只補一次，狀態標籤區分代班與本機監聽', () => {
    expect(withCopilotProxyPrefix('文件重點未知。')).toBe('【ChatGPT 代班】文件重點未知。');
    expect(withCopilotProxyPrefix('【ChatGPT 代班】已經標過')).toBe('【ChatGPT 代班】已經標過');
    expect(aiStatusLabel({ configured: true, mode: 'api', proxiedBy: 'openai' })).toBe('即時（ChatGPT 代班）');
    expect(aiStatusLabel({ configured: true, mode: 'local_daemon' })).toBe('本機即時監聽');
    expect(aiStatusLabel({ configured: false, mode: 'unconfigured' })).toBe('MCP/手動');
    expect(hasUnansweredMention([{ ...message, senderId: 'boss', content: '@探吉 請看' }], 'muse')).toBe(true);
    expect(hasUnansweredMention([
      { ...message, seq: 1, senderId: 'boss', content: '@探吉 請看' },
      { ...message, seq: 2, senderId: 'muse', content: '探吉已讀' },
    ], 'muse')).toBe(false);
  });

  it('信箱或黏在單字後面的 @ 不當成點名；畫面拆得出標籤', () => {
    expect(parseMentions('寄到 owner@example.com')).toEqual([]);
    expect(parseMentions('@DeepSeekExtra')).toEqual([]);
    expect(splitMentionParts('請 @Gemini 研究，並請 @Copilot 整理')).toEqual([
      { type: 'text', value: '請 ' },
      { type: 'mention', value: '@Gemini', memberId: 'gemini' },
      { type: 'text', value: ' 研究，並請 ' },
      { type: 'mention', value: '@Copilot', memberId: 'copilot' },
      { type: 'text', value: ' 整理' },
    ]);
  });
});

describe('migration 0005', () => {
  it('與伺服器自動建表的 DDL 相同，只建立、不刪除，且每張表都有 workspace_id', () => {
    const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
    const statements = [
      ...splitSqlStatements(readFileSync('migrations/0005_meeting_room.sql', 'utf8')),
      ...splitSqlStatements(readFileSync('migrations/0006_meeting_ai_replies.sql', 'utf8')),
    ];
    expect(statements.map(squash)).toEqual(MEETINGS_DDL.map(squash));
    expect(statements.every((s) => /^CREATE (TABLE|INDEX) IF NOT EXISTS/.test(s))).toBe(true);
    expect(statements.filter((s) => s.startsWith('CREATE TABLE')).every((s) => s.includes('workspace_id text NOT NULL'))).toBe(true);
  });
});
