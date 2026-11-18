import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { tiktokAdsHttp } from './http.js';

const NOW = Date.parse('2026-11-17T09:00:00Z');
const createBody = {
  action: 'create_paused', campaign_id: '00000000-0000-4000-8000-000000000001', advertiser_id: '123456789', lifetime_budget: 150.25,
  start_date_time: '2026-11-20 09:00:00', end_date_time: '2026-11-30 18:00:00', location_id: '108411', identity_id: 'identity_synthetic',
  video_id: 'video_synthetic', ad_text: 'شقق جاهزة', call_to_action: 'BOOK_NOW', landing_page_url: 'https://example.com/homes',
};

function fixture() {
  const functions = {
    lifecycle:vi.fn(async()=>({state:'confirmed'})), billing:vi.fn(async()=>({accounts:[],protection:[]})),billingAction:vi.fn(async()=>({accounts:[],protection:[]})),
    view: vi.fn(async () => ({ campaigns: [] })), creative: vi.fn(async () => ({ identities: [], videos: [] })), connectStart: vi.fn(async () => 'https://business-api.tiktok.com/portal/auth?state=s'),
    create: vi.fn(async () => ({ state: 'confirmed', external_id: '1' })), sync: vi.fn(async () => ({ days: 1 })),
  };
  const authorize = vi.fn(async () => {});
  const verify = vi.fn(async () => ({ userId: 'verified-user', email: '' }));
  const database = vi.fn(() => ({}) as SupabaseClient);
  return {
    functions, authorize, verify, database,
    deps: { enabled: () => true, actions: vi.fn(() => functions), authorize, verify, module: vi.fn(async () => ({ ok: true as const })), database, caller: database, now: () => NOW },
  };
}
const post = (body: Record<string, unknown>) => new Request('https://app.invalid/api/tiktok-ads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('TikTok ads HTTP', () => {
  it('answers 503 before authentication or any action while off', async () => {
    const f = fixture();
    const response = await tiktokAdsHttp(post(createBody), { ...f.deps, enabled: () => false });
    expect(response.status).toBe(503);
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.database).not.toHaveBeenCalled();
  });

  it('checks the permission each action needs; lifecycle permissions are explicit', async () => {
    const cases: [Record<string, unknown>, unknown][] = [
      [createBody, [['marketing', 'campaigns.push']]],
      [{ action: 'sync', external_id: '1800000000000001' }, [['marketing', 'campaigns.view']]],
      [{ action: 'connect_start' }, [['marketing', 'marketing.connections_manage']]],
    ];
    for (const [body, needs] of cases) {
      const f = fixture();
      expect((await tiktokAdsHttp(post(body), f.deps)).status).toBe(200);
      expect(f.authorize).toHaveBeenCalledWith(expect.any(Request), needs);
    }
    for (const action of ['turn_on', 'enable', 'set_budget']) {
      const f = fixture();
      const response = await tiktokAdsHttp(post({ action, external_id: '1' }), f.deps);
      expect(response.status).toBe(400);
      expect(f.verify).not.toHaveBeenCalled();
    }
  });

  it('turns Riyadh wall time into UTC and passes only reviewed values', async () => {
    const f = fixture();
    await tiktokAdsHttp(post(createBody), f.deps);
    expect(f.functions.create).toHaveBeenCalledWith(expect.objectContaining({ start: '2026-11-20T06:00:00.000Z', end: '2026-11-30T15:00:00.000Z', location_id: '108411' }));
    const bad: Record<string, unknown>[] = [
      { ...createBody, lifetime_budget: 0 }, { ...createBody, lifetime_budget: 50.001 }, { ...createBody, location_id: '999' },
      { ...createBody, call_to_action: 'SHOP_NOW' }, { ...createBody, ad_text: 'x'.repeat(101) }, { ...createBody, ad_text: 'شقق 🏠' },
      { ...createBody, landing_page_url: 'http://example.com' }, { ...createBody, end_date_time: '2026-11-10 09:00:00' },
      { ...createBody, identity_type: 'CUSTOMIZED_USER' }, { ...createBody, operation_status: 'ENABLE' },
    ];
    for (const body of bad) {
      const g = fixture();
      expect((await tiktokAdsHttp(post(body), g.deps)).status).toBe(400);
      expect(g.functions.create).not.toHaveBeenCalled();
    }
  });

  it('returns the authorization URL from connect_start and refuses extra keys', async () => {
    const f = fixture();
    const response = await tiktokAdsHttp(post({ action: 'connect_start' }), f.deps);
    expect(await response.json()).toEqual({ url: 'https://business-api.tiktok.com/portal/auth?state=s' });
    expect((await tiktokAdsHttp(post({ action: 'connect_start', redirect: 'x' }), fixture().deps)).status).toBe(400);
  });

  it('serves the campaigns view and, for campaigns.push, the creative choices of one advertiser', async () => {
    const f = fixture();
    expect((await tiktokAdsHttp(new Request('https://app.invalid/api/tiktok-ads?view=campaigns'), f.deps)).status).toBe(200);
    const g = fixture();
    expect((await tiktokAdsHttp(new Request('https://app.invalid/api/tiktok-ads?view=creative&advertiser_id=123456789'), g.deps)).status).toBe(200);
    expect(g.authorize).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'campaigns.push']]);
    expect(g.functions.creative).toHaveBeenCalledWith('123456789');
    expect((await tiktokAdsHttp(new Request('https://app.invalid/api/tiktok-ads?view=creative'), fixture().deps)).status).toBe(400);
    expect((await tiktokAdsHttp(new Request('https://app.invalid/api/tiktok-ads?view=campaigns&advertiser_id=1'), fixture().deps)).status).toBe(400);
    const billing=fixture();
    expect((await tiktokAdsHttp(new Request('https://app.invalid/api/tiktok-ads?view=billing'), billing.deps)).status).toBe(200);
    expect(billing.authorize).toHaveBeenCalledWith(expect.any(Request),[['marketing','ads.billing_manage']]);
  });
});
