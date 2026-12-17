// 開發信頁兩個按鈕能不能按（純函式，有單元測試）。
// 「一鍵全部寄出」預設不能按：只有名單成功讀到、選了產品、這個產品至少 1 家符合條件、Gmail 已連接、而且目前沒有在處理中，才能按。
// 「放到草稿」：選了產品、至少 1 家符合條件、目前沒有在處理中，才能按。

export interface OutreachButtonState {
  /** 下拉選單選的產品；空字串代表還沒選。 */
  product: string;
  /** /api/v2/leads 成功讀回名單（失敗或還沒讀完都是 false）。 */
  leadsLoaded: boolean;
  /** 這個產品符合條件、可以產生信的家數。 */
  readyCount: number;
  /** /api/v2/outreach/status 回報 Gmail 已連接（讀不到狀態時是 false）。 */
  gmailConnected: boolean;
  /** 有動作正在進行。 */
  busy: boolean;
}

export function canCreateDrafts(s: OutreachButtonState): boolean {
  return Boolean(s.product) && s.leadsLoaded && s.readyCount >= 1 && !s.busy;
}

export function canSendAll(s: OutreachButtonState): boolean {
  return canCreateDrafts(s) && s.gmailConnected;
}
