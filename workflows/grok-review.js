import { FatalError } from 'workflow';

const REVIEW_ONLY_RULES = `You are an analysis-only assistant called through MoltiAI. This request is review_only. Return text only. Do not send email, create drafts, write CRM or Calendar, change schedules, publish content, or trigger external side effects. Do not invent facts, sources, contacts, intent, or completed actions. Clearly label verified facts, assumptions, and missing information.`;

export async function runGrokReview(input) {
  'use workflow';
  return await generateReview(input);
}

async function generateReview(input) {
  'use step';
  const createdAt = input.created_at;
  const audit = (status) => console.info(JSON.stringify({
    event: 'grok_task_audit',
    timestamp: new Date().toISOString(),
    task_key: input.task_key,
    target: input.target,
    mode: 'review_only',
    status,
  }));
  audit('running');
  const prompt = [
    REVIEW_ONLY_RULES,
    `Target: ${input.target}`,
    `Task key: ${input.task_key}`,
    `Request:\n${input.prompt}`,
    input.attachments_text ? `\nAttached text:\n${input.attachments_text}` : '',
    input.callback_note ? `\nCallback note:\n${input.callback_note}` : '',
  ].filter(Boolean).join('\n\n');

  let result;
  try {
    result = await callModel(input.target, prompt);
  } catch (error) {
    audit('failed');
    throw error;
  }
  audit('done');
  return {
    result_text: result.resultText,
    receipt: {
      task_key: input.task_key,
      target: input.target,
      mode: 'review_only',
      status: 'done',
      provider: input.target === 'gemini' ? 'Google Gemini API'
        : input.target === 'chatgpt' ? 'OpenAI Responses API'
          : input.target === 'codex' && !(process.env.CODEX_TASK_SERVICE_URL && process.env.CODEX_TASK_SERVICE_TOKEN)
            ? 'OpenAI Agents API (Codex harness)'
          : `${input.target} configured task service`,
      model: result.model,
      created_at: createdAt,
      finished_at: new Date().toISOString(),
      side_effects: 'none',
    },
  };
}

async function callModel(target, prompt) {
  if (target === 'codex' && !(process.env.CODEX_TASK_SERVICE_URL && process.env.CODEX_TASK_SERVICE_TOKEN) && process.env.OPENAI_API_KEY) {
    return await callCodexAgent(process.env.OPENAI_API_KEY, prompt);
  }

  if (target === 'codex' || target === 'copilot') {
    const prefix = target === 'codex' ? 'CODEX_TASK' : 'COPILOT_SERVICE';
    const serviceUrl = process.env[`${prefix}_URL`];
    const serviceToken = process.env[`${prefix}_TOKEN`];
    if (!serviceUrl || !serviceToken) throw new Error(`${target} task service is not configured`);
    const response = await fetch(serviceUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${serviceToken}` },
      body: JSON.stringify({ target, mode: 'review_only', prompt }),
    });
    if (!response.ok) throw new Error(`${target} task service returned ${response.status}`);
    const data = await response.json();
    if (typeof data.result_text !== 'string' || !data.result_text.trim()) throw new Error(`${target} task service returned no text`);
    return { resultText: data.result_text, model: data.model || `${target}-service` };
  }

  const isGemini = target === 'gemini';
  const apiKey = isGemini ? process.env.GEMINI_API_KEY : process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error(`${isGemini ? 'Gemini' : 'OpenAI'} API is not configured`);

  const model = isGemini
    ? null
    : (target === 'codex'
      ? (process.env.OPENAI_MODEL_CODEX || 'gpt-6-astra')
      : (process.env.OPENAI_MODEL_CHATGPT || 'gpt-6.2-sol'));
  if (isGemini) return await callGemini(apiKey, prompt);

  const endpoint = 'https://api.openai.com/v1/responses';

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, input: prompt, max_output_tokens: 3000 }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`OpenAI API returned ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`);
  }

  const data = await response.json();
  const resultText = (data.output || []).flatMap(item => item.content || []).filter(item => item.type === 'output_text').map(item => item.text).join('\n').trim();
  if (!resultText) throw new Error(`${isGemini ? 'Gemini' : 'OpenAI'} returned no text`);
  return { resultText, model };
}

async function callCodexAgent(apiKey, prompt) {
  const model = process.env.OPENAI_MODEL_CODEX || 'gpt-6-astra';
  const response = await fetch('https://api.openai.com/v1/agents/sessions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
      'OpenAI-Beta': 'agents=v1',
    },
    body: JSON.stringify({
      agent: {
        model,
        instructions: `${REVIEW_ONLY_RULES} Do not use tools, run commands, create or modify files, or take any external action. Return only a text review.`,
      },
      environment: { type: 'none' },
      input: prompt,
      stream: true,
    }),
    signal: AbortSignal.timeout(60_000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`OpenAI Agents API returned ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`);
  }
  if (!response.body) throw new Error('OpenAI Agents API returned no event stream');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let completed = false;
  const handleEvent = (line) => {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let event;
    try { event = JSON.parse(payload); } catch { return; }
    if (event.type === 'agent.session.turn.output_text.delta') text += event.delta || '';
    if (event.type === 'agent.session.turn.output_text.done') text = event.text || text;
    if (event.type === 'agent.session.turn.failed' || event.type === 'agent.session.turn.cancelled' || event.type === 'agent.session.failed' || event.type === 'agent.session.environment.failed' || event.type === 'error') {
      throw new Error(`OpenAI Codex agent ${event.type}${event.turn?.error?.message ? `: ${event.turn.error.message}` : event.error?.message ? `: ${event.error.message}` : ''}`);
    }
    if (event.type === 'agent.session.turn.completed') completed = true;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) handleEvent(line);
      if (done) break;
    }
    if (buffer) handleEvent(buffer);
  } finally {
    reader.releaseLock();
  }
  if (!completed) throw new Error('OpenAI Codex agent stream ended before the turn completed');
  if (!text.trim()) throw new Error('OpenAI Codex agent completed without text output');
  return { resultText: text.trim(), model };
}

async function callGemini(apiKey, prompt) {
  const modelsResponse = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
    headers: { 'x-goog-api-key': apiKey },
    signal: AbortSignal.timeout(10_000),
  });
  if (!modelsResponse.ok) throw new Error(`Gemini model discovery returned ${modelsResponse.status}`);
  const { models = [] } = await modelsResponse.json();
  const available = new Set(models
    .filter(model => model.supportedGenerationMethods?.includes('generateContent'))
    .map(model => String(model.name || '').replace(/^models\//, '')));
  const priority = [
    process.env.GEMINI_MODEL,
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-3.8-flash',
    'gemini-2.5-flash',
  ].filter(Boolean);
  const candidates = [...new Set([...priority.filter(model => available.has(model)), ...[...available]
    .filter(model => /^gemini-\d/.test(model) && /flash/i.test(model))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))])];
  if (!candidates.length) throw new FatalError('Gemini API key has no model available for generateContent.');

  const failures = [];
  for (const model of candidates) {
    let response;
    try {
      response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new FatalError(`Gemini generateContent timed out after 60s for ${model}.`);
      }
      throw new FatalError(`Gemini generateContent network failure for ${model}: ${String(error?.message || error).slice(0, 250)}`);
    }
    if (response.ok) {
      const data = await response.json();
      const resultText = (data.candidates?.[0]?.content?.parts || []).map(part => part.text || '').join('\n').trim();
      if (!resultText) throw new Error(`Gemini model ${model} returned no text`);
      return { resultText, model };
    }
    const detail = await response.text().catch(() => '');
    failures.push(`${model}: HTTP ${response.status}${detail ? ` ${detail.slice(0, 180)}` : ''}`);
    if (response.status !== 404) throw new Error(`Gemini API returned ${response.status} for ${model}${detail ? `: ${detail.slice(0, 300)}` : ''}`);
  }
  throw new FatalError(`Gemini rejected all listed flash models for generateContent. ${failures.join('; ')}`);
}
