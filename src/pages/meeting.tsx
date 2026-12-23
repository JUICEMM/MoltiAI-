// MCP 會議室（/meeting）：老闆與各 AI 在同一場會議回報進度、提出待拍板事項、關閉時留下結論。
// 只讀寫本站資料庫。「叫 XXX 過來」只準備內容並複製，不會自動喚醒任何 AI。
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Copy, Crown, ExternalLink, RefreshCw } from 'lucide-react';
import { AI_CONTACTS } from '../config/ai-contacts';
import { EmptyState, LoadingState } from '../components/ui';
import { PageHeader } from '../layout';
import { closeMeeting, createMeeting, fetchRoom, markRead, postMessage, resolveDecision, type ApiResult } from '../meeting/client';
import {
  ACTIVE_MINUTES, isRecentlyActive, MCP_MEETING_PATH, MEETING_AI_MEMBERS, MEETING_MEMBERS, MEETING_TEXT_MAX, MEETING_TITLE_MAX, MEETING_TOPIC_MAX,
  memberById, memberName, MESSAGE_PAGE_SIZE, summonNote, summonPrompt, taipeiTime, truncate, unreadLabel,
  type Meeting, type MeetingAiId, type MeetingMember, type MeetingMessage, type MeetingRoomData,
} from '../meeting/model';
import '../meeting/meeting.css';

const REFRESH_MS = 30_000;
/** 超過這個時間沒有操作就停止自動更新，避免頁面開著不用時一直喚醒資料庫。 */
const IDLE_MS = 10 * 60_000;

type Active = NonNullable<MeetingRoomData['active']>;
type Act = (action: Promise<ApiResult<unknown>>, done: string) => Promise<boolean>;

function useMeetingRoom() {
  // null 代表由伺服器挑最近開的進行中會議。ref 讓「先切換再重讀」拿到新的選擇，不會讀回舊的那場。
  const [selected, setSelected] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const [data, setData] = useState<MeetingRoomData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    const result = await fetchRoom(selectedRef.current);
    if (ticket !== latest.current) return; // 較舊的回應不蓋掉較新的畫面
    if (result.ok) { setData(result.data); setError(null); } else setError(result.message);
  }, []);

  useEffect(() => {
    let lastUsed = Date.now();
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    const used = () => { lastUsed = Date.now(); };
    const onVisible = () => { used(); refresh(); };
    const timer = window.setInterval(() => { if (Date.now() - lastUsed < IDLE_MS) refresh(); }, REFRESH_MS);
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
  }, [load, selected]);

  const select = useCallback((id: string) => { selectedRef.current = id; setSelected(id); }, []);
  return { data, error, select, reload: load };
}

function Kpis({ data }: { data: MeetingRoomData | null }) {
  const cards: [label: string, value: string, testId: string, note?: string][] = [
    ['目前議題', data ? data.active?.meeting.title ?? '沒有進行中的會議' : '—', 'kpi-topic'],
    ['待老闆拍板', data ? data.pendingDecisions + ' 件' : '—', 'kpi-decisions', '全部會議合計'],
    ['未完成任務', data && data.openTasks !== null ? data.openTasks + ' 件' : '—', 'kpi-tasks', data && data.openTasks === null ? '派工單讀不到' : '看板派工單'],
    ['成員', MEETING_MEMBERS.length + ' 人', 'kpi-members'],
    ['還沒讀到最新', data ? unreadLabel(data.active) : '—', 'kpi-unread'],
  ];
  return (
    <dl className="meetKpis" data-testid="meeting-kpis">
      {cards.map(([label, value, testId, note]) => (
        <div key={testId} className="meetKpi" data-testid={testId}><dt>{label}</dt><dd>{value}</dd>{note && <small>{note}</small>}</div>
      ))}
    </dl>
  );
}

function MeetingBar({ data, onSelect }: { data: MeetingRoomData; onSelect: (id: string) => void }) {
  const current = data.active?.meeting;
  const others = data.meetings.filter((m) => m.id !== current?.id);
  return (
    <section className="meetBar" aria-label="選擇會議">
      {current && <span className="meetPill" data-testid="active-meeting">{current.title}（{current.messageCount}）{current.status === 'closed' && '｜已關閉'}</span>}
      {others.length > 0 && (
        <details>
          <summary data-testid="other-meetings">其他會議（{others.length} 場，點開看）</summary>
          <ul>
            {others.map((m) => (
              <li key={m.id}>
                <button type="button" className="secondaryButton" onClick={() => onSelect(m.id)}>
                  <span className={m.status === 'open' ? 'meetTag open' : 'meetTag'}>{m.status === 'open' ? '進行中' : '已關閉'}</span>
                  <span>{m.title}（{m.messageCount}）</span>
                  <small>{taipeiTime(m.createdAt)}</small>
                </button>
                {m.conclusion && <p>結論：{truncate(m.conclusion, 120)}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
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
  return (
    <li className="meetSeat" data-testid={'seat-' + member.id}>
      <div className="meetSeatTop">
        <Avatar member={member} on={on} />
        <div>
          <strong>{member.name}</strong>
          <small>{member.role}</small>
        </div>
      </div>
      {data.coordinator.id === member.id && <span className="meetHost"><Crown size={12} aria-hidden="true" />協調中心主持人</span>}
      <small>最近活動：{receipt ? taipeiTime(receipt.lastActiveAt) : '這場還沒有'}</small>
      <small className={receipt?.lastReadSeq ? 'meetRead' : undefined}>{receipt?.lastReadSeq ? '已讀至 #' + receipt.lastReadSeq : '尚未讀這場'}</small>
      {last && <p className="meetBubble">#{last.seq} {truncate(last.content, 48)}</p>}
    </li>
  );
}

function OvalTable({ data, active }: { data: MeetingRoomData; active: Active }) {
  const { meeting } = active;
  const seats = (from: number, to?: number) => MEETING_MEMBERS.slice(from, to).map((m) => <Seat key={m.id} member={m} active={active} data={data} />);
  // 上排 3 位、左右各 1 位、其餘坐下排；名單增減時下排自動換行。
  return (
    <section className="meetRoom" aria-label="會議桌" data-testid="meeting-table">
      <ul className="meetRow">{seats(0, 3)}</ul>
      <div className="meetMiddle">
        <ul className="meetSide">{seats(3, 4)}</ul>
        <div className="meetOval">
          <span className={meeting.status === 'open' ? 'meetTag open' : 'meetTag'}>{meeting.status === 'open' ? '進行中' : '已關閉'}</span>
          <h2>{meeting.title}</h2>
          <p>{meeting.topic || '（沒有填議題）'}</p>
          {meeting.conclusion && <p className="meetConclusion" data-testid="conclusion-banner"><strong>結論</strong>{meeting.conclusion}</p>}
        </div>
        <ul className="meetSide">{seats(4, 5)}</ul>
      </div>
      <ul className="meetRow">{seats(5)}</ul>
      <p className="meetLegend">綠點：{ACTIVE_MINUTES} 分鐘內有發言或標已讀。時間都是台北時間。{!data.coordinator.available && '協調中心主持人設定目前讀不到。'}</p>
    </section>
  );
}

function SummonBar({ data, active }: { data: MeetingRoomData; active: Active }) {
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
    <section className="meetCard" aria-label="叫成員進場">
      <div className="meetSummon">
        {MEETING_AI_MEMBERS.map((m) => (
          <button key={m.id} type="button" className="secondaryButton" aria-pressed={target === m.id} onClick={() => { setTarget(m.id); void copy(m); }} data-testid={'summon-' + m.id}>
            🔔 叫{/^[A-Z]/.test(m.shortName) ? ' ' + m.shortName + ' ' : m.shortName}過來
          </button>
        ))}
      </div>
      {member && target && (
        <div className="meetSummonPanel" data-testid="summon-panel">
          <strong>請 {member.name} 進場</strong>
          <p>{summonNote(target)}</p>
          <p role="status">
            {copied === 'yes' && '進場內容已複製。系統沒有自動喚醒對方，要由你貼給它。'}
            {copied === 'failed' && '瀏覽器不讓網頁複製，請長按下面的內容自行複製。'}
          </p>
          <textarea readOnly rows={8} value={promptFor(member)} aria-label="進場內容" onFocus={(e) => e.currentTarget.select()} />
          <div className="buttonRow">
            <button type="button" className="primary" onClick={() => void copy(member)}><Copy size={14} aria-hidden="true" />再複製一次</button>
            {contact && <a className="secondaryButton" href={contact.url} target={contact.internal ? undefined : '_blank'} rel="noreferrer"><ExternalLink size={14} aria-hidden="true" />開啟 {member.shortName}</a>}
            <button type="button" className="secondaryButton" onClick={() => setTarget(null)}>收起</button>
          </div>
        </div>
      )}
    </section>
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
    <form className="meetForm" onSubmit={(e) => void submit(e)}>
      <input value={conclusion} onChange={(e) => setConclusion(e.target.value)} maxLength={MEETING_TEXT_MAX} placeholder="會議結論（關閉會議必填，會同步進決議框）" aria-label="會議結論" aria-invalid={problem !== ''} data-testid="conclusion-input" />
      <button type="submit" className="secondaryButton" disabled={busy} data-testid="close-meeting">關閉這場會議</button>
      {problem && <p className="dispatchError" role="alert">{problem}</p>}
    </form>
  );
}

function NewMeetingForm({ busy, onCreate }: { busy: boolean; onCreate: (title: string, topic: string) => Promise<boolean> }) {
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await onCreate(title, topic)) { setTitle(''); setTopic(''); }
  };
  return (
    <form className="meetForm three" onSubmit={(e) => void submit(e)}>
      <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={MEETING_TITLE_MAX} placeholder="新會議標題" aria-label="新會議標題" data-testid="new-title" />
      <input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={MEETING_TOPIC_MAX} placeholder="議題（可留空）" aria-label="議題（可留空）" data-testid="new-topic" />
      <button type="submit" className="primary meetBlue" disabled={busy || !title.trim()} data-testid="create-meeting">開新會議</button>
    </form>
  );
}

function DecisionLog({ meetings, onSelect }: { meetings: Meeting[]; onSelect: (id: string) => void }) {
  const closed = meetings.filter((m) => m.status === 'closed').sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''));
  const stillPending = meetings.filter((m) => m.pendingDecisions > 0);
  return (
    <section className="meetCard" aria-labelledby="decision-title" data-testid="decision-log">
      <h2 id="decision-title">決議框</h2>
      {stillPending.length > 0 && (
        <p>還有待拍板：{stillPending.map((m) => <button key={m.id} type="button" className="linkButton" onClick={() => onSelect(m.id)}>{m.title}（{m.pendingDecisions} 件）</button>)}</p>
      )}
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

function Message({ message, busy, act }: { message: MeetingMessage; busy: boolean; act: Act }) {
  const resolved = message.decisionResolved;
  return (
    <li className={message.senderId === 'boss' ? 'meetMsg mine' : 'meetMsg'} data-testid={'message-' + message.seq}>
      <Avatar member={memberById(message.senderId)} />
      <div>
        <p className="meetMsgHead"><span>#{message.seq}</span><strong>{message.senderName}</strong><small>{message.roleLabel}</small><time dateTime={message.createdAt}>{taipeiTime(message.createdAt)}</time></p>
        <p className="meetMsgBody">{message.content}</p>
        {message.needsDecision && (
          <p className="meetDecision">
            <span className={resolved ? 'meetTag open' : 'meetTag wait'}>{resolved ? '已拍板' : '待老闆拍板'}</span>
            <button type="button" className="secondaryButton" disabled={busy} onClick={() => void act(resolveDecision(message.meetingId, message.id, !resolved), resolved ? '已改回待拍板。' : '已拍板。')} data-testid={'resolve-' + message.seq}>
              {resolved ? '改回待拍板' : '拍板'}
            </button>
          </p>
        )}
      </div>
    </li>
  );
}

function Composer({ meeting, busy, act }: { meeting: Meeting; busy: boolean; act: Act }) {
  const [content, setContent] = useState('');
  const [needsDecision, setNeedsDecision] = useState(false);
  const [senderId, setSenderId] = useState('boss');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await act(postMessage(meeting.id, { content, needsDecision, senderId }), '已送出。')) { setContent(''); setNeedsDecision(false); setSenderId('boss'); }
  };
  return (
    <form className="meetComposer" onSubmit={(e) => void submit(e)}>
      <label>
        <span>發言身分</span>
        <select value={senderId} onChange={(e) => setSenderId(e.target.value)} data-testid="sender-select">
          {MEETING_MEMBERS.map((m) => <option key={m.id} value={m.id}>{m.id === 'boss' ? m.name : '代貼 ' + m.name + ' 的回覆'}</option>)}
        </select>
      </label>
      {/* 送出期間鎖住輸入，免得成功後清空時把剛打的字一起清掉。 */}
      <textarea rows={3} readOnly={busy} value={content} onChange={(e) => setContent(e.target.value)} maxLength={MEETING_TEXT_MAX} placeholder="輸入要說的話或回報內容" aria-label="發言內容" data-testid="message-input" />
      <div className="meetComposerRow">
        <label className="meetCheck"><input type="checkbox" checked={needsDecision} onChange={(e) => setNeedsDecision(e.target.checked)} data-testid="needs-decision" />標記為待拍板</label>
        <button type="submit" className="primary meetBlue" disabled={busy || !content.trim()} data-testid="send-message">送出</button>
      </div>
    </form>
  );
}

function Thread({ active, busy, act, reload }: { active: Active; busy: boolean; act: Act; reload: () => Promise<void> }) {
  const { meeting, messages, receipts } = active;
  const end = useRef<HTMLDivElement>(null);
  const bossRead = receipts.find((r) => r.memberId === 'boss')?.lastReadSeq ?? 0;
  const latestSeq = messages.at(-1)?.seq ?? 0;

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
    <section className="meetCard" aria-labelledby="thread-title" data-testid="meeting-thread">
      <h2 id="thread-title">💬 對話</h2>
      {meeting.messageCount > messages.length && <p className="muted">這場發言較多，只顯示最新 {MESSAGE_PAGE_SIZE} 則。</p>}
      {messages.length === 0
        ? <p className="muted">還沒有發言。你可以先說明今天要討論什麼，再叫 AI 過來。</p>
        : <ol className="meetThread">{messages.map((m) => <Message key={m.id} message={m} busy={busy} act={act} />)}</ol>}
      <div ref={end} />
      {meeting.status === 'open' ? <Composer key={meeting.id} meeting={meeting} busy={busy} act={act} /> : <p className="muted">這場會議已經關閉，不能再發言。待拍板的事仍可以拍板。</p>}
    </section>
  );
}

export function MeetingPage() {
  const { data, error, select, reload } = useMeetingRoom();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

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
    if (result.ok) select(result.data.meeting.id);
    return result.ok;
  };
  // 關閉後停在同一場，讓結論留在畫面上。
  const actOnMeeting = (id: string): Act => (action, done) => { select(id); return act(action, done); };

  const active = data?.active ?? null;
  let body: ReactNode;
  if (!data) body = error ? null : <LoadingState label="正在讀取會議室…" />;
  else {
    body = (
      <>
        <MeetingBar data={data} onSelect={select} />
        {active
          ? <><OvalTable data={data} active={active} /><SummonBar key={active.meeting.id} data={data} active={active} /></>
          : <EmptyState title="目前沒有進行中的會議">在下面填標題，就能開新會議。</EmptyState>}
        <section className="meetCard" aria-label="關閉或開新會議">
          {active?.meeting.status === 'open' && <CloseForm key={active.meeting.id} meeting={active.meeting} busy={busy} act={actOnMeeting(active.meeting.id)} />}
          <NewMeetingForm busy={busy} onCreate={create} />
        </section>
        {active && <Thread active={active} busy={busy} act={act} reload={reload} />}
        <DecisionLog meetings={data.meetings} onSelect={select} />
      </>
    );
  }

  return (
    <main className="v2Page meetPage">
      <PageHeader
        eyebrow="MEETING ROOM"
        title="🏛️ MCP 會議室"
        description="老闆拍板・AI 主持・大家一起開會"
        actions={<button type="button" className="secondaryButton" onClick={() => void reload()} data-testid="reload-meeting"><RefreshCw size={16} aria-hidden="true" />重新整理</button>}
      />
      {error && (
        <p className="meetNotice bad" role="alert" data-testid="meeting-error">
          {data ? '更新失敗，下面是 ' + taipeiTime(data.serverTime) + '（台北時間）的資料：' : '讀不到會議室：'}{error}
        </p>
      )}
      <Kpis data={data} />
      {body}
      {notice && <p className={notice.ok ? 'meetNotice toast' : 'meetNotice bad toast'} role={notice.ok ? 'status' : 'alert'} data-testid="meeting-notice">{notice.text}<button type="button" className="linkButton" onClick={() => setNotice(null)}>關閉</button></p>}
    </main>
  );
}
