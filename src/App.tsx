// V2 entry: auth gate -> URL routes -> app shell. Old view names and ?view= links redirect to new routes.
import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AuthScreen, useAuth } from './auth';
import { AppShell } from './layout';
import { AnalyzeUrl, CreateVideo, type AgentRun } from './legacy/workspace';
import { AgentPage, FilmoraPage, HomePage, KpiPage, NotFoundPage, OrgPage, VidgoPage, WarRoomPage } from './pages/pages';
import { LeadsPage } from './pages/leads';
import { BoardPage } from './pages/board';
import { MeetingPage } from './pages/meeting';
import { navigate, useLocation } from './router';
import { matchRoute, resolveLegacyUrl, type RouteMatch } from './routes';
import { loadAgentRuns, migratePreV2Storage, saveAgentRuns, workspaceSessionFor } from './storage';
import './theme.css';

const TITLES: Record<RouteMatch['name'], string> = {
  home: 'Command Center',
  board: '整合看板',
  meeting: '會議室',
  kpi: 'KPI',
  'war-room': 'Sales War Room',
  leads: '找潛在客戶',
  'video-analysis': 'ANALYZE URL',
  'video-factory': 'SCRIPT / 15S VIDEO',
  filmora: 'Filmora',
  vidgo: 'Vidgo',
  org: 'AI 組織',
  deepseek: 'DeepSeek 工作台',
  agent: 'Agent',
  'not-found': '找不到頁面',
};

function SignedInApp({ email, pathname }: { email: string; pathname: string }) {
  const session = useMemo(() => workspaceSessionFor(email), [email]);
  const [runs, setRuns] = useState<AgentRun[]>(() => {
    migratePreV2Storage();
    return loadAgentRuns(session.workspaceId);
  });
  const [pendingPrompt, setPendingPrompt] = useState('');
  useEffect(() => { saveAgentRuns(session.workspaceId, runs); }, [runs, session.workspaceId]);

  const route = matchRoute(pathname);
  useEffect(() => { document.title = `${TITLES[route.name]}｜MoltiAI`; }, [route.name]);

  let page;
  switch (route.name) {
    case 'home': page = <HomePage />; break;
    case 'board': page = <BoardPage />; break;
    case 'meeting': page = <MeetingPage />; break;
    case 'kpi': page = <KpiPage />; break;
    case 'war-room': page = <WarRoomPage session={session} />; break;
    case 'leads': page = <LeadsPage />; break;
    case 'video-analysis':
      page = <AnalyzeUrl onBack={() => navigate('/')} onGenerate={(prompt) => { setPendingPrompt(prompt); navigate('/video-factory'); }} />;
      break;
    case 'video-factory': page = <CreateVideo key={pendingPrompt} onBack={() => navigate('/')} initialPrompt={pendingPrompt} />; break;
    case 'filmora': page = <FilmoraPage />; break;
    case 'vidgo': page = <VidgoPage />; break;
    case 'org': page = <OrgPage runs={runs} setRuns={setRuns} />; break;
    case 'deepseek': page = <OrgPage runs={runs} setRuns={setRuns} variant="deepseek" />; break;
    case 'agent': page = <AgentPage agentId={route.agentId} />; break;
    default: page = <NotFoundPage />;
  }
  return <AppShell email={email} pathname={pathname}>{page}</AppShell>;
}

function App() {
  const { pathname, search } = useLocation();
  const legacyTarget = resolveLegacyUrl(pathname, search);
  useEffect(() => { if (legacyTarget) navigate(legacyTarget, { replace: true }); }, [legacyTarget]);
  const { state, refresh } = useAuth();

  const effectivePath = legacyTarget ? legacyTarget.split('?')[0] : pathname;
  if (state.status !== 'signed_in') return <AuthScreen state={state} returnTo={legacyTarget ?? `${pathname}${search}`} onRetry={refresh} />;
  return <SignedInApp email={state.email} pathname={effectivePath} />;
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<StrictMode><App /></StrictMode>);
