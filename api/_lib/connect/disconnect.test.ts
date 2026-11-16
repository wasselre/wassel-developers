import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { socialConnectCapability } from '../../../src/lib/isolation/socialConnect';

let originalCapability: typeof socialConnectCapability;
beforeAll(() => {
  originalCapability = structuredClone(socialConnectCapability);
});

const mocks = vi.hoisted(() => ({ requirePermission: vi.fn(), disconnect: vi.fn() }));
vi.mock('../workspaceAccess.js', () => ({ requirePermission: mocks.requirePermission }));
vi.mock('../socialConnections/index.js', () => ({ disconnect: mocks.disconnect }));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ service: true }) }));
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
import { connectDisconnectHandler } from '../../connect/disconnect.js';

const id = '00000000-0000-4000-8000-000000000011';
const request = (body: unknown = { id }) => new Request('https://example.app.wassel.re/api/connect/disconnect', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

describe('POST /api/connect/disconnect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    socialConnectCapability.connectEnabled = true;
    mocks.requirePermission.mockResolvedValue(undefined);
    mocks.disconnect.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    Object.assign(socialConnectCapability, structuredClone(originalCapability));
  });

  it('requires the connection-management permission before disconnecting', async () => {
    mocks.requirePermission.mockRejectedValue(new AuthError(403, 'Workspace permission required.'));
    expect((await connectDisconnectHandler(request())).status).toBe(403);
    expect(mocks.requirePermission).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'marketing.connections_manage']]);
    expect(mocks.disconnect).not.toHaveBeenCalled();
  });

  it('disconnects only a validated registry id through the service registry', async () => {
    const response = await connectDisconnectHandler(request());
    expect(response.status).toBe(200);
    expect(mocks.disconnect).toHaveBeenCalledWith({ service: true }, id);
    await expect(connectDisconnectHandler(request({ id: 'page-id' }))).resolves.toMatchObject({ status: 400 });
    expect(mocks.disconnect).toHaveBeenCalledTimes(1);
  });

  it('stays off when either runtime or config switch is off', async () => {
    socialConnectCapability.connectEnabled = false;
    expect((await connectDisconnectHandler(request())).status).toBe(503);
    socialConnectCapability.connectEnabled = true;
    vi.stubEnv('APP_CONNECT_ENABLED', 'false');
    expect((await connectDisconnectHandler(request())).status).toBe(503);
    expect(mocks.disconnect).not.toHaveBeenCalled();
  });
});
