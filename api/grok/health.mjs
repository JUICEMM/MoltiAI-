import { authorized, json, targets } from './_shared.mjs';

export default async function handler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: 'method_not_allowed' });
  if (!authorized(req)) return json(res, 401, { error: 'unauthorized' });
  return json(res, 200, { ok: true, targets: await targets() });
}
