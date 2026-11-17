import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError } from '../auth.js';
import { feeNoticeHttp } from './http.js';

const VERSION = '2026-11-17';

function fixture() {
  let accepted = false;
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => {
    if (name === 'app_ads_fee_notice_state') {
      return {
        maybeSingle: async () => ({
          data: {
            fee_pct: 30,
            accepted,
            accepted_at: accepted ? '2026-11-16T10:00:00Z' : null,
            accepted_by_name: accepted ? 'Accepted Person' : null,
          },
          error: null,
        }),
      };
    }
    if (name === 'app_ads_fee_notice_accept') {
      expect(args).toEqual({ p_route: 'google_ads', p_version: VERSION, p_fee_pct: 30, p_user: 'verified-user' });
      accepted = true;
      return Promise.resolve({ data: null, error: null });
    }
    throw new Error(`Unexpected RPC ${name}`);
  });
  const db = { rpc } as unknown as SupabaseClient;
  const authorize = vi.fn(async () => {});
  const database = vi.fn(() => db);
  const verify = vi.fn(async () => ({ userId: 'verified-user', email: '' }));
  const module = vi.fn(async () => ({ ok: true as const }));
  return { rpc, authorize, database, verify, module, dependencies: { enabled: () => true, authorize, database, verify, module } };
}

const get = () => new Request('https://app.invalid/api/ads-fee-notice?route=google_ads');
const post = (body: Record<string, unknown> = { route: 'google_ads', version: VERSION, fee_pct: 30 }) => new Request('https://app.invalid/api/ads-fee-notice', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

describe('ads fee notice HTTP', () => {
  it('is closed before authentication or database work while its switch is off', async () => {
    const f = fixture();
    const response = await feeNoticeHttp(get(), { ...f.dependencies, enabled: () => false });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'fee_notice_disabled' });
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.database).not.toHaveBeenCalled();
  });

  it('reads the live fee with either view permission', async () => {
    const f = fixture();
    const response = await feeNoticeHttp(get(), f.dependencies);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      route: 'google_ads', version: VERSION, fee_pct: 30, terms_url: 'https://wassel.re/terms',
      accepted: false, accepted_at: null, accepted_by_name: null,
    });
    expect(f.authorize).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'campaigns.view'], ['marketing', 'ads.fee_notice_accept'], ['marketing', 'ads.spend_view']]);
  });

  it('lets a spend-only role read the fee but not accept it', async () => {
    const f = fixture();
    // The role holds only ads.spend_view: a check passes only when that key is among the accepted ones.
    const authorize = vi.fn(async (_req: Request, needs: [string, string][]) => {
      if (!needs.some(([, key]) => key === 'ads.spend_view')) throw new AuthError(403, 'Workspace permission required.');
    });
    expect((await feeNoticeHttp(get(), { ...f.dependencies, authorize })).status).toBe(200);
    expect((await feeNoticeHttp(post(), { ...f.dependencies, authorize })).status).toBe(403);
    expect(f.rpc).not.toHaveBeenCalledWith('app_ads_fee_notice_accept', expect.anything());
  });

  it('accepts only the current version and fee as the verified user', async () => {
    const f = fixture();
    const response = await feeNoticeHttp(post(), f.dependencies);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ accepted: true, accepted_by_name: 'Accepted Person' });
    expect(f.authorize).toHaveBeenCalledWith(expect.any(Request), [['marketing', 'ads.fee_notice_accept']]);
    expect(f.rpc).toHaveBeenCalledWith('app_ads_fee_notice_accept', {
      p_route: 'google_ads', p_version: VERSION, p_fee_pct: 30, p_user: 'verified-user',
    });
  });

  it.each([{ route: 'google_ads', version: 'stale', fee_pct: 30 }, { route: 'google_ads', version: VERSION, fee_pct: 31 }])(
    'refuses a stale acceptance without writing: %o', async body => {
      const f = fixture();
      const response = await feeNoticeHttp(post(body), f.dependencies);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'fee_changed' });
      expect(f.rpc).toHaveBeenCalledTimes(1);
      expect(f.rpc).toHaveBeenCalledWith('app_ads_fee_notice_state', { p_route: 'google_ads', p_version: VERSION });
    },
  );

  it.each(['GET', 'POST'])('refuses a caller without the paid_ads module before database work (%s)', async method => {
    const f = fixture();
    const module = vi.fn(async () => ({ ok: false as const, status: 403 as const, code: 'MODULE_NOT_IN_PLAN' as const }));
    const response = await feeNoticeHttp(method === 'GET' ? get() : post(), { ...f.dependencies, module });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "This connection needs a module that is not in this company's plan.", code: 'MODULE_NOT_IN_PLAN' });
    expect(f.verify).toHaveBeenCalledOnce();
    expect(f.authorize).toHaveBeenCalledOnce();
    expect(f.database).not.toHaveBeenCalled();
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it.each(['GET', 'POST'])('refuses a caller without its permission (%s)', async method => {
    const f = fixture();
    const authorize = vi.fn(async () => { throw new AuthError(403, 'Workspace permission required.'); });
    const response = await feeNoticeHttp(method === 'GET' ? get() : post(), { ...f.dependencies, authorize });
    expect(response.status).toBe(403);
    expect(f.database).not.toHaveBeenCalled();
  });

  it('offers the LinkedIn route only while LinkedIn campaigns are on', async () => {
    const f = fixture();
    const off = await feeNoticeHttp(new Request('https://app.invalid/api/ads-fee-notice?route=linkedin'), { ...f.dependencies, linkedin: () => false });
    expect(off.status).toBe(400);
    const on = await feeNoticeHttp(new Request('https://app.invalid/api/ads-fee-notice?route=linkedin'), { ...f.dependencies, linkedin: () => true });
    expect(on.status).toBe(200);
    expect(await on.json()).toMatchObject({ route: 'linkedin', fee_pct: 30 });
    expect(f.rpc).toHaveBeenCalledWith('app_ads_fee_notice_state', { p_route: 'linkedin', p_version: VERSION });
  });

  it('keeps the route list closed to unselected platforms and rejects extra keys', async () => {
    const f = fixture();
    const wrongRoute = await feeNoticeHttp(new Request('https://app.invalid/api/ads-fee-notice?route=linkedin'), f.dependencies);
    const extra = await feeNoticeHttp(post({ route: 'google_ads', version: VERSION, fee_pct: 30, accepted_by: 'forged' }), f.dependencies);
    expect(wrongRoute.status).toBe(400);
    expect(extra.status).toBe(400);
    expect(f.database).not.toHaveBeenCalled();
  });
});
