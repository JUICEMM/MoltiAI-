// MCP 會議室（/meeting）：老闆與各 AI 在同一場會議回報進度、提出待拍板事項、關閉時留下結論。
// 版面固定一個畫面高：電腦左邊會議桌、右邊對話；手機用三個分頁。內容多時只在面板內捲動，不拉長頁面。
// 「叫 XXX 過來」只準備內容並複製。老闆 @ 點名已設定的 AI 時，會立刻請該 AI 用自己的金鑰或 Webhook 回覆。
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { ChevronDown, Copy, Crown, ExternalLink, Plus, RefreshCw, X } from 'lucide-react';
import { AI_CONTACTS } from '../config/ai-contacts';
import { EmptyState, LoadingState } from '../components/ui';
import { closeMeeting, createMeeting, fetchRoom, markRead, postMessage, replyToDecision, resolveDecision, respondAi, type ApiResult } from '../meeting/client';
import {
  ACTIVE_MINUTES, aiStatusLabel, emptyAiStatus, isLiveAiStatus, isRecentlyActive, MCP_MEETING_PATH, MEETING_AI_MEMBERS, MEETING_MEMBERS, MEETING_TEXT_MAX, MEETING_TITLE_MAX, MEETING_TOPIC_MAX,
  MENTION_LABEL, mentionInsert, memberById, memberName, MESSAGE_PAGE_SIZE, MUSE_LOCAL_DAEMON_HINT, splitMentionParts, summonNote, summonPrompt, taipeiTime, truncate, unreadLabel,
  type AiStatusMap, type Meeting, type MeetingAiId, type MeetingMember, type MeetingMessage, type MeetingRoomData, type PendingMention,
} from '../meeting/model';
import '../meeting/meeting.css';

const REFRESH_MS = 30_000;
const FAST_REFRESH_MS = 3_000;
const WEBHOOK_WAIT_MS = 60_000;
/** 超過這個時間沒有操作就停止自動更新，避免頁面開著不用時一直喚醒資料庫。 */
const IDLE_MS = 10 * 60_000;

const aiStatusOf = (data: MeetingRoomData | null): AiStatusMap => data?.aiStatus ?? emptyAiStatus();
const replyModeLabel = (status: AiStatusMap, id: MeetingAiId): string => aiStatusLabel(status[id]);
const unconfiguredNotice = (ids: MeetingAiId[]): string =>
  ids.map((id) => (memberById(id)?.shortName ?? id) + ' 尚未設定站內即時回覆，仍可用 MCP 或「叫人過來」。').join('');
const waitsForReply = (mode: PendingMention['mode']): boolean => mode === 'webhook' || mode === 'local_daemon';

type Active = NonNullable<MeetingRoomData['active']>;
type Tab = 'table' | 'thread' | 'decisions';
type Notice = { ok: boolean; text: string };
type Act = (action: Promise<ApiResult<unknown>>, done: string) => Promise<boolean>;

function useMeetingRoom(fastPoll: boolean) {
  // null 代表由伺服器挑最近開的進行中會議。ref 讓「先切換再重讀」拿到新的選擇，不會讀回舊的那場。
  const [selected, setSelected] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const [data, setData] = useState<MeetingRoomData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async (manual = false) => {
    const ticket = ++latest.current;
    const result = await fetchRoom(selectedRef.current);
    if (ticket !== latest.current) return; // 較舊的回應不蓋掉較新的畫面
    if (result.ok) { setData(result.data); setError(null); }
    else setError(manual ? ('重新整理失敗：' + result.message) : result.message);
  }, []);

  const refreshNow = useCallback(async () => {
    setRefreshing(true);
    try { await load(true); } finally { setRefreshing(false); }
  }, [load]);

  useEffect(() => {
    let lastUsed = Date.now();
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    const used = () => { lastUsed = Date.now(); };
    const onVisible = () => { used(); refresh(); };
    const timer = window.setInterval(() => { if (Date.now() - lastUsed < IDLE_MS) refresh(); }, fastPoll ? FAST_REFRESH_MS : REFRESH_MS);
    void load();
    window.addEventListener('pointerdown', used);
    window.addEventListener('keydown', used);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pointerdown', used);
      window.removeEventListener('keydown', used);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load, selected, fastPoll]);

  const select = useCallback((id: string) => { selectedRef.current = id; setSelected(id); }, []);
  return { data, error, refreshing, select, reload: load, refreshNow };
}

const DESKTOP = '(min-width: 1024px)';
function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (onChange) => { const q = window.matchMedia(DESKTOP); q.addEventListener('change', onChange); return () => q.removeEventListener('change', onChange); },
    () => window.matchMedia(DESKTOP).matches,
    () => true,
  );
}

/** 彈出視窗：瀏覽器原生 dialog，Esc 可關閉、焦點會留在視窗內。 */
function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="meetModal" aria-label={title} onClose={onClose}>
      <header><h2>{title}</h2><button type="button" className="iconButton" onClick={onClose} aria-label="關閉視窗"><X size={18} aria-hidden="true" /></button></header>
      {children}
    </dialog>
  );
}

function Kpis({ data }: { data: MeetingRoomData | null }) {
  const unread = data?.active?.unread ?? [];
  const names = data ? unreadLabel(data.active) : '—';
  // 名單可能很長，前面先寫人數；完整名單在滑鼠提示，每個座位也會標示已讀到哪裡。
  const cards: [label: string, value: string, testId: string, note?: string][] = [
    ['目前議題', data ? data.active?.meeting.title ?? '沒有進行中的會議' : '—', 'kpi-topic'],
    ['待老闆拍板', data ? data.pendingDecisions + ' 件' : '—', 'kpi-decisions', '全部會議合計'],
    ['未完成任務', data && data.openTasks !== null ? data.openTasks + ' 件' : '—', 'kpi-tasks', data && data.openTasks === null ? '派工單讀不到' : '看板派工單'],
    ['成員', MEETING_MEMBERS.length + ' 人', 'kpi-members'],
    ['還沒讀到最新', unread.length > 0 ? unread.length + ' 人：' + names : names, 'kpi-unread'],
  ];
  return (
    <dl className="meetKpis" data-testid="meeting-kpis">
      {cards.map(([label, value, testId, note]) => (
        <div key={testId} className="meetKpi" data-testid={testId} title={label + '：' + value + (note ? '（' + note + '）' : '')}><dt>{label}</dt><dd>{value}</dd></div>
      ))}
    </dl>
  );
}

function MeetingBar({ data, onSelect }: { data: MeetingRoomData; onSelect: (id: string) => void }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const current = data.active?.meeting;
  const others = data.meetings.filter((m) => m.id !== current?.id);
  useEffect(() => {
    const onDown = (e: PointerEvent) => { if (menu.current && !menu.current.contains(e.target as Node)) menu.current.open = false; };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, []);
  const choose = (id: string) => { if (menu.current) menu.current.open = false; onSelect(id); };
  return (
    <div className="meetBar">
      {current && <span className="meetPill" title={current.title} data-testid="active-meeting"><span>{current.title}</span>（{current.messageCount}）{current.status === 'closed' && '｜已關閉'}</span>}
      {others.length > 0 && (
        <details ref={menu}>
          <summary data-testid="other-meetings">其他會議（{others.length}）<ChevronDown size={14} aria-hidden="true" /></summary>
          <ul>
            {others.map((m) => (
              <li key={m.id}>
                <button type="button" className="secondaryButton" onClick={() => choose(m.id)}>
                  <span className={m.status === 'open' ? 'meetTag open' : 'meetTag'}>{m.status === 'open' ? '進行中' : '已關閉'}</span>
                  <span>{m.title}（{m.messageCount}）</span>
                  <small>{taipeiTime(m.createdAt)}</small>
                  {m.conclusion && <small>結論：{truncate(m.conclusion, 60)}</small>}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Avatar({ member, on }: { member: MeetingMember | null; on?: boolean }) {
  return (
    <span className={'meetAvatar meet-' + (member?.id ?? 'other')} aria-hidden="true">
      {member?.initial ?? '？'}
      {on !== undefined && <i className={on ? 'on' : ''} />}
    </span>
  );
}

function Seat({ member, active, data }: { member: MeetingMember; active: Active; data: MeetingRoomData }) {
  const receipt = active.receipts.find((r) => r.memberId === member.id);
  const last = active.messages.filter((m) => m.senderId === member.id).at(-1);
  const on = isRecentlyActive(receipt?.lastActiveAt, data.serverTime);
  const activity = '最近活動：' + (receipt ? taipeiTime(receipt.lastActiveAt) + '（台北時間）' : '這場還沒有');
  const live = member.id !== 'boss' ? replyModeLabel(aiStatusOf(data), member.id) : null;
  return (
    <li className="meetSeat" data-testid={'seat-' + member.id} title={member.name + '｜' + member.role + '\n' + activity}>
      <Avatar member={member} on={on} />
      <div>
        <strong>{member.id === 'boss' ? member.name : member.shortName}{live && <span className={'meetLive' + (isLiveAiStatus(aiStatusOf(data)[member.id as MeetingAiId]) ? ' on' : '')} data-testid={'live-' + member.id} title={live}>{live}</span>}</strong>
        {data.coordinator.id === member.id
          ? <span className="meetHost" title="協調中心主持人"><Crown size={11} aria-hidden="true" /><span>主持人</span></span>
          : <small className="meetRole">{member.role}</small>}
        <small className={receipt?.lastReadSeq ? 'meetRead' : undefined}>
          {receipt?.lastReadSeq ? '已讀 #' + receipt.lastReadSeq : '尚未讀'}{receipt && <span className="meetWhen">・{taipeiTime(receipt.lastActiveAt).slice(5)}</span>}
        </small>
      </div>
      <p className={last ? 'meetBubble' : 'meetBubble none'} title={last && truncate(last.content, 300)}>{last ? '#' + last.seq + ' ' + truncate(last.content, 60) : '還沒發言'}</p>
    </li>
  );
}

function OvalTable({ data, active }: { data: MeetingRoomData; active: Active }) {
  const { meeting } = active;
  const seats = (from: number, to?: number) => MEETING_MEMBERS.slice(from, to).map((m) => <Seat key={m.id} member={m} active={active} data={data} />);
  // 上排 3 位、左右各 1 位、其餘坐下排；名單增減時下排自動換行。
  return (
    <div className="meetRoom" role="group" aria-label="會議桌" data-testid="meeting-table" title={'綠點代表 ' + ACTIVE_MINUTES + ' 分鐘內有發言或標已讀'}>
      <ul className="meetRow">{seats(0, 3)}</ul>
      <div className="meetMiddle">
        <ul className="meetSide">{seats(3, 4)}</ul>
        <div className="meetOval">
          <span className={meeting.status === 'open' ? 'meetTag open' : 'meetTag'}>{meeting.status === 'open' ? '進行中' : '已關閉'}</span>
          <h2 title={meeting.title}>{meeting.title}</h2>
          {meeting.conclusion
            ? <p className="meetConclusion" title={meeting.conclusion} data-testid="conclusion-banner"><strong>結論</strong>{meeting.conclusion}</p>
            : <p title={meeting.topic}>{meeting.topic || '（沒有填議題）'}</p>}
        </div>
        <ul className="meetSide">{seats(4, 5)}</ul>
      </div>
      <ul className="meetRow">{seats(5)}</ul>
      {!data.coordinator.available && <p className="meetLegend">協調中心主持人設定目前讀不到。</p>}
    </div>
  );
}

function SummonBar({ data, active, busy, speaking, speakAi, onSpeakAi, onSpeak }: { data: MeetingRoomData; active: Active; busy: boolean; speaking: boolean; speakAi: MeetingAiId; onSpeakAi: (id: MeetingAiId) => void; onSpeak: () => void }) {
  const [target, setTarget] = useState<MeetingAiId | null>(null);
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const promptFor = (member: MeetingMember) => summonPrompt({
    member, meeting: active.meeting, messages: active.messages, endpoint: window.location.origin + MCP_MEETING_PATH, isHost: data.coordinator.id === member.id,
  });
  const copy = async (member: MeetingMember) => {
    try { await navigator.clipboard.writeText(promptFor(member)); setCopied('yes'); } catch { setCopied('failed'); }
  };
  const member = target ? memberById(target) : null;
  const contact = AI_CONTACTS.find((c) => c.id === target);
  return (
    <div className="meetSummon" role="group" aria-label="叫成員進場">
      {MEETING_AI_MEMBERS.map((m) => (
        <button key={m.id} type="button" className="secondaryButton" aria-label={'叫' + m.shortName + '過來'} onClick={() => { setCopied(null); setTarget(m.id); void copy(m); }} data-testid={'summon-' + m.id}>
          🔔叫{m.id === 'muse' ? '探吉' : m.shortName}<span className="meetWide">過來</span>
        </button>
      ))}
      {active.meeting.status === 'open' && (
        <div className="meetSpeakPick">
          <select value={speakAi} onChange={(e) => onSpeakAi(e.target.value as MeetingAiId)} aria-label="選擇要發言的 AI" data-testid="speak-ai-select">
            {MEETING_AI_MEMBERS.map((m) => <option key={m.id} value={m.id}>{m.shortName}</option>)}
          </select>
          <button type="button" className="primary meetDeepseekSpeak" disabled={busy} onClick={onSpeak} data-testid="deepseek-speak-seat" aria-label={'讓 ' + (memberById(speakAi)?.shortName ?? speakAi) + ' 讀這場會議並發言'}>
            {speaking ? (memberById(speakAi)?.shortName ?? speakAi) + ' 思考中…' : '讓 ' + (memberById(speakAi)?.shortName ?? speakAi) + ' 發言'}
          </button>
        </div>
      )}
      {member && target && (
        <Modal title={'請 ' + member.name + ' 過來'} onClose={() => setTarget(null)}>
          <div className="meetSummonPanel" data-testid="summon-panel">
            <p role="status">
              {copied === 'yes' && '進場內容已複製。系統沒有自動喚醒對方，要由你貼給它。'}
              {copied === 'failed' && '瀏覽器不讓網頁複製，請長按下面的內容自行複製。'}
            </p>
            <p className="muted">{summonNote(target)}</p>
            <textarea readOnly rows={8} value={promptFor(member)} aria-label="進場內容" onFocus={(e) => e.currentTarget.select()} />
            <div className="buttonRow">
              <button type="button" className="primary meetBlue" onClick={() => void copy(member)}><Copy size={14} aria-hidden="true" />再複製一次</button>
              {contact && <a className="secondaryButton" href={contact.url} target={contact.internal ? undefined : '_blank'} rel="noreferrer"><ExternalLink size={14} aria-hidden="true" />開啟 {member.shortName}</a>}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function CloseForm({ meeting, busy, act }: { meeting: Meeting; busy: boolean; act: Act }) {
  const [conclusion, setConclusion] = useState('');
  const [problem, setProblem] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!conclusion.trim()) { setProblem('請先填寫會議結論，才能關閉會議。'); return; }
    setProblem('');
    await act(closeMeeting(meeting.id, conclusion), '會議已關閉，結論已放進決議框。');
  };
  return (
    <form className="meetForm" noValidate onSubmit={(e) => void submit(e)}>
      <p className="muted">會議：{meeting.title}</p>
      <textarea rows={4} autoFocus value={conclusion} onChange={(e) => setConclusion(e.target.value)} maxLength={MEETING_TEXT_MAX} placeholder="會議結論（關閉會議必填，會同步進決議框）" aria-label="會議結論" aria-invalid={problem !== ''} data-testid="conclusion-input" />
      {problem && <p className="dispatchError" role="alert">{problem}</p>}
      <button type="submit" className="primary meetBlue" disabled={busy} data-testid="close-meeting">關閉這場會議</button>
    </form>
  );
}

function NewMeetingForm({ busy, onCreate }: { busy: boolean; onCreate: (title: string, topic: string) => Promise<boolean> }) {
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await onCreate(title, topic);
  };
  return (
    <form className="meetForm" onSubmit={(e) => void submit(e)}>
      <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={MEETING_TITLE_MAX} placeholder="新會議標題" aria-label="新會議標題" data-testid="new-title" />
      <input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={MEETING_TOPIC_MAX} placeholder="議題（可留空）" aria-label="議題（可留空）" data-testid="new-topic" />
      <button type="submit" className="primary meetBlue" disabled={busy || !title.trim()} data-testid="create-meeting">開新會議</button>
    </form>
  );
}

function Decisions({ data, busy, act, onSelect, hidden, onReplied }: { data: MeetingRoomData; busy: boolean; act: Act; onSelect: (id: string) => void; hidden: boolean; onReplied: (pending: PendingMention[], triggerMessageId: string, seq: number) => void }) {
  const pending = data.active?.messages.filter((m) => m.needsDecision && !m.decisionResolved) ?? [];
  const elsewhere = data.meetings.filter((m) => m.pendingDecisions > 0 && m.id !== data.active?.meeting.id);
  const closed = data.meetings.filter((m) => m.status === 'closed').sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''));
  return (
    <section className="meetPanel meetScroll" role="tabpanel" aria-label="決議框" hidden={hidden} data-testid="decision-log">
      <h3>待老闆拍板</h3>
      {pending.length > 0 && <ol className="meetThread">{pending.map((m) => <Message key={m.id} message={m} busy={busy} act={act} onReplied={onReplied} />)}</ol>}
      {elsewhere.length > 0 && <p>其他會議還有：{elsewhere.map((m) => <button key={m.id} type="button" className="linkButton" onClick={() => onSelect(m.id)}>{m.title}（{m.pendingDecisions} 件）</button>)}</p>}
      {data.pendingDecisions === 0 && <p className="muted">目前沒有待拍板的事。</p>}
      <h3>會議結論</h3>
      {closed.length === 0
        ? <p className="muted">還沒有決議。關閉會議時填的結論會出現在這裡。</p>
        : (
          <ul className="meetDecisions">
            {closed.map((m) => (
              <li key={m.id}>
                <button type="button" className="linkButton" onClick={() => onSelect(m.id)}>{m.title}</button>
                <small>{m.closedAt && taipeiTime(m.closedAt)}（台北時間）｜{memberName(m.closedBy)}關閉</small>
                <p>{m.conclusion}</p>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}

function DecisionReply({ message, busy, act, onReplied }: { message: MeetingMessage; busy: boolean; act: Act; onReplied: (pending: PendingMention[], triggerMessageId: string, seq: number) => void }) {
  const [reply, setReply] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!reply.trim()) return;
    const result = await replyToDecision(message.meetingId, message.id, reply);
    if (await act(Promise.resolve(result), '已回覆 #' + message.seq + '，並標成已拍板。')) {
      setReply('');
      if (result.ok) onReplied(result.data.pendingMentions ?? [], result.data.message.id, result.data.message.seq);
    }
  };
  return (
    <form className="meetReply" onSubmit={(e) => void submit(e)}>
      <input value={reply} onChange={(e) => setReply(e.target.value)} maxLength={MEETING_TEXT_MAX} placeholder={'回覆 #' + message.seq} aria-label={'回覆第 ' + message.seq + ' 則待拍板'} data-testid={'reply-input-' + message.seq} />
      <button type="submit" className="primary meetBlue" disabled={busy || !reply.trim()} data-testid={'reply-send-' + message.seq}>送出回覆</button>
    </form>
  );
}

function Message({ message, busy, act, onReplied }: { message: MeetingMessage; busy: boolean; act: Act; onReplied: (pending: PendingMention[], triggerMessageId: string, seq: number) => void }) {
  const resolved = message.decisionResolved;
  const pending = message.needsDecision && !resolved;
  return (
    <li className={message.senderId === 'boss' ? 'meetMsg mine' : 'meetMsg'} title={message.roleLabel} data-testid={'message-' + message.seq}>
      <Avatar member={memberById(message.senderId)} />
      <div>
        <p className="meetMsgHead"><span>#{message.seq}</span><strong>{message.senderName}</strong>{message.roleLabel.endsWith('老闆代貼') && <small>老闆代貼</small>}<time dateTime={message.createdAt} title={taipeiTime(message.createdAt) + '（台北時間）'}>{taipeiTime(message.createdAt).slice(5)}</time></p>
        <p className="meetMsgBody"><MessageBody content={message.content} /></p>
        {message.needsDecision && (
          <p className="meetDecision">
            <span className={resolved ? 'meetTag open' : 'meetTag wait'}>{resolved ? '已拍板' : '待老闆拍板'}</span>
            <button type="button" className="secondaryButton" disabled={busy} onClick={() => void act(resolveDecision(message.meetingId, message.id, !resolved), resolved ? '已改回待拍板。' : '已拍板。')} data-testid={'resolve-' + message.seq}>
              {resolved ? '改回待拍板' : '拍板'}
            </button>
          </p>
        )}
        {pending && <DecisionReply message={message} busy={busy} act={act} onReplied={onReplied} />}
      </div>
    </li>
  );
}

function MessageBody({ content }: { content: string }) {
  return (
    <>
      {splitMentionParts(content).map((part, index) => (
        part.type === 'mention'
          ? <span key={index} className="meetMention" data-testid={'mention-' + part.memberId}>@{MENTION_LABEL[part.memberId]}</span>
          : <span key={index}>{part.value}</span>
      ))}
    </>
  );
}

function Composer({ meeting, busy, act, status, onSent }: { meeting: Meeting; busy: boolean; act: Act; status: AiStatusMap; onSent: (posted: { pendingMentions: PendingMention[]; triggerMessageId: string; seq: number; senderId: string }) => void }) {
  const [content, setContent] = useState('');
  const [needsDecision, setNeedsDecision] = useState(false);
  const [senderId, setSenderId] = useState('boss');
  const box = useRef<HTMLTextAreaElement>(null);
  const insertMention = (id: MeetingAiId) => {
    const token = mentionInsert(id);
    const el = box.current;
    const start = el?.selectionStart ?? content.length;
    const end = el?.selectionEnd ?? content.length;
    const next = content.slice(0, start) + token + content.slice(end);
    if (next.length > MEETING_TEXT_MAX) return;
    setContent(next);
    requestAnimationFrame(() => {
      if (!box.current) return;
      const pos = start + token.length;
      box.current.focus();
      box.current.setSelectionRange(pos, pos);
    });
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const result = await postMessage(meeting.id, { content, needsDecision, senderId });
    const pending = result.ok ? result.data.pendingMentions ?? [] : [];
    const asking = pending.some((p) => p.configured);
    if (await act(Promise.resolve(result), asking ? '已送出，正在請被點名的 AI 回覆…' : '已送出。')) {
      setContent(''); setNeedsDecision(false); setSenderId('boss');
      if (result.ok) onSent({ pendingMentions: pending, triggerMessageId: result.data.message.id, seq: result.data.message.seq, senderId });
    }
  };
  return (
    <form className="meetComposer" onSubmit={(e) => void submit(e)}>
      <div className="meetComposerRow">
        <select value={senderId} onChange={(e) => setSenderId(e.target.value)} aria-label="發言身分" data-testid="sender-select">
          {MEETING_MEMBERS.map((m) => <option key={m.id} value={m.id}>{m.id === 'boss' ? m.name : '代貼 ' + m.shortName + ' 的回覆'}</option>)}
        </select>
        <label className="meetCheck"><input type="checkbox" checked={needsDecision} onChange={(e) => setNeedsDecision(e.target.checked)} data-testid="needs-decision" />標記為待拍板</label>
      </div>
      <div className="meetMentions" role="group" aria-label="點名 AI 回覆">
        {MEETING_AI_MEMBERS.map((m) => (
          <button key={m.id} type="button" className="secondaryButton" disabled={busy} onClick={() => insertMention(m.id)} data-testid={'mention-insert-' + m.id} aria-label={'插入 @' + MENTION_LABEL[m.id]}>
            @{MENTION_LABEL[m.id]}<span className={'meetLive' + (isLiveAiStatus(status[m.id]) ? ' on' : '')} title={replyModeLabel(status, m.id)}>{replyModeLabel(status, m.id)}</span>
          </button>
        ))}
      </div>
      <div className="meetComposerRow">
        {/* 送出期間鎖住輸入，免得成功後清空時把剛打的字一起清掉。 */}
        <textarea ref={box} rows={2} readOnly={busy} value={content} onChange={(e) => setContent(e.target.value)} maxLength={MEETING_TEXT_MAX} placeholder="輸入要說的話，或點上面的 @ 請指定 AI 回覆" aria-label="發言內容" data-testid="message-input" />
        <button type="submit" className="primary meetBlue" disabled={busy || !content.trim()} data-testid="send-message">送出</button>
      </div>
    </form>
  );
}

function Thread({ active, busy, act, reload, hidden, status, onPosted, onReplied }: { active: Active; busy: boolean; act: Act; reload: (manual?: boolean) => Promise<void>; hidden: boolean; status: AiStatusMap; onPosted: (posted: { pendingMentions: PendingMention[]; triggerMessageId: string; seq: number; senderId: string }) => void; onReplied: (pending: PendingMention[], triggerMessageId: string, seq: number) => void }) {
  const { meeting, messages, receipts } = active;
  const list = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  /** 使用者往上翻舊訊息時為 true，這時有新發言也不搶捲動位置。 */
  const [away, setAway] = useState(false);
  const bossRead = receipts.find((r) => r.memberId === 'boss')?.lastReadSeq ?? 0;
  const latestSeq = messages.at(-1)?.seq ?? 0;

  useEffect(() => {
    if (!hidden && !away && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [hidden, away, latestSeq]);

  // 最後一則真的捲到畫面上才算老闆已讀。
  useEffect(() => {
    if (!end.current || latestSeq <= bossRead) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      observer.disconnect();
      void markRead(meeting.id, latestSeq).then((r) => { if (r.ok) void reload(); });
    });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [meeting.id, latestSeq, bossRead, reload]);

  return (
    <section className="meetPanel" role="tabpanel" aria-label="對話" hidden={hidden} data-testid="meeting-thread">
      <div className="meetScroll" ref={list} tabIndex={0} aria-label="發言列表" onScroll={(e) => { const el = e.currentTarget; setAway(el.scrollHeight - el.scrollTop - el.clientHeight > 40); }}>
        {meeting.messageCount > messages.length && <p className="muted">這場發言較多，只顯示最新 {MESSAGE_PAGE_SIZE} 則。</p>}
        {messages.length === 0
          ? <p className="muted">還沒有發言。你可以先說明今天要討論什麼，再叫 AI 過來。</p>
          : <ol className="meetThread">{messages.map((m) => <Message key={m.id} message={m} busy={busy} act={act} onReplied={onReplied} />)}</ol>}
        <div ref={end} className="meetEnd" />
      </div>
      {away && <button type="button" className="secondaryButton meetJump" onClick={() => setAway(false)}>看最新發言 ↓</button>}
      {meeting.status === 'open' ? <Composer meeting={meeting} busy={busy} act={act} status={status} onSent={(posted) => { setAway(false); onPosted(posted); }} /> : <p className="muted meetClosed">這場會議已經關閉，不能再發言。待拍板的事仍可以拍板。</p>}
    </section>
  );
}

export function MeetingPage() {
  const [fastPoll, setFastPoll] = useState(false);
  const { data, error, refreshing, select, reload, refreshNow } = useMeetingRoom(fastPoll);
  const desktop = useIsDesktop();
  const [chosenTab, setTab] = useState<Tab>('table');
  const [dialog, setDialog] = useState<'new' | 'close' | null>(null);
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [speakAi, setSpeakAi] = useState<MeetingAiId>('deepseek');
  const [replying, setReplying] = useState<MeetingAiId[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const webhookWait = useRef<{ aiIds: MeetingAiId[]; afterSeq: number; until: number } | null>(null);
  // 電腦版左邊固定是會議桌，右邊只在對話與決議之間切換。
  const tab: Tab = desktop && chosenTab === 'table' ? 'thread' : chosenTab;

  useEffect(() => {
    if (!notice?.ok) return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const act: Act = async (action, done) => {
    setBusy(true);
    setNotice(null);
    const result = await action;
    setNotice(result.ok ? { ok: true, text: done } : { ok: false, text: result.message });
    // 失敗時也重讀一次：會議可能剛被別人關閉。
    await reload();
    setBusy(false);
    return result.ok;
  };
  const create = async (title: string, topic: string) => {
    setBusy(true);
    setNotice(null);
    const result = await createMeeting(title, topic);
    setBusy(false);
    setNotice(result.ok ? { ok: true, text: '新會議已開始。' } : { ok: false, text: result.message });
    if (result.ok) { select(result.data.meeting.id); setDialog(null); }
    return result.ok;
  };
  // 關閉後停在同一場，讓結論留在畫面上。
  const actClose = (id: string): Act => async (action, done) => {
    select(id);
    const ok = await act(action, done);
    if (ok) setDialog(null);
    return ok;
  };
  const openDialog = (which: 'new' | 'close') => { setNotice(null); setDialog(which); };
  const openMeeting = (id: string) => { select(id); setTab('thread'); };
  const speakSelected = async () => {
    const meeting = data?.active?.meeting;
    if (!meeting || meeting.status !== 'open' || speaking || busy) return;
    const name = memberById(speakAi)?.shortName ?? speakAi;
    setSpeaking(true);
    setTab('thread');
    setReplying([speakAi]);
    const afterSeq = meeting.messageCount;
    const result = await respondAi(meeting.id, speakAi);
    await reload();
    if (!result.ok) {
      setNotice({ ok: false, text: result.message });
      setReplying([]);
    } else if (result.data.status === 'dispatched' || result.data.status === 'already_dispatched') {
      const localDaemon = result.data.mode === 'local_daemon' || (aiStatusOf(data).muse?.mode === 'local_daemon' && speakAi === 'muse');
      const hint = typeof result.data.message === 'string' ? result.data.message : (localDaemon ? MUSE_LOCAL_DAEMON_HINT : '已叫醒 ' + name + '，正在等它回覆…');
      setNotice({ ok: true, text: hint });
      webhookWait.current = { aiIds: [speakAi], afterSeq, until: Date.now() + WEBHOOK_WAIT_MS };
      setFastPoll(true);
    } else {
      setNotice({ ok: true, text: name + ' 已讀完這場會議並發言。' });
      setReplying([]);
    }
    setSpeaking(false);
  };
  const followMentions = async (pending: PendingMention[], triggerMessageId: string, seq: number) => {
    const meeting = data?.active?.meeting;
    if (!meeting || pending.length === 0) return;
    const missing = pending.filter((p) => !p.configured).map((p) => p.aiId);
    if (missing.length) setNotice({ ok: false, text: unconfiguredNotice(missing) });
    const api = pending.filter((p) => p.configured && p.mode === 'api');
    const hooks = pending.filter((p) => p.configured && waitsForReply(p.mode));
    const waiting = [...api, ...hooks].map((p) => p.aiId);
    if (waiting.length) {
      setTab('thread');
      setReplying(waiting);
    }
    if (hooks.some((h) => h.mode === 'local_daemon')) setNotice({ ok: true, text: MUSE_LOCAL_DAEMON_HINT });
    await Promise.all(api.map(async (item) => {
      const result = await respondAi(meeting.id, item.aiId, triggerMessageId);
      if (!result.ok) setNotice({ ok: false, text: result.message });
      await reload();
      setReplying((cur) => cur.filter((id) => id !== item.aiId));
    }));
    if (hooks.length) {
      webhookWait.current = { aiIds: hooks.map((h) => h.aiId), afterSeq: seq, until: Date.now() + WEBHOOK_WAIT_MS };
      setFastPoll(true);
    } else if (api.length === 0) {
      setReplying([]);
    }
  };
  const onPosted = (posted: { pendingMentions: PendingMention[]; triggerMessageId: string; seq: number; senderId: string }) => {
    if (posted.senderId === 'boss') void followMentions(posted.pendingMentions, posted.triggerMessageId, posted.seq);
  };

  useEffect(() => {
    const wait = webhookWait.current;
    if (!wait) return;
    const arrived = wait.aiIds.filter((id) => data?.active?.messages.some((m) => m.senderId === id && m.seq > wait.afterSeq));
    if (arrived.length) {
      wait.aiIds = wait.aiIds.filter((id) => !arrived.includes(id));
      setReplying((cur) => cur.filter((id) => !arrived.includes(id)));
    }
    if (wait.aiIds.length === 0 || Date.now() > wait.until) {
      const leftover = wait.aiIds;
      webhookWait.current = null;
      setFastPoll(false);
      setReplying((cur) => cur.filter((id) => !leftover.includes(id)));
    }
  }, [data]);

  const active = data?.active ?? null;
  const canClose = active?.meeting.status === 'open';
  const canSpeak = Boolean(canClose && !busy);
  const status = aiStatusOf(data);
  const replyLabel = replying.map((id) => memberById(id)?.shortName ?? id).join('、');
  const tabs: [id: Tab, label: string, badge?: number][] = [
    ...(desktop ? [] : [['table', '🪑 圓桌與叫人'] as [Tab, string]]),
    ['thread', '💬 對話' + (active ? '（' + active.meeting.messageCount + '）' : '')],
    ['decisions', '📋 決議框' + (data ? '（' + data.meetings.filter((m) => m.status === 'closed').length + '）' : ''), data?.pendingDecisions],
  ];
  const problem = notice && !notice.ok && <p className="dispatchError" role="alert">{notice.text}</p>;

  return (
    <main className="meetPage">
      <header className="meetTop">
        <h1 title="老闆拍板・AI 主持・大家一起開會">🏛️ MCP 會議室</h1>
        {data && <MeetingBar data={data} onSelect={select} />}
        <div className="meetActions">
          <button type="button" className="primary meetBlue" onClick={() => openDialog('new')} data-testid="open-new"><Plus size={16} aria-hidden="true" />開新會議</button>
          <select className="meetSpeakSelect" value={speakAi} onChange={(e) => setSpeakAi(e.target.value as MeetingAiId)} aria-label="選擇要發言的 AI" data-testid="speak-ai-select-top" disabled={!canSpeak}>
            {MEETING_AI_MEMBERS.map((m) => <option key={m.id} value={m.id}>{m.shortName}</option>)}
          </select>
          <button type="button" className="primary meetDeepseekSpeak" disabled={!canSpeak} onClick={() => void speakSelected()} data-testid="deepseek-speak" aria-label={'讓 ' + (memberById(speakAi)?.shortName ?? speakAi) + ' 讀這場會議並發言'}>
            {speaking ? (memberById(speakAi)?.shortName ?? speakAi) + ' 思考中…' : '讓 ' + (memberById(speakAi)?.shortName ?? speakAi) + ' 發言'}
          </button>
          <button type="button" className="secondaryButton" disabled={!canClose} onClick={() => openDialog('close')} data-testid="open-close">關閉會議</button>
          <button type="button" className={'secondaryButton' + (refreshing ? ' spin' : '')} disabled={refreshing} onClick={() => void refreshNow()} aria-label={refreshing ? '重新整理中' : '重新整理'} aria-busy={refreshing} data-testid="reload-meeting"><RefreshCw size={16} aria-hidden="true" /><span>{refreshing ? '重新整理中…' : '重新整理'}</span></button>
        </div>
      </header>
      {replyLabel && <p className="meetNotice meetReplyLive" role="status" data-testid="ai-replying">{replyLabel} 回覆中…</p>}
      {error && (
        <p className="meetNotice bad" role="alert" data-testid="meeting-error">
          {error.startsWith('重新整理失敗')
            ? error.replace(/。$/, '') + (data ? '。下面是 ' + taipeiTime(data.serverTime) + '（台北時間）的資料。' : '')
            : (data ? '更新失敗，下面是 ' + taipeiTime(data.serverTime) + '（台北時間）的資料：' : '讀不到會議室：') + error}
        </p>
      )}
      <Kpis data={data} />
      {!data && !error && <LoadingState label="正在讀取會議室…" />}
      {data && (
        <div className="meetWork">
          <div className="meetTabs" role="tablist" aria-label="會議室分頁">
            {tabs.map(([id, label, badge]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} data-testid={'tab-' + id}>
                {label}{badge ? <b title={badge + ' 件待老闆拍板'}>{badge}<span className="meetSr"> 件待拍板</span></b> : null}
              </button>
            ))}
          </div>
          <section className="meetLeft" aria-label="圓桌與叫人" hidden={!desktop && tab !== 'table'}>
            {active
              ? <><OvalTable data={data} active={active} /><SummonBar key={active.meeting.id} data={data} active={active} busy={busy} speaking={speaking} speakAi={speakAi} onSpeakAi={setSpeakAi} onSpeak={() => void speakSelected()} /></>
              : <EmptyState title="目前沒有進行中的會議">按上面的「開新會議」就能開始。</EmptyState>}
          </section>
          {active
            ? <Thread key={active.meeting.id} active={active} busy={busy} act={act} reload={reload} hidden={tab !== 'thread'} status={status} onPosted={onPosted} onReplied={(pending, triggerMessageId, seq) => void followMentions(pending, triggerMessageId, seq)} />
            : <section className="meetPanel" role="tabpanel" aria-label="對話" hidden={tab !== 'thread'}><p className="muted meetClosed">開會後，對話會出現在這裡。</p></section>}
          <Decisions data={data} busy={busy} act={act} onSelect={openMeeting} hidden={tab !== 'decisions'} onReplied={(pending, triggerMessageId, seq) => void followMentions(pending, triggerMessageId, seq)} />
        </div>
      )}
      {dialog === 'new' && <Modal title="開新會議" onClose={() => setDialog(null)}><NewMeetingForm busy={busy} onCreate={create} />{problem}</Modal>}
      {dialog === 'close' && active && canClose && <Modal title="關閉會議" onClose={() => setDialog(null)}><CloseForm meeting={active.meeting} busy={busy} act={actClose(active.meeting.id)} />{problem}</Modal>}
      {notice && !dialog && <p className={notice.ok ? 'meetNotice toast' : 'meetNotice bad toast'} role={notice.ok ? 'status' : 'alert'} data-testid="meeting-notice">{notice.text}<button type="button" className="linkButton" onClick={() => setNotice(null)}>知道了</button></p>}
    </main>
  );
}
