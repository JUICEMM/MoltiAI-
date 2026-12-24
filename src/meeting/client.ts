// 會議室頁面呼叫 /api/v2/meetings/* 的小工具。失敗時一律回看得懂的原因，不丟例外、不補假資料。
import type { Meeting, MeetingRoomData } from './model';

export type ApiResult<T> = { ok: true; data: T } | { ok: false; message: string };

async function call<T>(path: string, init?: { method: string; body: unknown }): Promise<ApiResult<T>> {
  try {
    const res = await fetch('/api/v2/meetings' + path, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        accept: 'application/json',
        'cache-control': 'no-cache',
        pragma: 'no-cache',
        ...(init ? { 'content-type': 'application/json' } : {}),
      },
      ...(init ? { method: init.method, body: JSON.stringify(init.body) } : {}),
    });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: T; error?: { message?: string } } | null;
    if (res.ok && body?.ok && body.data) return { ok: true, data: body.data };
    if (res.status === 401) return { ok: false, message: '登入已失效，請重新登入。' };
    return { ok: false, message: body?.error?.message ?? '伺服器回應錯誤（HTTP ' + res.status + '）' };
  } catch {
    return { ok: false, message: '無法連線到伺服器。' };
  }
}

const post = <T,>(path: string, body: unknown) => call<T>(path, { method: 'POST', body });

/** 每次重讀都帶時間戳，避免瀏覽器或中間層重用舊的會議列表與發言。 */
export function roomRequestPath(meetingId: string | null, now = Date.now()): string {
  const params = new URLSearchParams();
  if (meetingId) params.set('meeting', meetingId);
  params.set('_ts', String(now));
  return '?' + params.toString();
}

export const fetchRoom = (meetingId: string | null) => call<MeetingRoomData>(roomRequestPath(meetingId));
export const createMeeting = (title: string, topic: string) => post<{ meeting: Meeting }>('', { title, topic });
export const postMessage = (id: string, body: { content: string; needsDecision: boolean; senderId: string }) => post<unknown>('/' + id + '/messages', body);
export const askDeepSeek = (id: string) => post<{ message: unknown; room: MeetingRoomData | null }>('/' + id + '/deepseek', {});
export const markRead = (id: string, seq: number) => post<unknown>('/' + id + '/read', { seq });
export const closeMeeting = (id: string, conclusion: string) => post<unknown>('/' + id + '/close', { conclusion });
export const resolveDecision = (id: string, messageId: string, decisionResolved: boolean) =>
  call<unknown>('/' + id + '/messages/' + messageId, { method: 'PATCH', body: { decisionResolved } });
export const replyToDecision = (id: string, messageId: string, content: string) =>
  post<unknown>('/' + id + '/messages/' + messageId + '/reply', { content });
