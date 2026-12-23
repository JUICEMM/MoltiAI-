// /api/mcp/meeting 專用權杖。只認 MCP_MEETING_TOKEN，不接受登入 cookie，也不接受其他機器權杖。
// 變數未設定、太短或不相符一律拒絕（fail closed）。比對用 safeEqual（crypto.timingSafeEqual）。
import { MIN_SECRET_LENGTH, type Env } from '../auth/config';
import { safeEqual } from '../auth/crypto';
import { MCP_MEETING_PATH } from '../../../src/meeting/model';

export { MCP_MEETING_PATH };
export const MCP_TOKEN_VAR = 'MCP_MEETING_TOKEN';

export function verifyMcpMeetingToken(authorization: string | null, env: Env): boolean {
  const expected = env[MCP_TOKEN_VAR]?.trim() ?? '';
  const given = /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? '')?.[1] ?? '';
  if (expected.length < MIN_SECRET_LENGTH || !given) return false;
  return safeEqual(given, expected);
}
