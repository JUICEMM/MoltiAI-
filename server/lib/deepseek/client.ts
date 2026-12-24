// DeepSeek chat client used by the in-site DeepSeek workbench (/deepseek → POST /api/agents/run).
// Same endpoint, env vars, timeout, and request shape: DEEPSEEK_API_KEY, DEEPSEEK_MODEL (default deepseek-flash).
// Never logs the key or the model output.

import type { Env } from '../auth/config';

export const DEEPSEEK_CHAT_URL = 'https://api.deepseek.com/chat/completions';
export const DEEPSEEK_TIMEOUT_MS = 45_000;
export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash';

export type DeepSeekChatResult = { output: string; model: string };

export const deepSeekModelName = (env: Env): string => env.DEEPSEEK_MODEL?.trim() || DEFAULT_DEEPSEEK_MODEL;
export const hasDeepSeekKey = (env: Env): boolean => Boolean(env.DEEPSEEK_API_KEY?.trim());

export class DeepSeekError extends Error {
  readonly configured: boolean;
  constructor(message: string, configured: boolean) {
    super(message);
    this.name = 'DeepSeekError';
    this.configured = configured;
  }
}

export async function callDeepSeekChat(
  env: Env,
  system: string,
  prompt: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DeepSeekChatResult> {
  if (!hasDeepSeekKey(env)) throw new DeepSeekError('DEEPSEEK_API_KEY is not configured', false);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEEPSEEK_TIMEOUT_MS);
  try {
    const response = await fetchImpl(DEEPSEEK_CHAT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.DEEPSEEK_API_KEY },
      body: JSON.stringify({
        model: deepSeekModelName(env),
        messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
        stream: false,
        temperature: 0.3,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new DeepSeekError('DeepSeek API returned HTTP ' + response.status, true);
    const data = (await response.json()) as { model?: unknown; choices?: { message?: { content?: unknown } }[] };
    const output = data.choices?.[0]?.message?.content;
    if (typeof output !== 'string' || !output.trim()) throw new DeepSeekError('DeepSeek returned no content', true);
    return { output: output.trim(), model: typeof data.model === 'string' && data.model ? data.model : deepSeekModelName(env) };
  } catch (error) {
    if (error instanceof DeepSeekError) throw error;
    const message = error instanceof Error ? error.message.slice(0, 400) : 'DeepSeek request failed';
    throw new DeepSeekError(message, true);
  } finally {
    clearTimeout(timer);
  }
}
