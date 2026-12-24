// REST 與 MCP 共用的會議室操作：準備資料庫、建立編號、組出頁面資料。
import type { Env } from '../auth/config';
import { COORDINATOR_KEY } from '../board/coordinator-handler';
import { taipeiTaskDay } from '../board/tasks-shared';
import { DEFAULT_WORKSPACE_ID } from '../workspace';
import { getSqlClient, type DbAccess, type SqlClient } from '../../../services/db/client';
import { ensureBoardSettingsTable, getBoardSetting } from '../../../services/db/board-settings';
import { countOpenBoardTasks, ensureBoardTasksTable } from '../../../services/db/board-tasks';
import { countPendingDecisions, ensureMeetingTables, getMeeting, insertMeeting, listMeetings, listMessages, listReceipts } from '../../../services/db/meetings';
import { isCoordinatorId, normalizeAiId } from '../../../src/board/tasks';
import { MESSAGE_PAGE_SIZE, unreadMembers, type Meeting, type MeetingRoomData } from '../../../src/meeting/model';
import { getAiStatus } from './registry';

export interface MeetingDeps { db?: DbAccess; now?: Date; random?: () => string; fetchImpl?: typeof fetch }

export const WORKSPACE = DEFAULT_WORKSPACE_ID;

export type ReadyDb = { ok: true; client: SqlClient } | { ok: false; status: 502 | 503; code: string; message: string };

export function logDbError(error: unknown): void {
  // 只記錯誤類別，不記訊息：訊息可能含連線資訊。
  console.error('[meetings] db error:', error instanceof Error ? error.name : 'unknown');
}

export const DB_ERROR = { ok: false, status: 502, code: 'meetings_db_error', message: '會議室資料庫讀寫失敗，請稍後再試。' } as const;

export async function readyDb(env: Env, deps: MeetingDeps): Promise<ReadyDb> {
  const db = deps.db ?? getSqlClient(env);
  if (!db.ok) return { ok: false, status: 503, code: 'database_not_configured', message: '資料庫未設定（DATABASE_URL），會議室無法讀寫。' };
  try {
    await ensureMeetingTables(db.client);
    return { ok: true, client: db.client };
  } catch (error) {
    logDbError(error);
    return DB_ERROR;
  }
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const randomSuffix = () => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => ALPHABET[b % ALPHABET.length]).join('');

export async function createMeeting(client: SqlClient, input: { title: string; topic: string }, createdBy: string, deps: MeetingDeps): Promise<Meeting> {
  const day = taipeiTaskDay(deps.now ?? new Date());
  for (let attempt = 1; ; attempt++) {
    try {
      return await insertMeeting(client, WORKSPACE, 'M-' + day + '-' + (deps.random ?? randomSuffix)(), input, createdBy);
    } catch (error) {
      const duplicate = error instanceof Error && /duplicate key|unique/i.test(error.message);
      if (!duplicate || attempt === 3) throw error;
    }
  }
}

/** 派工單讀不到時回 null（畫面顯示「—」），不讓整個會議室壞掉，也不補 0。 */
async function openTaskCount(client: SqlClient): Promise<number | null> {
  try {
    await ensureBoardTasksTable(client);
    return await countOpenBoardTasks(client, WORKSPACE);
  } catch (error) {
    logDbError(error);
    return null;
  }
}

async function readCoordinator(client: SqlClient): Promise<MeetingRoomData['coordinator']> {
  try {
    await ensureBoardSettingsTable(client);
    const stored = normalizeAiId((await getBoardSetting(client, WORKSPACE, COORDINATOR_KEY))?.value);
    return { available: true, id: isCoordinatorId(stored) ? stored : null };
  } catch (error) {
    logDbError(error);
    return { available: false, id: null };
  }
}

/** 指定會議時回那一場；沒有指定時回最近開的進行中會議。指定的會議不存在時回 null。 */
export async function loadRoom(client: SqlClient, meetingId: string | null, deps: MeetingDeps, env: Env = {}): Promise<MeetingRoomData | null> {
  const [meetings, pendingDecisions, openTasks, coordinator] = await Promise.all([
    listMeetings(client, WORKSPACE),
    countPendingDecisions(client, WORKSPACE),
    openTaskCount(client),
    readCoordinator(client),
  ]);
  const listed = meetings.find((m) => (meetingId ? m.id === meetingId : m.status === 'open')) ?? null;
  const meeting = listed ?? (meetingId ? await getMeeting(client, WORKSPACE, meetingId) : null);
  if (meetingId && !meeting) return null;
  const base = { meetings, pendingDecisions, openTasks, coordinator, aiStatus: getAiStatus(env), serverTime: (deps.now ?? new Date()).toISOString() };
  if (!meeting) return { ...base, active: null };
  const [messages, receipts] = await Promise.all([
    listMessages(client, WORKSPACE, meeting.id, MESSAGE_PAGE_SIZE),
    listReceipts(client, WORKSPACE, meeting.id),
  ]);
  return { ...base, active: { meeting, messages, receipts, unread: unreadMembers(receipts, meeting.messageCount) } };
}
