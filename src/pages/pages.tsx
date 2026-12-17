// V2 pages. Sections whose module is not built yet say so ("建置中") and show no numbers.
import type { Dispatch, SetStateAction } from 'react';
import { ArrowRight, Clapperboard, ExternalLink, FileVideo, Search, Sparkles } from 'lucide-react';
import { AGENTS, agentById, KPI_NAMES } from '../config/agents';
import { PageHeader } from '../layout';
import { SalesOS, type WorkspaceSession } from '../legacy/sales-os';
import { AgentsPage, ManagementPage, type AgentRun } from '../legacy/workspace';
import { Link } from '../router';
import type { AgentId } from '../routes';
import { BuildingState, Card, DataSourceNote, EmptyState, StatusBadge } from '../components/ui';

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
  return (
    <main className="v2Page" data-testid="page-home">
      <PageHeader eyebrow="MOLTIAI AI REVENUE OPERATING SYSTEM" title="Command Center" description="三個 AI Agent 的狀態、營收漏斗與 Pipeline 都會在這裡；尚未完成的區塊標示「建置中」，不顯示任何數字。" />

      <Card eyebrow="V2-M1" title="AI Agents" testId="section-agents">
        <div className="agentPlaceholderGrid">
          {AGENTS.map((agent) => (
            <article className="agentPlaceholder" key={agent.id}>
              <div className="agentPlaceholderTop"><h3>{agent.name}</h3><StatusBadge status="building" /></div>
              <p>{agent.role}</p>
              <p className="muted small">狀態、目前任務、今日經本站派工次數與最後同步時間將於 V2-M1 接上真實來源。</p>
              <div className="buttonRow">
                <Link className="secondaryButton" to={`/agents/${agent.id}`}>Open<ArrowRight size={16} /></Link>
                <ExternalAgentLink url={agent.externalUrl} name={agent.name} />
              </div>
            </article>
          ))}
        </div>
      </Card>

      <Card eyebrow="V2-M2" title="Business KPI" testId="section-kpi" actions={<Link className="secondaryButton" to="/kpi">KPI 頁面<ArrowRight size={16} /></Link>}>
        <BuildingState module="V2-M2">七個 KPI：{KPI_NAMES.map((kpi) => kpi.label).join('、')}。接上資料來源前不顯示任何數字。</BuildingState>
      </Card>

      <Card eyebrow="V2-M3" title="Pipeline 摘要" testId="section-pipeline" actions={<Link className="secondaryButton" to="/war-room">Sales War Room<ArrowRight size={16} /></Link>}>
        <BuildingState module="V2-M3">七階段 Pipeline（Prospect → Qualified → Contacted → Proposal → Negotiation → Won → Lost）將存於資料庫後在此摘要。</BuildingState>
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
  return (
    <main className="v2Page" data-testid="page-kpi">
      <PageHeader eyebrow="V2-M2" title="Business KPI Dashboard" description="七個 KPI 卡將使用同一個元件，顯示真實數值、資料來源與更新時間；接不到資料時顯示「未連線／待接資料」。" />
      <Card>
        <BuildingState module="V2-M2">
          <ul className="plainList">{KPI_NAMES.map((kpi) => <li key={kpi.key}>{kpi.label}</li>)}</ul>
        </BuildingState>
        <DataSourceNote source="Google 試算表「MoltiAI 銷售追蹤主表」（唯讀）、Wix 付款紀錄（唯讀）">尚未連線</DataSourceNote>
      </Card>
    </main>
  );
}

export function WarRoomPage({ session }: { session: WorkspaceSession }) {
  return (
    <div data-testid="page-war-room">
      <div className="v2Notice">
        <DataSourceNote source="這個瀏覽器的本機儲存（localStorage），只在此裝置可見">V2-M3 將改為資料庫並換成七階段看板</DataSourceNote>
      </div>
      <SalesOS session={session} />
    </div>
  );
}

export function FilmoraPage() {
  return (
    <main className="v2Page" data-testid="page-filmora">
      <PageHeader eyebrow="V2-M6" title="Filmora 推薦中心" description="Filmora 與 Filmora TV；適用情境：企業影片、短影音、YouTube、TikTok。" />
      <Card>
        <BuildingState module="V2-M6">功能與價格敘述須與官方頁面一致，附官方網址與擷取日期後才上線；不放未經確認的優惠或規格。</BuildingState>
      </Card>
    </main>
  );
}

export function VidgoPage() {
  return (
    <main className="v2Page" data-testid="page-vidgo">
      <PageHeader eyebrow="V2-M7" title="Vidgo 推薦中心" description="Vidgo AI（vidgo.co）：AI Video、AI Shorts、AI Batch Creation。" />
      <Card>
        <BuildingState module="V2-M7">產品描述待 Michael 確認後才上線，不編造功能或價格。</BuildingState>
      </Card>
    </main>
  );
}

export function AgentPage({ agentId }: { agentId: AgentId }) {
  const agent = agentById(agentId);
  return (
    <main className="v2Page" data-testid={`page-agent-${agent.id}`}>
      <PageHeader eyebrow="V2-M1 · AGENT" title={agent.name} description={agent.role} actions={<ExternalAgentLink url={agent.externalUrl} name={agent.name} />} />
      <Card title="近期任務與回執">
        <BuildingState module="V2-M1">近期任務、回執摘要與狀態將來自本站稽核紀錄與 heartbeat；目前不顯示任何資料。</BuildingState>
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
