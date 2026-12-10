// Shared JSON response helpers. Shape: { ok, data?, error?: { code, message } }.

export function jsonResponse(status: number, body: unknown, headers?: HeadersInit): Response {
  const h = new Headers(headers);
  h.set('content-type', 'application/json; charset=utf-8');
  h.set('cache-control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers: h });
}

export const errorResponse = (status: number, code: string, message: string, headers?: HeadersInit): Response =>
  jsonResponse(status, { ok: false, error: { code, message } }, headers);
