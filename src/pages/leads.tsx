// 找潛在客戶（唯讀）。資料每次開頁或按「重新整理」都向伺服器重新讀取，不是一次性靜態副本。
// 本頁不寄信、不建立草稿、不寫入 CRM 或任何試算表。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';
import { PageHeader } from '../layout';
import { Card, EmptyState, ErrorState, LoadingState } from '../components/ui';
import { CRM_CLASSES, EMPTY_FILTER, filterLeads, productOptions, type Lead, type LeadFilter, type LeadsPayload } from '../leads/model';

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; data: LeadsPayload }
  | { status: 'error'; message: string; retry: boolean; login?: boolean };

const formatTaipei = (iso: string | null): string => {
  if (!iso) return '待確認';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '待確認';
  return `${new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)}（台北時間）`;
};

async function fetchLeads(): Promise<LoadState> {
  let res: Response;
  try {
    res = await fetch('/api/v2/leads', { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } });
  } catch {
    return { status: 'error', message: '無法連線到伺服器，請確認網路後重試。', retry: true };
  }
  const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: LeadsPayload; error?: { code?: string; message?: string } } | null;
  if (res.ok && body?.ok && body.data) return { status: 'ready', data: body.data };
  // 登入過期：中介層回英文訊息，這裡改成中文並給重新登入的入口。
  if (res.status === 401) return { status: 'error', message: '登入已過期或尚未登入，請重新登入後再查看。', retry: false, login: true };
  // 資料來源未設定：重試也不會好，不顯示「重試」，避免誤以為只是暫時錯誤。
  if (body?.error?.code === 'leads_source_not_configured') return { status: 'error', message: body.error.message ?? '潛在客戶資料來源尚未設定。', retry: false };
  return { status: 'error', message: body?.error?.message ?? `伺服器暫時無法回應（HTTP ${res.status}），請稍後重試。`, retry: true };
}

const PRECHECK_LABEL: Record<Lead['precheck'], string> = { yes: '可進入寄信前檢查', no: '不可', pending: '待確認' };

function LeadCard({ lead }: { lead: Lead }) {
  return (
    <article className="leadCard" data-testid="lead-card">
      <header className="leadCardHead">
        <h3>{lead.name}</h3>
        <div className="leadTags">
          <span className="leadTag">{lead.product}</span>
          <span className={`leadTag precheck-${lead.precheck}`}>{PRECHECK_LABEL[lead.precheck]}</span>
          {lead.timing && <span className="leadTag">時機：{lead.timing}</span>}
        </div>
      </header>
      <dl className="leadFields">
        <dt>公開需求證據</dt><dd>{lead.evidence || '待確認'}</dd>
        <dt>建議方案</dt><dd>{lead.plan || '待確認'}</dd>
        <dt>公開商務 Email</dt><dd>{lead.email ?? '無'}</dd>
        <dt>CRM 比對</dt>
        <dd>
          {lead.crmNote || '待確認'}
          {lead.crmLive && <span className="muted">｜CRM 即時比對：{lead.crmLive.company}（{lead.crmLive.stage}→{lead.crmLive.crmClass}）</span>}
          {lead.inResearchPool && <span className="muted">｜已在開發研究池</span>}
        </dd>
        <dt>寄送狀態</dt><dd>{lead.sendStatus}</dd>
        <dt>寄信前檢查</dt><dd>{lead.precheckNote || PRECHECK_LABEL[lead.precheck]}</dd>
        <dt>來源連結</dt>
        <dd>
          {lead.sourceUrl
            ? <a href={lead.sourceUrl} target="_blank" rel="noopener noreferrer">開啟需求來源<ExternalLink size={13} aria-hidden="true" /></a>
            : '無'}
          {lead.sourceCheck && <span className="muted">｜{lead.sourceCheck}</span>}
        </dd>
      </dl>
    </article>
  );
}

function CrmSummaryCard({ data }: { data: LeadsPayload }) {
  const crm = data.crm;
  if (!crm) return <Card title="CRM 回覆／成交摘要"><p className="muted">CRM 主表未設定或這次讀取失敗，暫不顯示；潛在客戶清單不受影響。</p></Card>;
  return (
    <Card eyebrow="唯讀" title="CRM 回覆／成交摘要" testId="crm-summary">
      <p className="muted small">依「銷售追蹤」的「階段」欄固定規則分類（不用 AI），共 {crm.total} 筆。CRM 更新時間：{formatTaipei(data.source.crmUpdatedAt)}</p>
      <div className="crmCounts">
        {CRM_CLASSES.map((name) => (
          <div className="crmCount" key={name} data-testid={`crm-count-${name}`}>
            <strong>{crm.counts.find((c) => c.crmClass === name)?.count ?? 0}</strong><span>{name}</span>
          </div>
        ))}
      </div>
      {[['成交', crm.won], ['有回覆', crm.replied]].map(([label, items]) => (
        <details key={label as string} className="crmList">
          <summary>{label as string}（{(items as typeof crm.won).length}）</summary>
          <ul>
            {(items as typeof crm.won).map((item, i) => (
              <li key={`${item.company}-${i}`}>{item.company}｜{item.product || '產品待確認'}｜{item.stage}｜最後聯絡 {item.lastContact || '待確認'}</li>
            ))}
          </ul>
        </details>
      ))}
    </Card>
  );
}

export function LeadsPage() {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [filter, setFilter] = useState<LeadFilter>(EMPTY_FILTER);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchLeads().then((next) => { if (!cancelled) setState(next); });
    return () => { cancelled = true; };
  }, [attempt]);

  const reload = useCallback(() => { setState({ status: 'loading' }); setAttempt((n) => n + 1); }, []);
  const leads = useMemo(() => (state.status === 'ready' ? state.data.leads : []), [state]);
  const visible = useMemo(() => filterLeads(leads, filter), [leads, filter]);
  const products = useMemo(() => productOptions(leads), [leads]);
  const set = <K extends keyof LeadFilter>(key: K, value: LeadFilter[K]) => setFilter((f) => ({ ...f, [key]: value }));

  return (
    <main className="v2Page" data-testid="page-leads">
      <PageHeader
        eyebrow="SALES｜唯讀"
        title="找潛在客戶"
        description="每天作業更新潛在客戶清單後，重新整理就會看到新資料。本頁只讀取，不寄信、不建立草稿、不寫入 CRM。"
        actions={<button type="button" className="secondaryButton" onClick={reload} data-testid="leads-refresh"><RefreshCw size={16} />重新整理</button>}
      />
      {state.status === 'loading' && <LoadingState label="讀取潛在客戶…" />}
      {state.status === 'error' && <ErrorState title="無法讀取潛在客戶" message={state.message} onRetry={state.retry ? reload : undefined} />}
      {state.status === 'error' && state.login && <p className="muted small"><a href="/login">前往登入</a></p>}
      {state.status === 'ready' && (
        <>
          <p className="leadsMeta" data-testid="leads-updated">
            <ShieldCheck size={14} aria-hidden="true" />
            <span>資料最後更新：{formatTaipei(state.data.source.leadsUpdatedAt)}｜本次讀取：{formatTaipei(state.data.source.fetchedAt)}｜來源：{state.data.source.kind === 'google-sheets' ? 'Google 試算表（即時讀取）' : '本機快照（測試用）'}</span>
          </p>
          <Card title="搜尋與篩選" testId="leads-filters">
            <div className="leadFilters">
              <label>關鍵字
                <input type="search" value={filter.query} placeholder="單位、需求、方案、Email…" onChange={(e) => set('query', e.target.value)} data-testid="leads-query" />
              </label>
              <label>公開信箱
                <select value={filter.email} onChange={(e) => set('email', e.target.value as LeadFilter['email'])} data-testid="leads-email">
                  <option value="all">全部</option><option value="yes">有公開信箱</option><option value="no">沒有</option>
                </select>
              </label>
              <label>寄信前檢查
                <select value={filter.precheck} onChange={(e) => set('precheck', e.target.value as LeadFilter['precheck'])} data-testid="leads-precheck">
                  <option value="all">全部</option><option value="yes">可進入</option><option value="pending">待確認</option><option value="no">不可</option>
                </select>
              </label>
              <label>產品類別
                <select value={filter.product} onChange={(e) => set('product', e.target.value)} data-testid="leads-product">
                  <option value="all">全部</option>
                  {products.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </label>
              <button type="button" className="secondaryButton" onClick={() => setFilter(EMPTY_FILTER)}>清除條件</button>
            </div>
            <p className="muted small" data-testid="leads-count">顯示 {visible.length}／{leads.length} 家</p>
          </Card>
          {visible.length === 0
            ? <EmptyState title="沒有符合條件的單位">換個關鍵字或清除篩選條件。</EmptyState>
            : <div className="leadList">{visible.map((lead) => <LeadCard key={`${lead.id}-${lead.name}`} lead={lead} />)}</div>}
          <CrmSummaryCard data={state.data} />
        </>
      )}
    </main>
  );
}
