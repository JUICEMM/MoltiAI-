// V2-M1：首頁 AI 成員卡與 /agents/:id 顯示本站派工紀錄（/api/v2/agents/activity，唯讀）。
// 沒有即時狀態來源就明講；讀不到時不顯示數字；沒有紀錄來源的 AI 顯示「無紀錄來源」，不顯示 0。
import { useCallback, useEffect, useState } from 'react';
import { ErrorState, LoadingState } from '../components/ui';
import type { ActivityPayload, ActivityAgentId } from '../agents/activity';

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: ActivityPayload };

export const NO_STATUS_SOURCE = '外部 AI 無即時狀態 API（依站內派工紀錄顯示）';
export const DEEPSEEK_NO_STATUS = '站內 DeepSeek 工作台沒有即時狀態或 heartbeat 來源（依站內執行紀錄顯示）';

export const noStatusText = (id: ActivityAgentId) => (id === 'deepseek' ? DEEPSEEK_NO_STATUS : NO_STATUS_SOURCE);

async function fetchActivity(): Promise<State> {
  try {
    const res = await fetch('/api/v2/agents/activity', { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: ActivityPayload; error?: { message?: string } } | null;
    if (res.ok && body?.ok && body.data) return { status: 'ready', data: body.data };
    return { status: 'error', message: body?.error?.message ?? '伺服器回應錯誤（HTTP ' + res.status + '）' };
  } catch {
    return { status: 'error', message: '無法連線到伺服器。' };
  }
}

export function useAgentActivity() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const reload = useCallback(() => { setState({ status: 'loading' }); void fetchActivity().then(setState); }, []);
  useEffect(() => { let alive = true; void fetchActivity().then((s) => { if (alive) setState(s); }); return () => { alive = false; }; }, []);
  return { state, reload };
}

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) + '（台北時間）' : '紀錄中沒有');
const count = (n: number | null) => (n === null ? '無紀錄來源' : n.toLocaleString('zh-TW') + ' 次');

export function AgentActivitySummary({ state, reload, agentId }: { state: State; reload: () => void; agentId: ActivityAgentId }) {
  if (state.status === 'loading') return <LoadingState label="讀取本站派工紀錄…" />;
  if (state.status === 'error') return <ErrorState title="派工紀錄讀不到（不顯示數字）" message={state.message} onRetry={reload} />;
  const a = state.data.agents.find((x) => x.id === agentId);
  if (!a) return <p className="muted small">沒有這個 AI 成員的紀錄規則。</p>;
  if (!a.recorded) return <p className="muted small" data-testid={'activity-' + agentId}>{a.rule}</p>;
  return (
    <dl className="agentActivity" data-testid={'activity-' + agentId}>
      <div><dt>今天經本站</dt><dd>{count(a.today)}</dd></div>
      <div><dt>最近 7 天</dt><dd>{count(a.last7Days)}</dd></div>
      <div><dt>最後一次</dt><dd>{fmt(a.lastAt)}{a.lastStatus ? '｜結果：' + a.lastStatus : ''}</dd></div>
      <div><dt>計算方式</dt><dd>{a.rule}</dd></div>
    </dl>
  );
}

export function AgentRecentList({ state, agentId }: { state: State; agentId: ActivityAgentId }) {
  if (state.status !== 'ready') return null;
  const a = state.data.agents.find((x) => x.id === agentId);
  if (a && !a.recorded) return <p className="muted small">{state.data.note}</p>;
  const rows = state.data.recent.filter((r) => r.agents.includes(agentId));
  return (
    <div data-testid={'recent-' + agentId}>
      {rows.length === 0
        ? <p className="muted">最近的本站稽核紀錄中，沒有符合這位 AI 成員的派工。</p>
        : (
          <table className="recentTable">
            <thead><tr><th>時間（台北）</th><th>路由</th><th>目標</th><th>結果</th><th>HTTP</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}><td>{fmt(r.at)}</td><td>{r.route}</td><td>{r.target ?? '—'}</td><td>{r.status}</td><td>{r.httpStatus ?? '—'}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      <p className="muted small">{state.data.note}</p>
    </div>
  );
}
