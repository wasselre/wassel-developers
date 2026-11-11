import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ enabled: true, permitted: true, rpc: vi.fn() }));
vi.mock('../isolation.js', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('../../../src/lib/isolation/billing.js', async (original) => {
  const actual = await original<typeof import('../../../src/lib/isolation/billing.js')>();
  return { ...actual, billingPathEnabled: (path: string) => state.enabled && actual.billingPathEnabled(path, {
    ...actual.billingCapability, walletEnabled: true, subscriptionsEnabled: true, cardTopupsEnabled: true,
  }) };
});
vi.mock('../auth.js', async (original) => {
  const actual = await original<typeof import('../auth.js')>();
  return { ...actual, withAuth: async (_req: Request, handler: () => Promise<Response>) => {
    try { return await handler(); } catch (error) {
      return error instanceof actual.AuthError ? actual.jsonError(error.status, error.message) : actual.jsonError(500, String(error));
    }
  } };
});
vi.mock('../workspaceAccess.js', async () => {
  const { AuthError } = await import('../auth.js');
  return { requirePermission: async (_req: Request, needs: unknown) => {
    expect(needs).toEqual([['technical', 'billing.subscriptions_manage']]);
    if (!state.permitted) throw new AuthError(403, 'Workspace permission required.');
  } };
});
vi.mock('../files.js', () => ({ getJwtClient: () => ({ rpc: state.rpc }) }));

const { default: handler } = await import('../../billing/subscriptions');
const post = (body: unknown) => handler(new Request('https://app.invalid/api/billing/subscriptions', {
  method: 'POST', headers: { Authorization: 'Bearer synthetic' }, body: JSON.stringify(body),
}));

beforeEach(() => {
  state.enabled = true;
  state.permitted = true;
  state.rpc.mockReset();
  state.rpc.mockResolvedValue({ data: { ok: true }, error: null });
});

describe('wallet subscription route', () => {
  it('answers 503 while the capability is off', async () => {
    state.enabled = false;
    expect((await post({ action: 'request', item: 'pitr', quantity: 1 })).status).toBe(503);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('answers 403 without the subscription permission', async () => {
    state.permitted = false;
    expect((await post({ action: 'request', item: 'pitr', quantity: 1 })).status).toBe(403);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('requests an add-on under the caller JWT', async () => {
    const res = await post({ action: 'request', item: 'pitr', quantity: 1 });
    expect(res.status).toBe(200);
    expect(state.rpc).toHaveBeenCalledWith('app_addon_request', { p_item: 'pitr', p_quantity: 1 });
  });

  it('passes through an immediately activated storage pack and duplicate answer', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const answer = { ok: true, request_id: id, state: 'done', already: false, mode: 'wallet' };
    state.rpc.mockResolvedValue({ data: answer, error: null });
    const res = await post({ action: 'request', item: 'storage_pack_50', quantity: 1 });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject(answer);
    state.rpc.mockResolvedValue({ data: { ...answer, already: true }, error: null });
    expect(await (await post({ action: 'request', item: 'storage_pack_50', quantity: 1 })).json()).toMatchObject({ request_id: id, state: 'done', already: true });
  });

  it('cancels a subscription at period end through the database rule', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const res = await post({ action: 'cancel', id });
    expect(res.status).toBe(200);
    expect(state.rpc).toHaveBeenCalledWith('app_subscription_cancel', { p_id: id });
  });

  it('validates the action and input before touching the database', async () => {
    expect((await post({ action: 'other' })).status).toBe(400);
    expect((await post({ action: 'request', item: 'pitr', quantity: 0 })).status).toBe(400);
    expect((await post({ action: 'cancel', id: 'not-a-uuid' })).status).toBe(400);
    expect(state.rpc).not.toHaveBeenCalled();
    expect((await handler(new Request('https://app.invalid/api/billing/subscriptions'))).status).toBe(405);
  });
});
