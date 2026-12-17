// 產品開發信：選產品 → 看這個產品的潛在客戶與聯絡資料 → 「放到草稿」或「一鍵全部寄出」。
// 兩個按鈕各自獨立。「一鍵全部寄出」先向伺服器要確認內容（不建立、不寄），他在確認框按「確定寄出」才寄。
// 客戶資料只從 /api/v2/leads 即時讀取（私人試算表），不寫進程式碼。
import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Mail, Send } from 'lucide-react';
import type { Lead, LeadsPayload } from '../leads/model';
import { canCreateDrafts, canSendAll } from '../outreach/buttons';
import { ambiguousProductLeads, buildEmail, eligibility, leadsForProduct, outreachProducts, PRODUCT_TEMPLATES } from '../outreach/model';

interface Status { gmailConnected: boolean; gmailMode: 'gmail' | 'local-test'; maxBatch: number }
interface DraftResult { product: string; created: { leadId: string; to: string; subject: string; draftId: string }[]; skipped: { leadId: string; reason: string }[]; batchToken: string | null }
interface Preview { product: string; items: { leadId: string; subject: string; alreadyDraft: boolean }[]; skipped: { leadId: string; reason: string }[]; planToken: string | null }
interface SendResult { product: string; requested: number; sent: { leadId: string }[]; failed: { leadId: string; reason: string }[]; skipped: { leadId: string; reason: string }[] }

async function api<T>(path: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; status: number; message: string }> {
  try {
    const res = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init, headers: { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}) } });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: T; error?: { message?: string } } | null;
    if (res.ok && body?.ok && body.data !== undefined) return { ok: true, data: body.data };
    return { ok: false, status: res.status, message: body?.error?.message ?? '伺服器回應錯誤（HTTP ' + res.status + '）' };
  } catch {
    return { ok: false, status: 0, message: '無法連線到伺服器。' };
  }
}

function LeadRow({ lead }: { lead: Lead }) {
  const e = eligibility(lead);
  const mail = e.ok ? buildEmail(lead) : null;
  return (
    <article className={e.ok ? 'outLead ok' : 'outLead held'} data-testid="outreach-lead">
      <header>
        <h4>{lead.name}</h4>
        <span className={e.ok ? 'outTag ok' : 'outTag held'}>{e.ok ? (mail ? '可放進草稿' : '缺需求證據') : '不放：' + e.reason}</span>
      </header>
      <dl>
        <dt>公開商務 Email</dt><dd>{lead.email ?? '無'}</dd>
        <dt>來源</dt><dd>{lead.sourceUrl ? <a href={lead.sourceUrl} target="_blank" rel="noreferrer">{lead.sourceUrl}<ExternalLink size={12} aria-hidden="true" /></a> : '待確認'}{lead.sourceCheck ? '（' + lead.sourceCheck + '）' : ''}</dd>
        <dt>公開需求證據</dt><dd>{lead.evidence || '待確認'}</dd>
        <dt>建議方案</dt><dd>{lead.plan || '待確認'}</dd>
        <dt>時機</dt><dd>{lead.timing || '待確認'}</dd>
        <dt>CRM／寄送</dt><dd>{lead.crmLive ? 'CRM 已有：' + lead.crmLive.stage : lead.crmNote || '待確認'}｜{lead.sendStatus}</dd>
        <dt>電話</dt><dd>待確認（名單沒有電話欄）</dd>
      </dl>
      {mail && (
        <details>
          <summary>預覽這封信</summary>
          <p className="outSubject">主旨：{mail.subject}</p>
          <pre className="outBody">{mail.body}</pre>
        </details>
      )}
    </article>
  );
}

export function OutreachPanel() {
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [leadsError, setLeadsError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [product, setProduct] = useState('');
  const [busy, setBusy] = useState<'drafts' | 'preview' | 'send' | null>(null);
  const [drafts, setDrafts] = useState<DraftResult | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<{ leadId: string; reason: string }[]>([]);
  const [sendResult, setSendResult] = useState<SendResult | null>(null);

  useEffect(() => {
    void api<LeadsPayload>('/api/v2/leads').then((r) => (r.ok ? setLeads(r.data.leads) : setLeadsError(r.message)));
    void api<Status>('/api/v2/outreach/status').then((r) => { if (r.ok) setStatus(r.data); });
  }, []);

  const products = useMemo(() => (leads ? outreachProducts(leads) : PRODUCT_TEMPLATES.map((t) => t.name)), [leads]);
  const list = useMemo(() => (leads && product ? leadsForProduct(leads, product) : []), [leads, product]);
  const ambiguous = useMemo(() => (leads ? ambiguousProductLeads(leads) : []), [leads]);
  const ready = list.filter((l) => eligibility(l).ok && buildEmail(l));
  const buttonState = { product, leadsLoaded: leads !== null && leadsError === null, readyCount: ready.length, gmailConnected: status?.gmailConnected === true, busy: busy !== null };
  const batchForProduct = drafts && drafts.product === product ? drafts : null;

  const createDrafts = async () => {
    setBusy('drafts'); setMessage(null); setSendResult(null); setSkipped([]);
    const r = await api<DraftResult>('/api/v2/outreach/drafts', { method: 'POST', body: JSON.stringify({ product }) });
    setBusy(null);
    if (r.ok) { setDrafts(r.data); setSkipped(r.data.skipped); setMessage('已放進 Gmail 草稿匣 ' + r.data.created.length + ' 封，略過 ' + r.data.skipped.length + ' 家。都還沒寄出。'); }
    else setMessage('沒有建立草稿：' + r.message);
  };

  /** 按「一鍵全部寄出」：只拿確認內容，不建立、不寄。 */
  const openConfirm = async () => {
    setBusy('preview'); setMessage(null); setSendResult(null); setSkipped([]);
    const r = await api<Preview>('/api/v2/outreach/send-preview', { method: 'POST', body: JSON.stringify({ product, batchToken: batchForProduct?.batchToken ?? null }) });
    setBusy(null);
    if (!r.ok) { setMessage('沒有寄出：' + r.message); return; }
    setPreview(r.data);
    if (r.data.items.length === 0) { setSkipped(r.data.skipped); setMessage('這個產品目前沒有可以寄出的信，沒有寄出任何信。'); }
  };

  const send = async () => {
    if (!preview?.planToken) return;
    setBusy('send'); setMessage(null);
    const r = await api<SendResult>('/api/v2/outreach/send', { method: 'POST', body: JSON.stringify({ product: preview.product, planToken: preview.planToken, confirmed: true }) });
    setBusy(null); setPreview(null);
    if (r.ok) {
      setDrafts(null);
      setSkipped(r.data.skipped);
      setSendResult(r.data);
      setMessage('已寄出 ' + r.data.sent.length + ' 封 ' + r.data.product + (r.data.failed.length ? '，' + r.data.failed.length + ' 封沒寄出（見下方）' : '') + '。');
    } else setMessage('沒有寄出：' + r.message);
  };

  const nameOf = (id: string) => leads?.find((l) => l.id === id)?.name ?? id;

  return (
    <section className="outreach" id="outreach" aria-labelledby="outreach-title" data-testid="outreach">
      <h2 id="outreach-title">今天要開發的產品</h2>
      <div className="outControls">
        <label className="outSelect">
          <span>選產品</span>
          <select value={product} onChange={(e) => { setProduct(e.target.value); setMessage(null); setSkipped([]); setPreview(null); }} data-testid="outreach-product">
            <option value="">請選擇產品</option>
            {products.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        {status && !status.gmailConnected && <a className="secondaryButton" href="/api/v2/gmail/connect" data-testid="gmail-connect"><Mail size={16} aria-hidden="true" />連接 Gmail</a>}
        {status?.gmailConnected && <span className="outGmail ok">{status.gmailMode === 'local-test' ? 'Gmail：本機測試假信箱' : 'Gmail 已連接'}</span>}
        <button type="button" className="primary" disabled={!canCreateDrafts(buttonState)} onClick={() => { if (canCreateDrafts(buttonState)) void createDrafts(); }} data-testid="outreach-drafts">
          <Mail size={16} aria-hidden="true" />{busy === 'drafts' ? '建立中…' : '放到草稿'}
        </button>
        <button type="button" className="dangerButton" disabled={!canSendAll(buttonState)} onClick={() => { if (canSendAll(buttonState)) void openConfirm(); }} data-testid="outreach-send">
          <Send size={16} aria-hidden="true" />{busy === 'preview' ? '確認中…' : '一鍵全部寄出'}
        </button>
      </div>
      {leadsError && <p className="outError" data-testid="outreach-error">名單讀不到：{leadsError}</p>}
      {message && <p className="outMessage" role="status" data-testid="outreach-message">{message}</p>}
      {product && leads && (
        <p className="muted" data-testid="outreach-count">{product}：名單 {list.length} 家，符合條件 {ready.length} 家（已聯絡過、RemotePC、沒有公開 Email、檢查未過的不放）。</p>
      )}
      {skipped.length > 0 && (
        <details className="outSkipped"><summary>這批略過 {skipped.length} 家的原因</summary>
          <ul>{skipped.map((s) => <li key={s.leadId + s.reason}>{nameOf(s.leadId)}：{s.reason}</li>)}</ul>
        </details>
      )}
      {sendResult && sendResult.failed.length > 0 && <ul className="outError">{sendResult.failed.map((f) => <li key={f.leadId}>{nameOf(f.leadId)}：{f.reason}</li>)}</ul>}
      <div className="outList">{list.map((lead) => <LeadRow key={lead.id} lead={lead} />)}</div>
      {ambiguous.length > 0 && (
        <details className="outSkipped" data-testid="outreach-ambiguous">
          <summary>產品待確認 {ambiguous.length} 家：產品類別只寫 Edraw，要確認是 EdrawMind 還是 EdrawMax，確認前不放進開發信</summary>
          <ul>{ambiguous.map((l) => <li key={l.id}>{l.name}：{l.product}（待確認）</li>)}</ul>
        </details>
      )}

      {preview && preview.items.length > 0 && (
        <div className="outDialog" role="dialog" aria-modal="true" aria-labelledby="send-title" data-testid="send-dialog">
          <div className="outDialogBox">
            <h3 id="send-title">確認寄出：{preview.product}，共 {preview.items.length} 封</h3>
            <p>按「確定寄出」後，會把這 {preview.items.length} 封 {preview.product} 客製化開發信全部寄出，寄出後無法收回。</p>
            <ul className="outRecipients">{preview.items.map((i) => <li key={i.leadId}>{i.subject}{i.alreadyDraft ? '（已在草稿匣）' : ''}</li>)}</ul>
            {preview.skipped.length > 0 && <p className="muted">另有 {preview.skipped.length} 家不符合條件，不會寄。</p>}
            <div className="outDialogActions">
              <button type="button" className="secondaryButton" onClick={() => setPreview(null)} data-testid="send-cancel">取消</button>
              <button type="button" className="dangerButton" disabled={busy !== null} onClick={() => void send()} data-testid="send-confirm">{busy === 'send' ? '寄出中…' : '確定寄出'}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
