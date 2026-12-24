// 會議室 Webhook 簽章：Stripe 風格 HMAC-SHA256。只產生標頭，不記錄密鑰或原文。
import { createHmac } from 'node:crypto';

export const MOLTIAI_SIGNATURE_HEADER = 'X-MoltiAI-Signature';

/** 產生 `t=<unix_seconds>,v1=<hex>`，簽的內容是 `${t}.${rawBody}`。 */
export function signMeetingWebhook(secret: string, rawBody: string, unixSeconds: number): string {
  const t = String(unixSeconds);
  const v1 = createHmac('sha256', secret).update(t + '.' + rawBody).digest('hex');
  return 't=' + t + ',v1=' + v1;
}

export function unixSeconds(now: Date = new Date()): number {
  return Math.floor(now.getTime() / 1000);
}
