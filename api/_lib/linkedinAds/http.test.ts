import { describe, expect, it, vi } from 'vitest';
import { createInput, linkedinAdsHttp, postUrn } from './http.js';

const NOW = Date.parse('2026-11-17T12:00:00Z');

function deps(overrides: Record<string, unknown> = {}) {
  const actions = {
    campaigns: vi.fn(async () => ({ campaigns: [] })), accounts: vi.fn(async () => ({ accounts: [] })), billingView: vi.fn(async () => ({ enabled: true })),
    locations: vi.fn(async () => ({ locations: [] })), choose: vi.fn(async () => ({})), billingCheck: vi.fn(async () => ({})), billingStop: vi.fn(async () => ({})),
    create: vi.fn(async () => ({ state: 'confirmed' })), activate: vi.fn(async () => ({})), pause: vi.fn(async () => ({})), end: vi.fn(async () => ({})),
    recheck: vi.fn(async () => ({})), sync: vi.fn(async () => ({})),
  };
  const value = {
    enabled: () => true, guide: () => true,
    verify: vi.fn(async () => ({ userId: 'user-1' })),
    authorize: vi.fn(async () => undefined),
    module: vi.fn(async () => ({ ok: true as const })),
    database: vi.fn(() => ({}) as never), caller: vi.fn(() => ({}) as never),
    actions: vi.fn(() => actions), now: () => NOW,
    ...overrides,
  };
  return { value, actions };
}

const post = (body: unknown) => new Request('https://app.invalid/api/linkedin-ads', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('/api/linkedin-ads', () => {
  it('switch off: 503 before sign-in, permission, module or database', async () => {
    const d = deps({ enabled: () => false });
    const response = await linkedinAdsHttp(new Request('https://app.invalid/api/linkedin-ads?view=campaigns'), d.value as never);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'linkedin_campaigns_disabled' });
    expect(d.value.verify).not.toHaveBeenCalled();
  });

  it('guide off: the account choice still works with campaigns on; the billing-admin read says only that it is off; its writes answer 503', async () => {
    const d = deps({ guide: () => false });
    const accounts = await linkedinAdsHttp(new Request('https://app.invalid/api/linkedin-ads?view=accounts'), { ...d.value, verify: vi.fn(async () => ({ userId: 'u' })) } as never);
    expect(accounts.status).toBe(200);
    expect(await accounts.json()).toEqual({ accounts: [] });
    for (const view of ['billing_admin']) {
      const response = await linkedinAdsHttp(new Request(`https://app.invalid/api/linkedin-ads?view=${view}`), d.value as never);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ enabled: false });
    }
    for (const request of [post({ action: 'billing_admin_check' }), post({ action: 'billing_stop' })]) {
      expect((await linkedinAdsHttp(request, d.value as never)).status).toBe(503);
    }
    expect(d.value.verify).not.toHaveBeenCalled();
  });

  it('checks the action’s own permission', async () => {
    const d = deps();
    await linkedinAdsHttp(post({ action: 'activate', external_id: '360035215' }), d.value as never);
    expect(d.value.authorize).toHaveBeenLastCalledWith(expect.anything(), [['marketing', 'campaigns.activate']]);
    await linkedinAdsHttp(post({ action: 'billing_stop' }), d.value as never);
    expect(d.value.authorize).toHaveBeenLastCalledWith(expect.anything(), [['marketing', 'ads.linkedin_billing_admin']]);
    await linkedinAdsHttp(new Request('https://app.invalid/api/linkedin-ads?view=accounts'), d.value as never);
    expect(d.value.authorize).toHaveBeenLastCalledWith(expect.anything(), [['marketing', 'marketing.connections_manage']]);
  });

  it('refuses unknown actions, extra keys and query strings', async () => {
    const d = deps();
    for (const request of [
      post({ action: 'delete' }),
      post({ action: 'pause', external_id: '1', extra: true }),
      post({ action: 'pause', external_id: 'urn:li:sponsoredCampaign:1' }),
      new Request('https://app.invalid/api/linkedin-ads?view=campaigns&x=1'),
      new Request('https://app.invalid/api/linkedin-ads?view=locations&query=a'),
    ]) expect((await linkedinAdsHttp(request, d.value as never)).status).toBe(400);
  });

  it('module refusal is returned before any action', async () => {
    const d = deps({ module: vi.fn(async () => ({ ok: false, status: 403, code: 'MODULE_NOT_IN_PLAN' })) });
    const response = await linkedinAdsHttp(new Request('https://app.invalid/api/linkedin-ads?view=campaigns'), d.value as never);
    expect(response.status).toBe(403);
    expect(d.value.actions).not.toHaveBeenCalled();
  });
});

describe('create input', () => {
  const valid = {
    action: 'create_paused', campaign_id: '00000000-0000-4000-8000-000000000001', lifetime_budget: 1500.5,
    start_ms: NOW + 3_600_000, end_ms: NOW + 30 * 86_400_000, locale: 'ar', location_urns: ['urn:li:geo:103644278'],
    post_urn: 'https://www.linkedin.com/feed/update/urn:li:share:6778045555198214144/',
  };

  it('accepts a post link or URN and returns the URN', () => {
    expect(createInput({ ...valid }, NOW).post_urn).toBe('urn:li:share:6778045555198214144');
    expect(postUrn('urn:li:ugcPost:6778045555198214144')).toBe('urn:li:ugcPost:6778045555198214144');
    expect(() => postUrn('https://evil.test/feed/update/urn:li:share:1')).toThrow();
    expect(() => postUrn('urn:li:organization:1')).toThrow();
  });

  it('refuses invalid budgets, schedules, languages and locations', () => {
    for (const change of [
      { lifetime_budget: 0 }, { lifetime_budget: 10.123 }, { end_ms: NOW }, { start_ms: NOW - 3 * 86_400_000 },
      { end_ms: NOW + 400 * 86_400_000 }, { locale: 'fr' }, { location_urns: [] }, { location_urns: ['urn:li:country:sa'] },
      { location_urns: ['urn:li:geo:1', 'urn:li:geo:1'] },
    ]) expect(() => createInput({ ...valid, ...change }, NOW), JSON.stringify(change)).toThrow();
  });
});
