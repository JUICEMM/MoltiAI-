// 看板「協調中心主持人」：任何 AI 都能拖進主持人區，也可用下拉選單切換（手機／快速切換）。設定存在 Neon board_settings。
import { useCallback, useEffect, useState, type DragEvent } from 'react';
import { Crown, GripVertical } from 'lucide-react';
import { COORDINATOR_OPTIONS, coordinatorLabel, isCoordinatorId, normalizeAiId, type CoordinatorId } from '../board/tasks';

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; coordinator: CoordinatorId | null; updatedAt: string | null };

async function call(init?: RequestInit): Promise<State> {
  try {
    const res = await fetch('/api/v2/board/coordinator', { credentials: 'same-origin', cache: 'no-store', ...init, headers: { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}) } });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { coordinator: unknown; updatedAt: string | null }; error?: { message?: string } } | null;
    if (res.ok && body?.ok && body.data) return { status: 'ready', coordinator: isCoordinatorId(normalizeAiId(body.data.coordinator)) ? (normalizeAiId(body.data.coordinator) as CoordinatorId) : null, updatedAt: body.data.updatedAt };
    if (res.status === 401) return { status: 'error', message: '登入已失效，請重新登入。' };
    return { status: 'error', message: body?.error?.message ?? '伺服器回應錯誤（HTTP ' + res.status + '）' };
  } catch {
    return { status: 'error', message: '無法連線到伺服器。' };
  }
}

export function useCoordinator() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [saving, setSaving] = useState(false);
  const reload = useCallback(() => { setState({ status: 'loading' }); void call().then(setState); }, []);
  useEffect(() => { let alive = true; void call().then((s) => { if (alive) setState(s); }); return () => { alive = false; }; }, []);
  const choose = useCallback(async (id: CoordinatorId) => {
    setSaving(true);
    const s = await call({ method: 'PUT', body: JSON.stringify({ coordinator: id }) });
    setSaving(false);
    setState(s);
  }, []);
  return { state, saving, reload, choose };
}

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) + '（台北時間）' : '');

export function CoordinatorPanel({ ctl }: { ctl: ReturnType<typeof useCoordinator> }) {
  const { state, saving, reload, choose } = ctl;
  const [over, setOver] = useState(false);
  const current = state.status === 'ready' ? state.coordinator : null;

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const id = normalizeAiId(e.dataTransfer.getData('text/plain'));
    if (isCoordinatorId(id)) void choose(id);
  };

  return (
    <section className="coordinator" id="coordinator" aria-labelledby="coordinator-title" data-testid="coordinator">
      <h2 id="coordinator-title"><Crown size={18} aria-hidden="true" /> 協調中心主持人</h2>
      <p className="muted">把下面任何一個 AI 拖到主持人區，或用下拉選單選；設定會存到公司資料庫，所有裝置看到同一個主持人。</p>
      <div
        className={over ? 'coordinatorDrop over' : 'coordinatorDrop'}
        onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        data-testid="coordinator-drop"
      >
        {state.status === 'loading' && <span className="muted">讀取中…</span>}
        {state.status === 'error' && (
          <span className="dispatchError" role="alert">讀不到主持人設定：{state.message} <button type="button" className="linkButton" onClick={reload}>重試</button></span>
        )}
        {state.status === 'ready' && (
          <span data-testid="coordinator-current">
            目前主持人：<strong>{current ? coordinatorLabel(current) : '尚未指定'}</strong>
            {state.updatedAt && current && <small className="muted"> ｜更新：{fmt(state.updatedAt)}</small>}
          </span>
        )}
        <span className="muted small coordinatorHint">把 AI 拖到這裡</span>
      </div>
      <div className="coordinatorChoices" role="list" aria-label="可選的 AI（可拖曳）">
        {COORDINATOR_OPTIONS.map((c) => (
          <button
            key={c.id}
            type="button"
            role="listitem"
            draggable
            onDragStart={(e) => { e.dataTransfer.setData('text/plain', c.id); e.dataTransfer.effectAllowed = 'move'; }}
            onClick={() => void choose(c.id)}
            disabled={saving}
            className={current === c.id ? 'coordinatorChip active' : 'coordinatorChip'}
            aria-pressed={current === c.id}
            data-testid={'coordinator-choice-' + c.id}
            title="拖到主持人區，或直接點選"
          >
            <GripVertical size={13} aria-hidden="true" />{c.label}
          </button>
        ))}
      </div>
      <label className="coordinatorSelect">
        <span>改由誰主持</span>
        <select
          value={current ?? ''}
          disabled={saving || state.status !== 'ready'}
          onChange={(e) => { if (isCoordinatorId(e.target.value)) void choose(e.target.value); }}
          data-testid="coordinator-select"
        >
          <option value="" disabled>尚未指定</option>
          {COORDINATOR_OPTIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        {saving && <span className="muted small">儲存中…</span>}
      </label>
    </section>
  );
}
