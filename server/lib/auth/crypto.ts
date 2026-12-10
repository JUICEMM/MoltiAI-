import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Constant-time string comparison (hashes first so lengths never leak through early exit). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}

export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

export const sha256Base64Url = (value: string): string => createHash('sha256').update(value, 'ascii').digest('base64url');

const hmac = (secret: string, purpose: string, data: string): Buffer =>
  createHmac('sha256', secret).update(`${purpose}\n${data}`, 'utf8').digest();

/** Signs a JSON payload as `base64url(json).base64url(hmac)`. `purpose` gives domain separation. */
export function signPayload(payload: Record<string, unknown>, secret: string, purpose: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${encoded}.${hmac(secret, purpose, encoded).toString('base64url')}`;
}

export function verifyPayload(token: string, secret: string, purpose: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [encoded, signature] = parts as [string, string];
  const expected = hmac(secret, purpose, encoded);
  const actual = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
