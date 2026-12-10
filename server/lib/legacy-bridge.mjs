import { defineEventHandler, getQuery, getRouterParam, readBody, setResponseHeader, setResponseStatus } from 'nitro/h3';
import { meterBefore } from './metering.ts';

// Lives in server/lib (not server/api) so Nitro does not register it as a route.

/**
 * Adapts a Vercel-style (req, res) handler to h3. With `meter`, the budget guard runs before the handler
 * (missing DATABASE_URL → 503, limit reached → 429) and a task_audit row is written afterwards.
 */
export function bridgeVercelHandler(handler, { pathParam, meter } = {}) {
  return defineEventHandler(async (event) => {
    const req = {
      method: event.req.method,
      headers: Object.fromEntries(event.req.headers.entries()),
      url: event.req.url,
    };
    req.body = ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(event).catch(() => undefined);
    req.query = getQuery(event);
    if (pathParam) req.query.job_id = getRouterParam(event, pathParam);

    const gate = meter ? await meterBefore(meter, req, event.context.auth ?? null, process.env) : null;
    if (gate && !gate.ok) {
      setResponseStatus(event, gate.status);
      return gate.body;
    }
    if (gate?.warnings.length) setResponseHeader(event, 'x-budget-warning', gate.warnings.join(','));

    let statusCode = 200;
    let responseBody = '';
    const res = {
      status(code) { statusCode = code; return this; },
      setHeader(name, value) { setResponseHeader(event, name, value); return this; },
      json(value) { responseBody = JSON.stringify(value); return this; },
      send(value) { responseBody = typeof value === 'string' ? value : JSON.stringify(value); return this; },
      end(value = '') { responseBody = value; return this; },
    };
    try {
      await handler(req, res);
    } catch (error) {
      if (gate) await gate.finish(500, { error: 'handler_exception' });
      throw error;
    }
    setResponseStatus(event, statusCode);
    let parsed = null;
    if (responseBody) {
      try { parsed = JSON.parse(responseBody); } catch { parsed = responseBody; }
    }
    if (gate) await gate.finish(statusCode, parsed);
    return parsed;
  });
}
