// 頁面上的 AI 聯絡入口（不是每個 Agent 一塊看板）。
// 這裡只開啟各 AI 自己的網站，並把派工句複製到剪貼簿；不會替你自動送出，也不呼叫付費 API。

export interface AiContact {
  id: string;
  name: string;
  role: string;
  url: string;
  /** 站內頁面（例如 DeepSeek 工作台）：同一個分頁開啟，不另開新分頁。 */
  internal?: boolean;
  /** 複製到剪貼簿的開頭句。 */
  opener: string;
}

export const AI_CONTACTS: readonly AiContact[] = [
  { id: 'grok', name: '金總經理（Grok Bot）', role: '統一派工、收回報、晚報', url: 'https://grok.com', opener: '金總經理，' },
  { id: 'claude', name: 'Claude', role: '寫程式、V2 網站；用量用完時接手', url: 'https://claude.ai/new', opener: '請你接手金總經理的工作。' },
  { id: 'chatgpt', name: 'ChatGPT', role: 'Codex 中控、開發信寄送端', url: 'https://chatgpt.com/', opener: '【MoltiAI 派工】' },
  { id: 'gemini', name: 'Gemini', role: '研究、簡報、知識庫', url: 'https://gemini.google.com/app', opener: '【MoltiAI 派工】' },
  { id: 'copilot', name: 'Copilot', role: '文件與數據報告', url: 'https://copilot.microsoft.com/', opener: '【MoltiAI 派工】' },
  { id: 'deepseek', name: 'DeepSeek', role: '部門 Agent 工作台（站內，由 DeepSeek 執行）', url: '/deepseek', internal: true, opener: '【MoltiAI 派工】' },
  { id: 'muse', name: 'Muse（Meta AI）', role: 'IG、FB、Threads 內容', url: 'https://www.meta.ai/', opener: '【MoltiAI 派工】' },
];

export const dispatchText = (contact: AiContact, task: string): string => {
  const t = task.trim();
  return t ? contact.opener + (contact.opener.endsWith('，') || contact.opener.endsWith('】') ? '' : '\n') + t : contact.opener;
};
