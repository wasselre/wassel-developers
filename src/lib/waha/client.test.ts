import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ getSession: vi.fn(), refreshSession: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth } }));
const state = { status: 'SCAN_QR_CODE', me: null, activityTs: null };
const denied = () => Response.json({ error: 'invalid token' }, { status: 401 });

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  auth.getSession.mockResolvedValue({ data: { session: { access_token: 'expired' } } });
  auth.refreshSession.mockResolvedValue({ data: { session: { access_token: 'renewed' } }, error: null });
});

describe('WhatsApp API login recovery', () => {
  it('renews a rejected cached login once and preserves the session action', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(denied()).mockResolvedValueOnce(Response.json(state));
    vi.stubGlobal('fetch', fetch);
    const { createWahaSession } = await import('./client');
    await expect(createWahaSession('alkhoyool_sales')).resolves.toEqual(state);
    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    const [path, init] = fetch.mock.calls[1];
    expect(path).toBe('/api/whatsapp/session');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ session: 'alkhoyool_sales', action: 'create' }));
    expect(init.headers.get('Authorization')).toBe('Bearer renewed');
    expect(init.headers.get('Content-Type')).toBe('application/json');
  });

  it('shares renewal across simultaneous status requests', async () => {
    const fetch = vi.fn().mockImplementation((_path, init) => Promise.resolve(
      init.headers.get('Authorization') === 'Bearer expired' ? denied() : Response.json(state)));
    vi.stubGlobal('fetch', fetch);
    const { getWahaSessionState } = await import('./client');
    await Promise.all([getWahaSessionState('alkhoyool_sales'), getWahaSessionState('alkhoyool_sales')]);
    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('does not retry administrator denials or gateway failures', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ error: 'admin-only' }, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ error: 'gateway failed' }, { status: 502 }));
    vi.stubGlobal('fetch', fetch);
    const { getWahaSessionState } = await import('./client');
    await expect(getWahaSessionState('alkhoyool_sales')).rejects.toMatchObject({ status: 403 });
    await expect(getWahaSessionState('alkhoyool_sales')).rejects.toMatchObject({ status: 502 });
    expect(auth.refreshSession).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('stops renewal loops when the refreshed login is also rejected', async () => {
    const fetch = vi.fn().mockImplementation(() => Promise.resolve(denied()));
    vi.stubGlobal('fetch', fetch);
    const { getWahaSessionState } = await import('./client');
    await expect(getWahaSessionState('alkhoyool_sales')).rejects.toMatchObject({ status: 401 });
    auth.getSession.mockResolvedValue({ data: { session: { access_token: 'renewed' } } });
    await expect(getWahaSessionState('alkhoyool_sales')).rejects.toMatchObject({ status: 401 });
    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('does not retry when renewal fails or no login exists', async () => {
    const fetch = vi.fn().mockImplementation(() => Promise.resolve(denied()));
    vi.stubGlobal('fetch', fetch);
    auth.refreshSession.mockResolvedValue({ data: { session: null }, error: { message: 'expired refresh token' } });
    const { getWahaSessionState } = await import('./client');
    await expect(getWahaSessionState('alkhoyool_sales')).rejects.toMatchObject({ status: 401 });
    await expect(getWahaSessionState('alkhoyool_sales')).rejects.toMatchObject({ status: 401 });
    auth.getSession.mockResolvedValue({ data: { session: null } });
    await expect(getWahaSessionState('alkhoyool_sales')).rejects.toMatchObject({ status: 401 });
    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
