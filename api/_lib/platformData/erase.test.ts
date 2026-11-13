import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ requirePermission: vi.fn(), rpc: vi.fn() }));
vi.mock('../workspaceAccess.js', () => ({ requirePermission: mocks.requirePermission }));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ rpc: mocks.rpc }) }));
vi.mock('../auth.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../auth.js')>();
  return {
    ...actual,
    withAuth: async (_req: Request, handler: (user: { userId: string; email: string }) => Promise<Response>) => {
      try {
        return await handler({ userId: '00000000-0000-4000-8000-000000000010', email: '' });
      } catch (error) {
        if (error instanceof actual.AuthError) return actual.jsonError(error.status, error.message);
        return actual.jsonError(500, 'request failed');
      }
    },
  };
});

import { AuthError } from '../auth.js';
import { connectEraseHandler } from '../../connect/erase.js';

const id = '00000000-0000-4000-8000-000000000011';
const request = (body: unknown = { id }) => new Request('https://example.app.wassel.re/api/connect/erase', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

describe('POST /api/connect/erase', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('APP_PLATFORM_DATA_DELETION_ENABLED', 'true');
    mocks.requirePermission.mockResolvedValue(undefined);
    mocks.rpc.mockResolvedValue({ data: { erased: true, confirmation_code: '0123456789abcdef0123' }, error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('requires its own permission before erasing', async () => {
    mocks.requirePermission.mockRejectedValue(new AuthError(403, 'Workspace permission required.'));
    expect((await connectEraseHandler(request())).status).toBe(403);
    expect(mocks.requirePermission).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'marketing.connections_erase']]);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('erases one validated registry id and returns the deletion log code', async () => {
    const response = await connectEraseHandler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ erased: true, confirmation_code: '0123456789abcdef0123' });
    expect(mocks.rpc).toHaveBeenCalledWith('app_social_connection_erase', { p_id: id, p_by: '00000000-0000-4000-8000-000000000010' });
    expect((await connectEraseHandler(request({ id: 'page-id' }))).status).toBe(400);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('answers 404 for a connection already gone and 503 for other failures', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'Social connection not found' } });
    expect((await connectEraseHandler(request())).status).toBe(404);
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'timeout' } });
    expect((await connectEraseHandler(request())).status).toBe(503);
  });

  it('refuses Wassel-managed accounts and accounts with running campaigns with 409', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { erased: false, reason: 'wassel_managed' }, error: null });
    const managed = await connectEraseHandler(request());
    expect(managed.status).toBe(409);
    expect(await managed.json()).toMatchObject({ reason: 'wassel_managed' });
    mocks.rpc.mockResolvedValueOnce({ data: { erased: false, reason: 'running_campaigns', campaigns: ['camp-1', 2] }, error: null });
    const running = await connectEraseHandler(request());
    expect(running.status).toBe(409);
    expect(await running.json()).toMatchObject({ reason: 'running_campaigns', campaigns: ['camp-1'] });
  });

  it('stays off without its runtime switch', async () => {
    vi.stubEnv('APP_PLATFORM_DATA_DELETION_ENABLED', 'false');
    expect((await connectEraseHandler(request())).status).toBe(503);
    expect(mocks.requirePermission).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
