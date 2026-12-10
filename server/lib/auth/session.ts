import { normalizeEmail, SESSION_TTL_SECONDS } from './config';
import { signPayload, verifyPayload } from './crypto';

const PURPOSE = 'molti.session.v1';

export interface Session {
  email: string;
  issuedAt: number;
  expiresAt: number;
}

const nowSeconds = (now: Date) => Math.floor(now.getTime() / 1000);

export function createSessionToken(email: string, secret: string, now = new Date(), ttlSeconds = SESSION_TTL_SECONDS): string {
  const iat = nowSeconds(now);
  return signPayload({ v: 1, email: normalizeEmail(email), iat, exp: iat + ttlSeconds }, secret, PURPOSE);
}

/** Returns the session only if the signature is valid and it has not expired. */
export function readSessionToken(token: string, secret: string, now = new Date()): Session | null {
  const payload = verifyPayload(token, secret, PURPOSE);
  if (!payload || payload.v !== 1) return null;
  const { email, iat, exp } = payload;
  if (typeof email !== 'string' || typeof iat !== 'number' || typeof exp !== 'number') return null;
  const t = nowSeconds(now);
  if (exp <= t || iat > t + 60 || exp - iat > SESSION_TTL_SECONDS) return null;
  return { email, issuedAt: iat, expiresAt: exp };
}
