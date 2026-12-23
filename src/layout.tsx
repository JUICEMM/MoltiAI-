// App shell: fixed sidebar on desktop, top bar + slide-in menu on phones.
import { useEffect, useState, type ReactNode } from 'react';
import { BarChart3, Clapperboard, FileVideo, LayoutDashboard, LogOut, Menu, Network, Search, Sparkles, SquareKanban, Target, UserSearch, Users, X } from 'lucide-react';
import { signOut } from './auth';
import { Link } from './router';
import { NAV_ITEMS } from './routes';

const NAV_ICONS: Record<string, ReactNode> = {
  '/board': <SquareKanban size={18} />,
  '/meeting': <Users size={18} />,
  '/': <LayoutDashboard size={18} />,
  '/kpi': <BarChart3 size={18} />,
  '/war-room': <Target size={18} />,
  '/leads': <UserSearch size={18} />,
  '/video-analysis': <Search size={18} />,
  '/video-factory': <FileVideo size={18} />,
  '/filmora': <Clapperboard size={18} />,
  '/vidgo': <Sparkles size={18} />,
  '/org': <Network size={18} />,
};

const isActive = (itemPath: string, pathname: string) =>
  itemPath === '/' ? pathname === '/' || pathname.startsWith('/agents/') : pathname === itemPath;

function Brand() {
  return <div className="brand"><div className="brandMark" aria-hidden="true">M</div><div><strong>MoltiAI</strong><span>AI Revenue OS</span></div></div>;
}

export function AppShell({ email, pathname, children }: { email: string; pathname: string; children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const close = () => setMenuOpen(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <div className="appShell">
      <a className="skipLink" href="#main">跳到主要內容</a>
      <header className="mobileBar">
        <Brand />
        <button type="button" className="iconButton" aria-label={menuOpen ? '關閉選單' : '開啟選單'} aria-expanded={menuOpen} aria-controls="app-nav" onClick={() => setMenuOpen((open) => !open)} data-testid="mobile-menu-button">
          {menuOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
      </header>
      {menuOpen && <div className="navBackdrop" onClick={close} aria-hidden="true" />}
      <aside id="app-nav" className={`sidebar${menuOpen ? ' open' : ''}`} aria-label="主選單">
        <Brand />
        <nav>
          {NAV_ITEMS.map((item) => {
            const active = isActive(item.path, pathname);
            return (
              <Link key={item.path} to={item.path} className={active ? 'navLink active' : 'navLink'} aria-current={active ? 'page' : undefined} onClick={close}>
                {NAV_ICONS[item.path]}<span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="sidebarFooter">
          <span className="signedInAs" title={email}>{email}</span>
          <button type="button" className="secondaryButton" onClick={() => void signOut()} data-testid="sign-out"><LogOut size={16} />登出</button>
        </div>
      </aside>
      <div className="mainArea" id="main" tabIndex={-1}>{children}</div>
    </div>
  );
}

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow: string; title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="v2PageHeader">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="cardActions">{actions}</div>}
    </header>
  );
}
