import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchRoom, roomRequestPath } from '../../src/meeting/client';

describe('會議室前端重讀', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('每次讀取都帶防快取參數，且不走瀏覽器快取', async () => {
    expect(roomRequestPath(null, 11)).toBe('?_ts=11');
    expect(roomRequestPath('M-20261223-AB12', 22)).toBe('?meeting=M-20261223-AB12&_ts=22');
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      data: { meetings: [], active: null, pendingDecisions: 0, openTasks: 0, coordinator: { available: true, id: null }, aiStatus: {}, serverTime: '2026-12-24T04:00:00.000Z' },
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await fetchRoom('M-20261223-AB12');
    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/^\/api\/v2\/meetings\?meeting=M-20261223-AB12&_ts=\d+$/);
    expect(init.cache).toBe('no-store');
    expect(init.credentials).toBe('same-origin');
    expect(init.headers).toMatchObject({ accept: 'application/json', 'cache-control': 'no-cache', pragma: 'no-cache' });
  });

  it('重讀失敗時回繁中原因，不補假資料', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, error: { message: '會議室資料庫讀寫失敗，請稍後再試。' } }), { status: 502 })));
    expect(await fetchRoom(null)).toEqual({ ok: false, message: '會議室資料庫讀寫失敗，請稍後再試。' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await fetchRoom(null)).toEqual({ ok: false, message: '無法連線到伺服器。' });
  });
});
