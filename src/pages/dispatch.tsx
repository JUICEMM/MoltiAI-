// 整合看板「直接交派工作」：在 /board 建立派工單、依狀態篩選、在看板上改狀態、一鍵複製派工指令。
// 只寫入本站資料庫；不會寄信、不會自動交給 AI。要交給 AI 時，複製派工指令後自行貼上。
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Copy, ExternalLink, Trash2 } from 'lucide-react';
import { AI_CONTACTS } from '../config/ai-contacts';
import { ErrorState, LoadingState } from '../components/ui';
import type { CoordinatorId } from '../board/tasks';
import {
  TASK_ASSIGNEES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  assigneeLabel,
  dispatchBlock,
  priorityLabel,
  statusLabel,
  type BoardTask,
  type TaskAssignee,
  type TaskPriority,
  type TaskStatus,
} from '../board/tasks';

type ListState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; tasks: BoardTask[] };

async function api<T>(url: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...init, headers: { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}) } });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: T; error?: { message?: string } } | null;
    if (res.ok && body?.ok && body.data) return { ok: true, data: body.data };
    if (res.status === 401) return { ok: false, message: '登入已失效，請重新登入。' };
    return { ok: false, message: body?.error?.message ?? '伺服器回應錯誤（HTTP ' + res.status + '）' };
  } catch {
    return { ok: false, message: '無法連線到伺服器。' };
  }
}

const fmt = (iso: string) => new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });

const EMPTY_FORM = { title: '', assignee: 'grok' as TaskAssignee, priority: 'medium' as TaskPriority, dueDate: '', requiresApproval: true, description: '' };

export function DispatchPanel({ coordinator }: { coordinator?: CoordinatorId | null }) {
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | TaskStatus>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<'all' | TaskAssignee>('all');
  const [copied, setCopied] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await api<{ tasks: BoardTask[] }>('/api/v2/board/tasks');
    setList(r.ok ? { status: 'ready', tasks: r.data.tasks } : { status: 'error', message: r.message });
  }, []);
  useEffect(() => { void load(); }, [load]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setNotice(null);
    if (!form.title.trim()) { setFormError('請填寫任務名稱。'); return; }
    setSaving(true);
    const r = await api<{ task: BoardTask }>('/api/v2/board/tasks', {
      method: 'POST',
      body: JSON.stringify({ ...form, dueDate: form.dueDate || null }),
    });
    setSaving(false);
    if (!r.ok) { setFormError(r.message); return; }
    setList((s) => (s.status === 'ready' ? { status: 'ready', tasks: [r.data.task, ...s.tasks] } : { status: 'ready', tasks: [r.data.task] }));
    setForm(EMPTY_FORM);
    setNotice('已建立派工單 ' + r.data.task.id + '（狀態：待處理）。');
  };

  const replace = (task: BoardTask) => setList((s) => (s.status === 'ready' ? { status: 'ready', tasks: s.tasks.map((t) => (t.id === task.id ? task : t)) } : s));

  const changeStatus = async (task: BoardTask, status: TaskStatus) => {
    setNotice(null);
    const r = await api<{ task: BoardTask }>('/api/v2/board/tasks/' + encodeURIComponent(task.id), { method: 'PATCH', body: JSON.stringify({ status }) });
    if (!r.ok) { setNotice('更新失敗：' + r.message); return; }
    replace(r.data.task);
  };

  const remove = async (task: BoardTask) => {
    setNotice(null);
    const r = await api<{ id: string }>('/api/v2/board/tasks/' + encodeURIComponent(task.id), { method: 'DELETE' });
    setConfirmDelete(null);
    if (!r.ok) { setNotice('刪除失敗：' + r.message); return; }
    setList((s) => (s.status === 'ready' ? { status: 'ready', tasks: s.tasks.filter((t) => t.id !== task.id) } : s));
    setNotice('已刪除派工單 ' + task.id + '。');
  };

  const copy = async (task: BoardTask) => {
    try {
      await navigator.clipboard.writeText(dispatchBlock(task, coordinator));
      setCopied(task.id);
    } catch {
      setNotice('無法寫入剪貼簿，請手動複製派工內容。');
    }
  };

  const openAi = async (task: BoardTask) => {
    await copy(task);
    const c = AI_CONTACTS.find((x) => x.id === task.assignee);
    if (!c) return;
    if (c.internal) window.location.assign(c.url);
    else window.open(c.url, '_blank', 'noopener,noreferrer');
  };

  const tasks = list.status === 'ready' ? list.tasks : [];
  // 讀取中或讀取失敗時不知道筆數：顯示「—」，不補 0（規則：未知不填 0）。
  const n = (count: number) => (list.status === 'ready' ? String(count) : '—');
  const visible = tasks.filter((t) => (filter === 'all' || t.status === filter) && (assigneeFilter === 'all' || t.assignee === assigneeFilter));
  const countOf = (s: TaskStatus) => tasks.filter((t) => t.status === s).length;

  return (
    <section className="dispatch" id="dispatch" aria-labelledby="dispatch-title" data-testid="dispatch">
      <h2 id="dispatch-title">直接交派工作</h2>
      <p className="muted">在這裡建立派工單，會存到公司資料庫並顯示在下方。派工不等於執行：勾選「需 Michael 核准」的工作，對外寄信、發布、付款一律等你核准。這裡不會自動寄信或自動交給 AI。</p>

      <form className="dispatchForm" onSubmit={(e) => void submit(e)} data-testid="dispatch-form">
        <label className="dispatchField wide">
          <span>任務名稱（必填）</span>
          <input value={form.title} maxLength={120} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="例如：整理本週可撥打名單" data-testid="dispatch-title-input" required />
        </label>
        <label className="dispatchField">
          <span>指派給</span>
          <select value={form.assignee} onChange={(e) => setForm({ ...form, assignee: e.target.value as TaskAssignee })} data-testid="dispatch-assignee">
            {TASK_ASSIGNEES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </label>
        <label className="dispatchField">
          <span>優先順序</span>
          <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value as TaskPriority })} data-testid="dispatch-priority">
            {TASK_PRIORITIES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label className="dispatchField">
          <span>截止日期（可不填）</span>
          <input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} data-testid="dispatch-due" />
        </label>
        <label className="dispatchCheck">
          <input type="checkbox" checked={form.requiresApproval} onChange={(e) => setForm({ ...form, requiresApproval: e.target.checked })} data-testid="dispatch-approval" />
          <span>需 Michael 核准才可對外執行</span>
        </label>
        <label className="dispatchField wide">
          <span>任務說明／交付物</span>
          <textarea rows={3} maxLength={4000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="要做什麼、交付什麼、驗收標準" data-testid="dispatch-description" />
        </label>
        <div className="dispatchActions wide">
          <button type="submit" className="primaryButton" disabled={saving} data-testid="dispatch-submit">{saving ? '儲存中…' : '建立派工單'}</button>
          {formError && <span className="dispatchError" role="alert">{formError}</span>}
          {notice && <span className="muted" role="status">{notice}</span>}
        </div>
      </form>

      <div className="dispatchFilters" role="group" aria-label="依狀態篩選">
        <button type="button" className={filter === 'all' ? 'chip active' : 'chip'} onClick={() => setFilter('all')} data-testid="filter-all">全部 {n(tasks.length)}</button>
        {TASK_STATUSES.map((s) => (
          <button key={s.id} type="button" className={filter === s.id ? 'chip active' : 'chip'} onClick={() => setFilter(s.id)} data-testid={'filter-' + s.id}>{s.label} {n(countOf(s.id))}</button>
        ))}
        <label className="dispatchAssigneeFilter">
          <span>指派給</span>
          <select value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value as 'all' | TaskAssignee)} data-testid="filter-assignee">
            <option value="all">全部 AI</option>
            {TASK_ASSIGNEES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </label>
      </div>

      {list.status === 'loading' && <LoadingState label="讀取派工單…" />}
      {list.status === 'error' && <ErrorState title="派工單讀不到" message={list.message} onRetry={() => { setList({ status: 'loading' }); void load(); }} />}
      {list.status === 'ready' && visible.length === 0 && <p className="boardEmpty" data-testid="dispatch-empty">{tasks.length === 0 ? '目前還沒有派工單。' : '這個篩選條件下沒有派工單。'}</p>}
      {list.status === 'ready' && visible.length > 0 && (
        <div className="dispatchList" data-testid="dispatch-list">
          {visible.map((t) => (
            <article key={t.id} className={'dispatchCard priority-' + t.priority} data-testid={'dispatch-task-' + t.id}>
              <div className="dispatchCardTop">
                <strong>{t.title}</strong>
                <span className="dispatchId">{t.id}</span>
              </div>
              <dl className="dispatchMeta">
                <div><dt>指派給</dt><dd>{assigneeLabel(t.assignee)}</dd></div>
                <div><dt>優先順序</dt><dd>{priorityLabel(t.priority)}</dd></div>
                <div><dt>截止日期</dt><dd>{t.dueDate ?? '未指定'}</dd></div>
                <div><dt>需核准</dt><dd>{t.requiresApproval ? '是' : '否'}</dd></div>
                <div><dt>建立</dt><dd>{fmt(t.createdAt)}（台北）</dd></div>
              </dl>
              {t.description && <p className="dispatchDesc">{t.description}</p>}
              <div className="dispatchCardActions">
                <label>
                  <span>狀態</span>
                  <select value={t.status} onChange={(e) => void changeStatus(t, e.target.value as TaskStatus)} data-testid={'status-' + t.id} aria-label={t.title + ' 的狀態：' + statusLabel(t.status)}>
                    {TASK_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                  </select>
                </label>
                <button type="button" className="secondaryButton" onClick={() => void copy(t)} data-testid={'copy-' + t.id}><Copy size={14} aria-hidden="true" />{copied === t.id ? '已複製派工指令' : '複製派工指令'}</button>
                <button type="button" className="secondaryButton" onClick={() => void openAi(t)} data-testid={'open-ai-' + t.id}><ExternalLink size={14} aria-hidden="true" />複製並開啟 {assigneeLabel(t.assignee)}</button>
                {confirmDelete === t.id
                  ? (
                    <span className="dispatchConfirm">
                      確定刪除？
                      <button type="button" className="secondaryButton" onClick={() => void remove(t)} data-testid={'delete-confirm-' + t.id}>確定</button>
                      <button type="button" className="secondaryButton" onClick={() => setConfirmDelete(null)}>取消</button>
                    </span>
                  )
                  : <button type="button" className="secondaryButton" onClick={() => setConfirmDelete(t.id)} data-testid={'delete-' + t.id}><Trash2 size={14} aria-hidden="true" />刪除</button>}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
