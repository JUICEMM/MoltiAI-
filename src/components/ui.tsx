// Shared V2 UI building blocks (dark theme tokens live in src/theme.css).
import type { ReactNode } from 'react';
import { AlertTriangle, Database, Inbox, Loader2, RefreshCw } from 'lucide-react';

export type Status = 'online' | 'offline' | 'unconnected' | 'error' | 'live';

const STATUS_LABEL: Record<Status, string> = {
  online: 'Online',
  offline: 'Offline',
  unconnected: '未連線',
  error: '錯誤',
  live: 'Live',
};

export function StatusBadge({ status, label }: { status: Status; label?: string }) {
  return <span className={`statusBadge status-${status}`}>{label ?? STATUS_LABEL[status]}</span>;
}

export function Card({ title, eyebrow, actions, children, testId, className }: {
  title?: ReactNode;
  eyebrow?: string;
  actions?: ReactNode;
  children?: ReactNode;
  testId?: string;
  className?: string;
}) {
  return (
    <section className={`card${className ? ` ${className}` : ''}`} data-testid={testId}>
      {(title || eyebrow || actions) && (
        <header className="cardHeader">
          <div>
            {eyebrow && <span className="eyebrow">{eyebrow}</span>}
            {title && <h2>{title}</h2>}
          </div>
          {actions && <div className="cardActions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function EmptyState({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="stateBox stateEmpty" role="status">
      <span className="stateIcon">{icon ?? <Inbox size={22} />}</span>
      <strong>{title}</strong>
      {children && <div className="stateText">{children}</div>}
    </div>
  );
}

export function LoadingState({ label = '載入中…' }: { label?: string }) {
  return (
    <div className="stateBox" role="status" aria-live="polite">
      <span className="stateIcon spin"><Loader2 size={22} /></span>
      <strong>{label}</strong>
    </div>
  );
}

export function ErrorState({ title, message, onRetry }: { title: string; message?: string; onRetry?: () => void }) {
  return (
    <div className="stateBox stateError" role="alert">
      <span className="stateIcon"><AlertTriangle size={22} /></span>
      <strong>{title}</strong>
      {message && <div className="stateText">{message}</div>}
      {onRetry && <button type="button" className="secondaryButton" onClick={onRetry}><RefreshCw size={16} />重試</button>}
    </div>
  );
}

/** Where the numbers or status on a card come from, and when they were last updated. */
export function DataSourceNote({ source, asOf, children }: { source: string; asOf?: string; children?: ReactNode }) {
  return (
    <p className="dataSourceNote">
      <Database size={14} aria-hidden="true" />
      <span>資料來源：{source}{asOf ? `｜更新時間：${asOf}` : ''}{children ? <>｜{children}</> : null}</span>
    </p>
  );
}
