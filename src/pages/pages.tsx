// V2 pages. 每個區塊只顯示真實來源的資料；沒有來源時顯示「未知／待確認」並寫原因。
import type { Dispatch, SetStateAction } from 'react';
import { ArrowRight, Clapperboard, ExternalLink, FileVideo, Search, Sparkles } from 'lucide-react';
import { AGENTS, agentById } from '../config/agents';
import { PageHeader } from '../layout';
import { SalesOS, type WorkspaceSession } from '../legacy/sales-os';
import { AgentsPage, ManagementPage, type AgentRun } from '../legacy/workspace';
import { Link } from '../router';
import type { AgentId } from '../routes';
import { Card, DataSourceNote, EmptyState, StatusBadge } from '../components/ui';
import { ProductPage } from './product';
import { FILMORA_PAGE, VIDGO_PAGE } from '../products/copy';
import { KpiCards, PipelineSummary, useKpi } from './kpi';
import { AgentActivitySummary, AgentRecentList, noStatusText, useAgentActivity } from './agent-activity';

function ExternalAgentLink({ url, name }: { url: string; name: string }) {
  return (
    <a className="secondaryButton" href={url} target="_blank" rel="noopener noreferrer" aria-label={`在新分頁開啟 ${name}`}>
      <ExternalLink size={16} />Open in New Tab
    </a>
  );
}

const QUICK_LINKS = [
  { to: '/video-analysis', title: 'ANALYZE URL', text: '影片網址 → Hook／分鏡／CTA／報告', icon: <Search size={20} /> },
  { to: '/video-factory', title: 'SCRIPT / 15S VIDEO', text: '腳本＋3–5 張圖 → 15 秒 MP4', icon: <FileVideo size={20} /> },
  { to: '/filmora', title: 'Filmora', text: 'Filmora／Filmora TV 推薦中心', icon: <Clapperboard size={20} /> },
  { to: '/vidgo', title: 'Vidgo', text: 'Vidgo AI 推薦中心', icon: <Sparkles size={20} /> },
];

export function HomePage() {
  const kpi = useKpi();
  const activity = useAgentActivity();
  return (
    <main className="v2Page" data-testid="page-home">
      <PageHeader eyebrow="MOLTIAI AI REVENUE OPERATING SYSTEM" title="Command Center" description="KPI 與 Pipeline 由 CRM、潛在客戶試算表即時計算（唯讀）；資料不存在時顯示「未知」與原因，不補 0。" />

      <Card eyebrow="V2-M1" title="AI Agents" testId="section-agents">
        <div className="agentPlaceholderGrid">
          {AGENTS.map((agent) => (
            <article className="agentPlaceholder" key={agent.id}>
              <div className="agentPlaceholderTop"><h3>{agent.name}</h3><StatusBadge status="unconnected" label={agent.id === 'deepseek' ? '無即時狀態來源' : '外部 AI 無即時狀態 API'} /></div>
              <p>{agent.role}</p>
              <p className="muted small">{noStatusText(agent.id)}</p>
              <AgentActivitySummary state={activity.state} reload={activity.reload} agentId={agent.id} />
              <div className="buttonRow">
                <Link className="secondaryButton" to={`/agents/${agent.id}`}>Open<ArrowRight size={16} /></Link>
                <ExternalAgentLink url={agent.externalUrl} name={agent.name} />
              </div>
            </article>
          ))}
        </div>
      </Card>

      <Card eyebrow="V2-M2" title="Business KPI" testId="section-kpi" actions={<Link className="secondaryButton" to="/kpi">KPI 頁面<ArrowRight size={16} /></Link>}>
        <KpiCards state={kpi.state} reload={kpi.reload} />
      </Card>

      <Card eyebrow="V2-M3" title="Pipeline 摘要" testId="section-pipeline" actions={<Link className="secondaryButton" to="/war-room">Sales War Room<ArrowRight size={16} /></Link>}>
        <PipelineSummary state={kpi.state} reload={kpi.reload} />
      </Card>

      <Card title="快捷入口" testId="section-shortcuts">
        <div className="quickLinks">
          {QUICK_LINKS.map((item) => (
            <Link key={item.to} className="quickLink" to={item.to}>
              <span className="quickIcon" aria-hidden="true">{item.icon}</span>
              <strong>{item.title}</strong>
              <span>{item.text}</span>
            </Link>
          ))}
        </div>
      </Card>
    </main>
  );
}

export function KpiPage() {
  const kpi = useKpi();
  return (
    <main className="v2Page" data-testid="page-kpi">
      <PageHeader eyebrow="V2-M2" title="Business KPI Dashboard" description="七個 KPI 由 CRM「銷售追蹤」與潛在客戶試算表即時計算（唯讀）；每張卡附定義，資料不存在時顯示「未知」與原因。" />
      <Card title="七個 KPI">
        <KpiCards state={kpi.state} reload={kpi.reload} detailed />
      </Card>
      <Card eyebrow="V2-M3" title="Pipeline 階段分佈">
        <PipelineSummary state={kpi.state} reload={kpi.reload} />
      </Card>
    </main>
  );
}

export function WarRoomPage({ session }: { session: WorkspaceSession }) {
  return (
    <div data-testid="page-war-room">
      <div className="v2Notice">
        <DataSourceNote source="這個瀏覽器的本機儲存（localStorage），只在此裝置可見">這裡的資料只存在這個瀏覽器；全公司共用的 Pipeline 階段分佈請看 KPI 頁（由 CRM 即時計算）</DataSourceNote>
      </div>
      <SalesOS session={session} />
    </div>
  );
}

export function FilmoraPage() {
  return <ProductPage content={FILMORA_PAGE} />;
}

export function VidgoPage() {
  return <ProductPage content={VIDGO_PAGE} />;
}

export function AgentPage({ agentId }: { agentId: AgentId }) {
  const agent = agentById(agentId);
  const activity = useAgentActivity();
  return (
    <main className="v2Page" data-testid={`page-agent-${agent.id}`}>
      <PageHeader eyebrow="V2-M1 · AGENT" title={agent.name} description={agent.role} actions={<ExternalAgentLink url={agent.externalUrl} name={agent.name} />} />
      <Card title="本站派工／執行紀錄">
        <p className="muted small">{noStatusText(agent.id)}</p>
        <AgentActivitySummary state={activity.state} reload={activity.reload} agentId={agent.id} />
        <AgentRecentList state={activity.state} agentId={agent.id} />
      </Card>
    </main>
  );
}

export function OrgPage({ runs, setRuns, variant = 'org' }: { runs: AgentRun[]; setRuns: Dispatch<SetStateAction<AgentRun[]>>; variant?: 'org' | 'deepseek' }) {
  return (
    <main className="v2Page" data-testid={variant === 'deepseek' ? 'page-deepseek' : 'page-org'}>
      {variant === 'deepseek'
        ? <PageHeader eyebrow="DeepSeek" title="DeepSeek 工作台" description="選部門 Agent、輸入任務，按「執行 Agent」交給 DeepSeek 執行；下方是部門 AI 組織圖與自動化藍圖。" />
        : <PageHeader eyebrow="次要頁面" title="AI 組織" description="原本首頁的部門 AI 組織圖與自動化藍圖。" />}
      <div className="engineDisclosure" role="note">
        <strong>實際執行引擎：DeepSeek</strong>
        <span>下列所有部門 Agent 都由 DeepSeek API 執行；名稱只代表工作角色，不代表其他廠商的原生模型服務。DeepSeek 未完成時，結果會標示為未完成，不會當成 AI 成功。</span>
      </div>
      <AgentsPage runs={runs} setRuns={setRuns} />
      <ManagementPage runs={runs} />
    </main>
  );
}

export function NotFoundPage() {
  return (
    <main className="v2Page" data-testid="page-not-found">
      <PageHeader eyebrow="404" title="找不到這個頁面" />
      <Card>
        <EmptyState title="這個網址沒有對應的頁面">
          <p>請確認網址是否正確。</p>
          <Link className="secondaryButton" to="/">回到 Command Center<ArrowRight size={16} /></Link>
        </EmptyState>
      </Card>
    </main>
  );
}
