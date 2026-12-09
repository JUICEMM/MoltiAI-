import { createHmac, timingSafeEqual } from 'node:crypto';

export function json(res, status, payload) {
  res.status(status).setHeader('content-type', 'application/json; charset=utf-8').end(JSON.stringify(payload));
}

export function authorized(req) {
  const expected = process.env.GROK_API_TOKEN;
  const supplied = req.headers.authorization || '';
  if (!expected || !supplied.startsWith('Bearer ')) return false;
  const a = Buffer.from(supplied.slice(7));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createJobId(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', process.env.GROK_API_TOKEN).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

export function readJobId(jobId) {
  const [encoded, signature, extra] = String(jobId || '').split('.');
  if (!encoded || !signature || extra) return null;
  const expected = createHmac('sha256', process.env.GROK_API_TOKEN).update(encoded).digest();
  let actual;
  try { actual = Buffer.from(signature, 'base64url'); } catch { return null; }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const value = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (value.v !== 1 || typeof value.run_id !== 'string') return null;
    return value;
  } catch { return null; }
}

function configuredTargets() {
  const hasCodexService = Boolean(process.env.CODEX_TASK_SERVICE_URL && process.env.CODEX_TASK_SERVICE_TOKEN);
  return {
    codex: hasCodexService || Boolean(process.env.OPENAI_API_KEY),
    chatgpt: Boolean(process.env.OPENAI_API_KEY),
    gemini: Boolean(process.env.GEMINI_API_KEY),
    copilot: Boolean(process.env.COPILOT_SERVICE_URL && process.env.COPILOT_SERVICE_TOKEN),
  };
}

export async function targets() {
  const configured = configuredTargets();
  const checks = await Promise.all(Object.entries(configured).map(async ([target, hasConfig]) => {
    if (!hasConfig) return [target, false];
    try {
      let url;
      let headers = {};
      if (target === 'gemini') {
        url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1';
        headers['x-goog-api-key'] = process.env.GEMINI_API_KEY;
      } else if (target === 'chatgpt') {
        url = 'https://api.openai.com/v1/models';
        headers.authorization = `Bearer ${process.env.OPENAI_API_KEY}`;
      } else {
        const prefix = target === 'codex' ? 'CODEX_TASK' : 'COPILOT_SERVICE';
        const serviceUrl = process.env[`${prefix}_URL`];
        const serviceToken = process.env[`${prefix}_TOKEN`];
        if (serviceUrl && serviceToken) {
          url = `${serviceUrl.replace(/\/$/, '')}/health`;
          headers.authorization = `Bearer ${serviceToken}`;
        } else {
          url = 'https://api.openai.com/v1/models';
          headers.authorization = `Bearer ${process.env.OPENAI_API_KEY}`;
        }
      }
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
      if (!response.ok) return [target, false];
      if ((target === 'codex' && process.env.CODEX_TASK_SERVICE_URL && process.env.CODEX_TASK_SERVICE_TOKEN) || target === 'copilot') {
        const data = await response.json();
        return [target, data?.ok === true];
      }
      return [target, true];
    } catch {
      return [target, false];
    }
  }));
  return Object.fromEntries(checks);
}

export async function targetAvailable(target) {
  const checked = await targets();
  return checked[target] === true;
}
