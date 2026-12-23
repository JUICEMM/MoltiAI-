// V2-M1：AI 成員卡的「本站派工紀錄」型別（前端與伺服器共用）。只含路由、結果與時間，不含任務內容。
import type { AgentId } from '../routes';

export type ActivityAgentId = AgentId;

export interface ActivityEntry {
  at: string;
  route: string;
  /** grok/tasks 的派工目標；其他路由為 null。 */
  target: string | null;
  status: string;
  httpStatus: number | null;
  /** 這筆紀錄對應到哪幾位 AI 成員（依伺服器規則）。 */
  agents: ActivityAgentId[];
}

export interface AgentActivity {
  id: ActivityAgentId;
  /** 這位 AI 在本站有沒有可對應的派工紀錄路由。false 時次數一律為 null（顯示「無紀錄來源」），不顯示 0。 */
  recorded: boolean;
  /** 今天（台北）符合規則的紀錄數；沒有紀錄來源時為 null。 */
  today: number | null;
  /** 最近 7 天符合規則的紀錄數；沒有紀錄來源時為 null。 */
  last7Days: number | null;
  lastAt: string | null;
  lastStatus: string | null;
  rule: string;
}

export interface ActivityPayload {
  readOnly: true;
  asOfDate: string;
  /** 讀取的稽核紀錄筆數上限。 */
  scanLimit: number;
  /** 實際讀到的筆數。等於上限時，較舊的紀錄可能沒算到。 */
  scanned: number;
  agents: AgentActivity[];
  recent: ActivityEntry[];
  /** 本站稽核紀錄涵蓋的範圍說明。 */
  note: string;
}
