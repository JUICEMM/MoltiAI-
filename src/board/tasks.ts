// 整合看板「直接交派工作」的共用型別與規則（前端、伺服器、測試共用）。
// 紅線：派工不等於執行；勾選「需 Michael 核准」時，對外寄信／發布／付款一律等 Michael 核准。

export const TASK_ASSIGNEES = [
  { id: 'grok', label: '金總經理 Grok Bot' },
  { id: 'chatgpt', label: 'ChatGPT Plus' },
  { id: 'claude', label: 'Claude Pro／Duet' },
  { id: 'gemini', label: 'Gemini Pro' },
  { id: 'muse', label: '探吉（Muse AI）' },
  { id: 'copilot', label: 'M365 Copilot' },
  { id: 'deepseek', label: 'DeepSeek' },
] as const;
export type TaskAssignee = (typeof TASK_ASSIGNEES)[number]['id'];

/** 協調中心主持人可選的 AI：與派工名單相同（Michael 2026-12-23 確認「Muse = 探吉」，兩者是同一個 AI，只列一筆）。 */
export const COORDINATOR_OPTIONS = TASK_ASSIGNEES;
export type CoordinatorId = TaskAssignee;

/** 舊代號相容：早期主持人選單把「探吉」存成 'tanji'，讀取與寫入時一律視為 'muse'。 */
export const normalizeAiId = (v: unknown): unknown => (v === 'tanji' ? 'muse' : v);
export const isCoordinatorId = (v: unknown): v is CoordinatorId => typeof v === 'string' && COORDINATOR_OPTIONS.some((c) => c.id === v);
export const coordinatorLabel = (id: string | null | undefined) => (id ? COORDINATOR_OPTIONS.find((c) => c.id === normalizeAiId(id))?.label ?? id : '尚未指定');

export const TASK_PRIORITIES = [
  { id: 'high', label: '高' },
  { id: 'medium', label: '中' },
  { id: 'low', label: '低' },
] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number]['id'];

export const TASK_STATUSES = [
  { id: 'todo', label: '待處理' },
  { id: 'doing', label: '進行中' },
  { id: 'review', label: '待你審核' },
  { id: 'done', label: '已完成' },
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number]['id'];

export interface BoardTask {
  id: string;
  title: string;
  assignee: TaskAssignee;
  priority: TaskPriority;
  /** YYYY-MM-DD 或 null。 */
  dueDate: string | null;
  requiresApproval: boolean;
  description: string;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BoardTaskInput {
  title: string;
  assignee: TaskAssignee;
  priority: TaskPriority;
  dueDate: string | null;
  requiresApproval: boolean;
  description: string;
}

export const TASK_ID_PATTERN = /^T-[0-9]{8}-[A-Z0-9]{4}$/;
export const TITLE_MAX = 120;
export const DESCRIPTION_MAX = 4000;

export const assigneeLabel = (id: string) => TASK_ASSIGNEES.find((a) => a.id === normalizeAiId(id))?.label ?? id;
export const priorityLabel = (id: string) => TASK_PRIORITIES.find((a) => a.id === id)?.label ?? id;
export const statusLabel = (id: string) => TASK_STATUSES.find((a) => a.id === id)?.label ?? id;

const isDay = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};

export type Validation<T> = { ok: true; value: T } | { ok: false; message: string };

const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** 驗證建立派工單的輸入。未知欄位一律忽略；不合法就回錯誤，不自行補值（requiresApproval 未給時預設 true）。 */
export function validateNewTask(input: unknown): Validation<BoardTaskInput> {
  const o = record(input);
  if (!o) return { ok: false, message: '請提供派工單內容。' };
  const title = typeof o.title === 'string' ? o.title.trim() : '';
  if (!title) return { ok: false, message: '請填寫任務名稱。' };
  if (title.length > TITLE_MAX) return { ok: false, message: '任務名稱最多 ' + TITLE_MAX + ' 字。' };
  const assignee = normalizeAiId(o.assignee);
  if (typeof assignee !== 'string' || !TASK_ASSIGNEES.some((a) => a.id === assignee)) return { ok: false, message: '請選擇要指派的 AI。' };
  const priority = o.priority === undefined || o.priority === null || o.priority === '' ? 'medium' : o.priority;
  if (typeof priority !== 'string' || !TASK_PRIORITIES.some((p) => p.id === priority)) return { ok: false, message: '優先順序只能是高、中、低。' };
  let dueDate: string | null = null;
  if (o.dueDate !== undefined && o.dueDate !== null && o.dueDate !== '') {
    if (typeof o.dueDate !== 'string' || !isDay(o.dueDate)) return { ok: false, message: '截止日期格式須為 YYYY-MM-DD。' };
    dueDate = o.dueDate;
  }
  const requiresApproval = o.requiresApproval === undefined || o.requiresApproval === null ? true : o.requiresApproval;
  if (typeof requiresApproval !== 'boolean') return { ok: false, message: '「是否需核准」只能是是或否。' };
  const description = typeof o.description === 'string' ? o.description.trim() : o.description === undefined || o.description === null ? '' : null;
  if (description === null) return { ok: false, message: '任務說明格式不正確。' };
  if (description.length > DESCRIPTION_MAX) return { ok: false, message: '任務說明最多 ' + DESCRIPTION_MAX + ' 字。' };
  return { ok: true, value: { title, assignee: assignee as TaskAssignee, priority: priority as TaskPriority, dueDate, requiresApproval, description } };
}

export interface BoardTaskPatch {
  status?: TaskStatus;
  priority?: TaskPriority;
  assignee?: TaskAssignee;
  dueDate?: string | null;
  requiresApproval?: boolean;
}

/** 驗證更新：至少一個可更新欄位，且值必須合法。 */
export function validateTaskPatch(input: unknown): Validation<BoardTaskPatch> {
  const o = record(input);
  if (!o) return { ok: false, message: '請提供要更新的內容。' };
  const patch: BoardTaskPatch = {};
  if (o.status !== undefined) {
    if (typeof o.status !== 'string' || !TASK_STATUSES.some((s) => s.id === o.status)) return { ok: false, message: '狀態只能是待處理、進行中、待你審核、已完成。' };
    patch.status = o.status as TaskStatus;
  }
  if (o.priority !== undefined) {
    if (typeof o.priority !== 'string' || !TASK_PRIORITIES.some((s) => s.id === o.priority)) return { ok: false, message: '優先順序只能是高、中、低。' };
    patch.priority = o.priority as TaskPriority;
  }
  if (o.assignee !== undefined) {
    const assignee = normalizeAiId(o.assignee);
    if (typeof assignee !== 'string' || !TASK_ASSIGNEES.some((s) => s.id === assignee)) return { ok: false, message: '請選擇要指派的 AI。' };
    patch.assignee = assignee as TaskAssignee;
  }
  if (o.dueDate !== undefined) {
    if (o.dueDate === null || o.dueDate === '') patch.dueDate = null;
    else if (typeof o.dueDate === 'string' && isDay(o.dueDate)) patch.dueDate = o.dueDate;
    else return { ok: false, message: '截止日期格式須為 YYYY-MM-DD。' };
  }
  if (o.requiresApproval !== undefined) {
    if (typeof o.requiresApproval !== 'boolean') return { ok: false, message: '「是否需核准」只能是是或否。' };
    patch.requiresApproval = o.requiresApproval;
  }
  if (Object.keys(patch).length === 0) return { ok: false, message: '沒有可更新的欄位。' };
  return { ok: true, value: patch };
}

/** 「複製派工指令」的內容：結構化派工區塊，貼給該 AI 即可。 */
export function dispatchBlock(task: BoardTask, coordinator?: string | null): string {
  return [
    '【MoltiAI 派工】',
    '任務編號：' + task.id,
    ...(coordinator !== undefined ? ['協調中心主持人：' + coordinatorLabel(coordinator)] : []),
    '任務名稱：' + task.title,
    '指派給：' + assigneeLabel(task.assignee),
    '優先順序：' + priorityLabel(task.priority),
    '截止日期：' + (task.dueDate ?? '未指定'),
    '目前狀態：' + statusLabel(task.status),
    '任務說明／交付物：' + (task.description || '（未填）'),
    '需 Michael 核准才可對外執行：' + (task.requiresApproval ? '是' : '否'),
    task.requiresApproval
      ? '提醒：派工不等於執行；對外寄信、發布、付款一律等 Michael 核准。'
      : '提醒：派工不等於執行；即使未勾選核准，對外寄信、發布、付款仍須依公司規則處理。',
  ].join('\n');
}
