import { getRun } from 'workflow/api';
import { authorized, json, readJobId } from '../_shared.mjs';

export default async function handler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: 'method_not_allowed' });
  if (!authorized(req)) return json(res, 401, { error: 'unauthorized' });
  const jobId = req.query?.job_id || req.url?.split('?')[0]?.split('/').pop();
  const job = readJobId(jobId);
  if (!job) return json(res, 404, { error: 'job_not_found' });
  try {
    const run = getRun(job.run_id);
    const workflowStatus = await run.status;
    const status = workflowStatus === 'completed' ? 'done'
      : workflowStatus === 'failed' || workflowStatus === 'cancelled' ? 'failed'
        : workflowStatus === 'running' ? 'running' : 'queued';
    const createdAt = await run.createdAt;
    const completedAt = await run.completedAt;
    const result = {
      job_id: jobId,
      task_key: job.task_key,
      target: job.target,
      status,
      created_at: createdAt?.toISOString?.() || job.created_at,
      finished_at: completedAt?.toISOString?.() || null,
    };
    if (workflowStatus === 'completed') {
      const value = await run.returnValue;
      result.result_text = value.result_text;
      result.receipt = value.receipt;
    } else if (workflowStatus === 'failed' || workflowStatus === 'cancelled') {
      const failure = await run.returnValue.then(() => null, error => error);
      const cause = failure?.cause;
      const message = typeof cause === 'string' ? cause : cause?.message || failure?.message;
      result.error = String(message || 'Workflow failed or was cancelled. Inspect the Vercel Workflow run trace for details.')
        .replace(/AIza[0-9A-Za-z_-]{30,}/g, '[redacted]')
        .replace(/sk-[A-Za-z0-9_-]{24,}/g, '[redacted]')
        .slice(0, 500);
      if (failure?.errorCode) result.error_code = failure.errorCode;
    }
    return json(res, 200, result);
  } catch (error) {
    if (/not found/i.test(error?.message || '')) return json(res, 404, { error: 'job_not_found' });
    return json(res, 503, { error: 'job_status_unavailable', message: error?.message || 'Unable to read workflow status.' });
  }
}
