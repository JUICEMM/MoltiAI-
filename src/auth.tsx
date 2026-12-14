// Browser side of Google sign-in. The server decides everything (ID token check, allowlist, signed
// httpOnly session cookie); the browser only asks GET /api/auth/session who is signed in.
import { useCallback, useEffect, useState } from 'react';
import { LogIn, ShieldCheck } from 'lucide-react';
import { ErrorState, LoadingState } from './components/ui';
import { safeReturnTo } from './routes';

export type AuthState =
  | { status: 'loading' }
  | { status: 'signed_in'; email: string; expiresAt?: string }
  | { status: 'signed_out' }
  | { status: 'forbidden'; message: string }
  | { status: 'not_configured'; message: string }
  | { status: 'error'; message: string };

type ApiBody = { ok?: boolean; data?: { kind?: string; email?: string; expiresAt?: string }; error?: { code?: string; message?: string } | string };

const errorText = (body: ApiBody | null, fallback: string) =>
  (typeof body?.error === 'string' ? body.error : body?.error?.message) || fallback;

export async function fetchAuthState(): Promise<AuthState> {
  let response: Response;
  try {
    response = await fetch('/api/auth/session', { credentials: 'same-origin', headers: { accept: 'application/json' }, cache: 'no-store' });
  } catch {
    return { status: 'error', message: '無法連線到伺服器，請確認網路後重試。' };
  }
  const body = (await response.json().catch(() => null)) as ApiBody | null;
  if (response.ok && body?.data?.kind === 'user' && body.data.email) {
    return { status: 'signed_in', email: body.data.email, expiresAt: body.data.expiresAt };
  }
  if (response.status === 401 || (response.ok && body?.data?.kind !== 'user')) return { status: 'signed_out' };
  if (response.status === 403) return { status: 'forbidden', message: errorText(body, '這個帳號沒有權限使用此工作區。') };
  if (response.status === 503) return { status: 'not_configured', message: errorText(body, '伺服器尚未設定登入。') };
  return { status: 'error', message: errorText(body, `HTTP ${response.status}`) };
}

export function useAuth(): { state: AuthState; refresh: () => void } {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetchAuthState().then((next) => { if (!cancelled) setState(next); });
    return () => { cancelled = true; };
  }, [attempt]);
  const refresh = useCallback(() => { setState({ status: 'loading' }); setAttempt((n) => n + 1); }, []);
  return { state, refresh };
}

export async function signOut(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' } });
  } finally {
    window.location.assign('/');
  }
}

export function googleStartUrl(returnTo: string): string {
  return `/api/auth/google/start?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`;
}

/**
 * Checks the start endpoint first so a server without Google sign-in configured shows a readable message
 * instead of a raw JSON page. A normal start (302 to Google) continues as a full-page navigation.
 */
function SignInButton({ returnTo }: { returnTo: string }) {
  const href = googleStartUrl(returnTo);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const start = async (event: React.MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(href, { redirect: 'manual', credentials: 'same-origin', cache: 'no-store' });
      if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
        window.location.assign(href);
        return;
      }
      const body = (await res.json().catch(() => null)) as ApiBody | null;
      setProblem(res.status === 503
        ? 'Google 登入尚未在伺服器完成設定，目前無法登入。請通知管理者。'
        : errorText(body, `無法開始 Google 登入（HTTP ${res.status}）。`));
    } catch {
      window.location.assign(href);
      return;
    }
    setBusy(false);
  };
  return (
    <>
      <a className="primary authButton" href={href} onClick={(event) => void start(event)} aria-busy={busy} data-testid="google-sign-in">
        <LogIn size={18} />{busy ? '前往 Google…' : '使用 Google 登入'}
      </a>
      {problem && <ErrorState title="無法開始 Google 登入" message={problem} />}
    </>
  );
}

/** Shown on every route while signed out, so a deep link returns to the same page after sign-in. */
export function AuthScreen({ state, returnTo, onRetry }: { state: AuthState; returnTo: string; onRetry: () => void }) {
  if (state.status === 'loading') return <main className="authScreen"><LoadingState label="確認登入狀態…" /></main>;
  return (
    <main className="authScreen" data-testid="login-page">
      <section className="authPanel">
        <div className="brand"><div className="brandMark">M</div><div><strong>MoltiAI</strong><span>AI Revenue Operating System</span></div></div>
        <h1>登入 MoltiAI 中控台</h1>
        <p>只有已授權的 Google 帳號可以使用。登入由伺服器驗證 Google 身分，瀏覽器不會保存任何密碼。</p>
        {state.status === 'signed_out' && <SignInButton returnTo={returnTo} />}
        {state.status === 'forbidden' && (
          <ErrorState title="這個帳號沒有使用權限" message={`${state.message} 請改用已授權的帳號登入。`} />
        )}
        {state.status === 'forbidden' && <button type="button" className="secondaryButton" onClick={() => void signOut()}>登出並換帳號</button>}
        {state.status === 'not_configured' && (
          <ErrorState title="登入尚未設定" message={`${state.message} 需要在伺服器設定 Google 登入的環境變數。`} />
        )}
        {state.status === 'error' && <ErrorState title="無法確認登入狀態" message={state.message} onRetry={onRetry} />}
        <p className="authNote"><ShieldCheck size={14} aria-hidden="true" />登入後的工作階段 12 小時有效，可隨時登出。</p>
      </section>
    </main>
  );
}
