import { start } from 'workflow/api';
import { authorized, createJobId, json, targetAvailable } from '../_shared.mjs';
import { runGrokReview } from '../../../workflows/grok-review.js';

const TARGETS = new Set(['codex', 'chatgpt', 'gemini', 'copilot']);
const MAX_BODY = 100_000;

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'method_not_allowed' });
  if (!authorized(req)) return json(res, 401, { error: 'unauthorized' });
  let body;
  try {
    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    if (Buffer.byteLength(raw) > MAX_BODY) return json(res, 413, { error: 'request_too_large' });
    body = typeof req.body === 'object' && req.body ? req.body : JSON.parse(raw);
  } catch {
    return json(res, 400, { error: 'invalid_json' });
  }

  const { task_key, target, mode, prompt, attachments_text, callback_note } = body;
  if (typeof task_key !== 'string' || !task_key.trim() || task_key.length > 200) return json(res, 400, { error: 'invalid_task_key' });
  if (!TARGETS.has(target)) return json(res, 400, { error: 'invalid_target' });
  if (mode !== 'review_only') return json(res, 403, { error: 'execution_disabled', message: 'Only review_only is enabled; execute mode requires separately configured action-level approval.' });
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 40_000) return json(res, 400, { error: 'invalid_prompt' });
  if (attachments_text !== undefined && (typeof attachments_text !== 'string' || attachments_text.length > 50_000)) return json(res, 400, { error: 'invalid_attachments_text' });
  if (callback_note !== undefined && (typeof callback_note !== 'string' || callback_note.length > 5_000)) return json(res, 400, { error: 'invalid_callback_note' });
  if (!await targetAvailable(target)) {
    console.info(JSON.stringify({ event: 'grok_task_audit', timestamp: new Date().toISOString(), task_key, target, mode, status: 'rejected_target_unavailable' }));
    return json(res, 503, { error: 'target_unavailable', target, message: 'This target has no healthy backend API/service connection.' });
  }

  const created_at = new Date().toISOString();
  try {
    const run = await start(runGrokReview, [{ task_key, target, mode, prompt, attachments_text, callback_note, created_at }]);
    const job_id = createJobId({ v: 1, run_id: run.runId, task_key, target, mode, created_at });
    console.info(JSON.stringify({ event: 'grok_task_audit', timestamp: new Date().toISOString(), task_key, target, mode, status: 'queued', job_id_hash: job_id.slice(-16) }));
    return json(res, 202, { job_id, status: 'queued' });
  } catch (error) {
    console.info(JSON.stringify({ event: 'grok_task_audit', timestamp: new Date().toISOString(), task_key, target, mode, status: 'queue_failed' }));
    return json(res, 503, { error: 'queue_unavailable', message: error?.message || 'Could not start workflow.' });
  }
}
