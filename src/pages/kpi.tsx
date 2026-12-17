// V2-M2 KPI 卡與 V2-M3 Pipeline 摘要：資料來自 /api/v2/kpi（唯讀，只有計數）。未知一律顯示「未知」並附原因。
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { DataSourceNote, ErrorState, LoadingState } from '../components/ui';
import { formatKpi, type KpiPayload } from '../kpi/model';

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: KpiPayload };

async function fetchKpi(): Promise<State> {
  try {
    const res = await fetch('/api/v2/kpi', { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: KpiPayload; error?: { message?: string } } | null;
    if (res.ok && body?.ok && body.data) return { status: 'ready', data: body.data };
    return { status: 'error', message: body?.error?.message ?? '伺服器回應錯誤（HTTP ' + res.status + '）' };
  } catch {
    return { status: 'error', message: '無法連線到伺服器。' };
  }
}

const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) + '（台北時間）' : '未知');

export function useKpi() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const reload = useCallback(() => { setState({ status: 'loading' }); void fetchKpi().then(setState); }, []);
  useEffect(() => { let alive = true; void fetchKpi().then((s) => { if (alive) setState(s); }); return () => { alive = false; }; }, []);
  return { state, reload };
}

export function KpiCards({ state, reload, detailed = false }: { state: State; reload: () => void; detailed?: boolean }) {
  if (state.status === 'loading') return <LoadingState label="讀取 KPI…" />;
  if (state.status === 'error') return <ErrorState title="KPI 暫時讀不到（不顯示數字）" message={state.message} onRetry={reload} />;
  const d = state.data;
  return (
    <div data-testid="kpi-cards">
      <div className="kpiGrid">
        {d.kpis.map((k) => (
          <article key={k.key} className={'kpiCard' + (k.value === null ? ' kpiUnknown' : '')} data-testid={'kpi-' + k.key}>
            <span className="kpiLabel">{k.label}</span>
            <strong className="kpiValue">{formatKpi(k)}</strong>
            {k.denominator !== undefined && <span className="kpiRatio">分子 {k.numerator ?? '未知'} ／ 分母 {k.denominator ?? '未知'}</span>}
            {k.reason && <span className="kpiReason">{k.reason}</span>}
            {detailed && <span className="kpiDef">定義：{k.definition}</span>}
          </article>
        ))}
      </div>
      <DataSourceNote source="CRM「銷售追蹤」與潛在客戶試算表（唯讀）" asOf={fmtTime(d.source.fetchedAt)}>
        CRM 最後修改 {fmtTime(d.source.crmUpdatedAt)}；CRM 最近一筆收到日期 {d.latestReceived ?? '未知'}
        <button type="button" className="linkButton" onClick={reload}><RefreshCw size={12} />重新整理</button>
      </DataSourceNote>
    </div>
  );
}

export function PipelineSummary({ state, reload }: { state: State; reload: () => void }) {
  if (state.status === 'loading') return <LoadingState label="讀取 Pipeline…" />;
  if (state.status === 'error') return <ErrorState title="Pipeline 暫時讀不到" message={state.message} onRetry={reload} />;
  const p = state.data.pipeline;
  if (!p) return <ErrorState title="Pipeline 未知" message={state.data.pipelineReason ?? '讀不到 CRM'} onRetry={reload} />;
  return (
    <div data-testid="pipeline-summary">
      <ul className="pipelineList">
        {p.stages.map((s) => (
          <li key={s.crmClass}><span>{s.crmClass}</span><strong>{s.count.toLocaleString('zh-TW')}</strong></li>
        ))}
      </ul>
      <DataSourceNote source="CRM「銷售追蹤」分頁「階段」欄（固定規則分類，唯讀）">共 {p.total.toLocaleString('zh-TW')} 列</DataSourceNote>
    </div>
  );
}
