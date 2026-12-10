import { authorized, json, targets } from './_shared.mjs';

export default async function handler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: 'method_not_allowed' });
  if (!authorized(req)) return json(res, 401, { error: 'unauthorized' });
  const targetStatus = await targets();
  if (req.query?.probe !== 'gemini') return json(res, 200, { ok: true, targets: targetStatus });

  try {
    const probe = await probeGemini();
    return json(res, 200, { ok: true, targets: targetStatus, gemini_probe: probe });
  } catch (error) {
    const message = String(error?.message || error)
      .replace(/AIza[0-9A-Za-z_-]{30,}/g, '[redacted]')
      .replace(/sk-[A-Za-z0-9_-]{24,}/g, '[redacted]')
      .slice(0, 500);
    return json(res, 502, { ok: false, targets: targetStatus, gemini_probe: { ok: false, error: message } });
  }
}

async function probeGemini() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('Gemini API key is not configured in Production.');
  const started = Date.now();
  const modelsResponse = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
    headers: { 'x-goog-api-key': apiKey },
    signal: AbortSignal.timeout(10_000),
  });
  if (!modelsResponse.ok) throw new Error(`Gemini model discovery returned HTTP ${modelsResponse.status}.`);
  const { models = [] } = await modelsResponse.json();
  const available = new Set(models
    .filter(model => model.supportedGenerationMethods?.includes('generateContent'))
    .map(model => String(model.name || '').replace(/^models\//, '')));
  const priority = [process.env.GEMINI_MODEL, 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-2.5-flash'].filter(Boolean);
  const model = priority.find(candidate => available.has(candidate))
    || [...available].find(candidate => /^gemini-\d/.test(candidate) && /flash/i.test(candidate));
  if (!model) throw new Error('Gemini API key has no available Flash model supporting generateContent.');

  let response;
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Reply with exactly: OK' }] }] }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new Error(`Gemini generateContent timed out after 60s for ${model}.`, { cause: error });
    throw new Error(`Gemini generateContent network failure for ${model}: ${String(error?.message || error).slice(0, 250)}`, { cause: error });
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Gemini generateContent returned HTTP ${response.status} for ${model}${detail ? `: ${detail.slice(0, 250)}` : ''}`);
  }
  const data = await response.json();
  const result = (data.candidates?.[0]?.content?.parts || []).map(part => part.text || '').join('\n').trim();
  if (!result) throw new Error(`Gemini generateContent returned no text for ${model}.`);
  return { ok: true, model, latency_ms: Date.now() - started };
}
