// auth_session_cutoff repository: per-account sign-out time (epoch seconds). Sessions issued at or before
// it are revoked. The account is identified only by a SHA-256 hash of the normalized email.

import { createHash } from 'node:crypto';
import type { SqlClient } from './client';

export const subjectHash = (email: string): string =>
  createHash('sha256').update(email.trim().toLowerCase(), 'utf8').digest('hex');

export async function getSessionCutoff(client: SqlClient, email: string): Promise<number | null> {
  const rows = await client.query('SELECT not_before_epoch FROM auth_session_cutoff WHERE subject_hash = $1', [subjectHash(email)]);
  const value = rows[0]?.not_before_epoch;
  if (value === undefined || value === null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Never moves the cut-off backwards (a late or replayed sign-out cannot revive older sessions). */
export async function setSessionCutoff(client: SqlClient, email: string, epochSeconds: number): Promise<void> {
  await client.query(
    `INSERT INTO auth_session_cutoff (subject_hash, not_before_epoch, updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (subject_hash) DO UPDATE
       SET not_before_epoch = GREATEST(auth_session_cutoff.not_before_epoch, EXCLUDED.not_before_epoch),
           updated_at = now()`,
    [subjectHash(email), Math.floor(epochSeconds)],
  );
}
