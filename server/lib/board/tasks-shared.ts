// 伺服器端轉出共用規則，並提供派工單編號用的台北日期（YYYYMMDD）。
export { TASK_ID_PATTERN, validateNewTask, validateTaskPatch } from '../../../src/board/tasks';
export type { BoardTask } from '../../../src/board/tasks';
import { taipeiDate } from '../../../src/kpi/model';

export const taipeiTaskDay = (now: Date): string => taipeiDate(now).replace(/-/g, '');
