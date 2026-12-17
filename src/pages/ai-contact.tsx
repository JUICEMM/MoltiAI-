// AI 聯絡入口：一排按鈕，輸入要交代的事，按下就複製派工句並開啟該 AI。
import { useState } from 'react';
import { Copy, ExternalLink } from 'lucide-react';
import { AI_CONTACTS, dispatchText, type AiContact } from '../config/ai-contacts';

export function AiContactPanel() {
  const [task, setTask] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const contact = async (c: AiContact) => {
    const text = dispatchText(c, task);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(c.id);
    } catch {
      setCopied(null);
    }
    // 站內頁面（DeepSeek 工作台）留在同一個分頁，沿用看板的登入狀態。
    if (c.internal) window.location.assign(c.url);
    else window.open(c.url, '_blank', 'noopener,noreferrer');
  };
  return (
    <section className="aiContact" id="ai-contact" aria-labelledby="ai-contact-title" data-testid="ai-contact">
      <h2 id="ai-contact-title">聯絡 AI</h2>
      <p className="muted">寫下要交代的事，按 AI 名稱：派工句會先複製，再開啟那個 AI，到對方頁面貼上送出即可（不會自動替你送出）。</p>
      <label className="aiTaskLabel">
        <span>要交代的事（可留空）</span>
        <textarea value={task} onChange={(e) => setTask(e.target.value)} rows={2} placeholder="例如：把 PDFelement 今天的名單補到 10 家" data-testid="ai-task" />
      </label>
      <div className="aiButtons">
        {AI_CONTACTS.map((c) => (
          <button key={c.id} type="button" className="aiButton" onClick={() => void contact(c)} data-testid={'ai-' + c.id}>
            <strong>{c.name}<ExternalLink size={13} aria-hidden="true" /></strong>
            <span>{c.role}</span>
            {copied === c.id && <em><Copy size={12} aria-hidden="true" />已複製派工句</em>}
          </button>
        ))}
      </div>
    </section>
  );
}
