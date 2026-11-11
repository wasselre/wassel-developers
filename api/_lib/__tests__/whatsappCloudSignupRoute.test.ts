import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ permitted: true, onboard: vi.fn(), scoped: vi.fn() }));
vi.mock('../isolation.js', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('../auth.js', async (original) => {
  const real = await original<typeof import('../auth.js')>();
  return { ...real, withAuth: async (_req: Request, work: () => Promise<Response>) => {
    try { return await work(); } catch (error) { return error instanceof real.AuthError ? real.jsonError(error.status, error.message) : real.jsonError(500, String(error)); }
  } };
});
vi.mock('../workspaceAccess.js', async () => {
  const { AuthError } = await import('../auth.js');
  return { requirePermission: async (_req: Request, needs: unknown) => {
    expect(needs).toEqual([['technical', 'whatsapp.official.connect']]);
    if (!f.permitted) throw new AuthError(403, 'Workspace permission required.');
  } };
});
vi.mock('../whatsappChatAccess.js', () => ({ scopedClient: f.scoped }));
vi.mock('../whatsappCloud/onboard.js', () => ({ onboardCloudLine: f.onboard }));

import handler from '../../whatsapp/cloud-signup';

const input = { code: 'one-time-code', waba_id: '1444133197851144', phone_number_id: '1417581324770534', business_id: '123456789012345', event: 'FINISH' };
const post = (body: unknown = input) => handler(new Request('https://company.example.test/api/whatsapp/cloud-signup', {
  method: 'POST', headers: { Authorization: 'Bearer caller-token', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}));

beforeEach(() => {
  f.permitted = true;
  f.onboard.mockReset().mockResolvedValue({ session_name: 'app_official_aaaaaaaaaaaa', inbound_enabled: true });
  f.scoped.mockReset().mockReturnValue({ rpc: vi.fn() });
});

describe('official sign-up route', () => {
  it('requires the dedicated Technical permission before onboarding', async () => {
    f.permitted = false;
    expect((await post()).status).toBe(403);
    expect(f.onboard).not.toHaveBeenCalled();
  });

  it('forwards the code at once and returns only the activated line, never code/token/PIN/secret metadata', async () => {
    const response = await post();
    expect(response.status).toBe(200);
    expect(f.onboard).toHaveBeenCalledWith(input, expect.anything());
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ line: { session_name: 'app_official_aaaaaaaaaaaa', inbound_enabled: true } });
    for (const forbidden of ['one-time-code', 'access_token', 'pin_secret', 'token_secret', 'p_pin', 'p_token']) expect(text).not.toContain(forbidden);
  });

  it.each([
    { ...input, event: 'FINISH_ONLY_WABA', phone_number_id: '' },
    { ...input, code: '' },
    { ...input, business_id: 'not-an-id' },
  ])('refuses incomplete sign-up details before exchange', async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(f.onboard).not.toHaveBeenCalled();
  });

  it('requires POST', async () => {
    expect((await handler(new Request('https://company.example.test/api/whatsapp/cloud-signup'))).status).toBe(405);
  });
});
