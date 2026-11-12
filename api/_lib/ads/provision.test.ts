import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthError } from '../auth.js';
import { provisionAdsAccount, type ProvisionDependencies } from './provision.js';
import { planAdsAccount } from './provisionCore.mjs';

function dependencies(overrides: Partial<ProvisionDependencies> = {}): ProvisionDependencies {
  return {
    client: {} as ProvisionDependencies['client'],
    verify: vi.fn(async () => ({ userId: 'user', email: '' })),
    authorize: vi.fn(async () => {}),
    plan: vi.fn(async ({ platform }) => planAdsAccount({ slug: 'current-company', platform, rows: [] })),
    ...overrides,
  };
}

const request = (body: unknown) => new Request('https://app.invalid/api/ads/provision', {
  method: 'POST', headers: { Authorization: 'Bearer fake-user-jwt', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

afterEach(() => vi.unstubAllEnvs());

describe('in-app ads account provisioning', () => {
  it('verifies the user and enforces the existing connections permission before reading the registry', async () => {
    const deps = dependencies({ authorize: vi.fn(async () => { throw new AuthError(403, 'Workspace permission required.'); }) });
    const response = await provisionAdsAccount(request({ platform: 'meta' }), deps);
    expect(response.status).toBe(403);
    expect(deps.verify).toHaveBeenCalledOnce();
    expect(deps.authorize).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'marketing.connections_manage']]);
    expect(deps.plan).not.toHaveBeenCalled();
  });

  it('rejects invalid platforms without planning', async () => {
    const deps = dependencies();
    const response = await provisionAdsAccount(request({ platform: 'not-a-platform' }), deps);
    expect(response.status).toBe(400);
    expect((await provisionAdsAccount(request(null), deps)).status).toBe(400);
    expect(deps.plan).not.toHaveBeenCalled();
  });

  it('returns the shared dry-run plan', async () => {
    const deps = dependencies();
    const response = await provisionAdsAccount(request({ platform: 'meta' }), deps);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.plan.mode).toBe('dry-run');
    expect(body.plan.execute).toBe(false);
    expect(body.plan.providerOperations.map((item: { key: string }) => item.key)).toContain('meta.child_business');
    expect(deps.plan).toHaveBeenCalledWith(expect.objectContaining({ platform: 'meta', action: 'plan' }));
  });

  it('refuses disabled execution without calling a provider', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const deps = dependencies({ platformEnabled: () => false });
    vi.stubEnv('APP_CONNECT_ENABLED', 'false');
    const response = await provisionAdsAccount(request({ platform: 'meta', execute: true }), deps);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Ads account provisioning is disabled for this platform.' });
    expect(deps.plan).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not execute even if the platform switch and runtime opt-in are on', async () => {
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    vi.stubEnv('ADS_ACCOUNTS_EXECUTE', 'yes');
    const deps = dependencies({ platformEnabled: () => true });
    const response = await provisionAdsAccount(request({ platform: 'meta', execute: true }), deps);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'owner approval required: Phase 0 approvals not in place' });
    expect(deps.plan).not.toHaveBeenCalled();
  });
});
