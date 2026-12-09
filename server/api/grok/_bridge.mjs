import { defineEventHandler, getQuery, getRouterParam, readBody, setResponseHeader, setResponseStatus } from 'nitro/h3';

export function bridgeVercelHandler(handler, { pathParam } = {}) {
  return defineEventHandler(async (event) => {
    const req = {
      method: event.req.method,
      headers: Object.fromEntries(event.req.headers.entries()),
      url: event.req.url,
    };
    req.body = ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(event).catch(() => undefined);
    req.query = getQuery(event);
    if (pathParam) req.query.job_id = getRouterParam(event, pathParam);
    let statusCode = 200;
    let responseBody = '';
    const res = {
      status(code) { statusCode = code; return this; },
      setHeader(name, value) { setResponseHeader(event, name, value); return this; },
      json(value) { responseBody = JSON.stringify(value); return this; },
      send(value) { responseBody = typeof value === 'string' ? value : JSON.stringify(value); return this; },
      end(value = '') { responseBody = value; return this; },
    };
    await handler(req, res);
    setResponseStatus(event, statusCode);
    if (!responseBody) return null;
    try { return JSON.parse(responseBody); } catch { return responseBody; }
  });
}
