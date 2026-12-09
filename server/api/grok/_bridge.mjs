import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'nitro/h3';

export function bridgeVercelHandler(handler, { pathParam } = {}) {
  return defineEventHandler(async (event) => {
    const req = event.node.req;
    req.body = await readBody(event).catch(() => undefined);
    req.query = pathParam ? { job_id: getRouterParam(event, pathParam) } : {};
    let statusCode = 200;
    let responseBody = '';
    const res = {
      status(code) { statusCode = code; return this; },
      setHeader() { return this; },
      end(value = '') { responseBody = value; return this; },
    };
    await handler(req, res);
    setResponseStatus(event, statusCode);
    return responseBody ? JSON.parse(responseBody) : null;
  });
}
