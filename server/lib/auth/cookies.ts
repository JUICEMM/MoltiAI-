export function parseCookies(header: string | null): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    if (!name || cookies.has(name)) continue;
    cookies.set(name, part.slice(index + 1).trim());
  }
  return cookies;
}

/** All auth cookies: HttpOnly, Secure, SameSite=Lax, Path=/ (required by the `__Host-` prefix). */
export function serializeCookie(name: string, value: string, maxAgeSeconds: number): string {
  return [`${name}=${value}`, 'Path=/', `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`, 'HttpOnly', 'Secure', 'SameSite=Lax'].join('; ');
}

export const clearCookie = (name: string): string => serializeCookie(name, '', 0);
