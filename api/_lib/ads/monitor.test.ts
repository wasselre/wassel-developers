import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adsMonitorHttp, runAdsMonitor } from './monitor.js';
import { requireFreshProtection } from './protection.js';

const targets = [
  { platform: 'google_ads', account_id: '123', stopped: false },
  { platform: 'linkedin', account_id: '456', stopped: true },
];
function database(options: { claim?: boolean; ready?: boolean; finish?: boolean } = {}) {
  const rpc = vi.fn(async (name: string) => ({ data: name === 'app_ads_monitor_targets' ? targets
    : name === 'app_ads_monitor_ready' ? options.ready ?? false
      : name === 'app_ads_monitor_claim' ? options.claim ?? true : options.finish ?? true, error: null }));
  return { db: { rpc } as unknown as SupabaseClient, rpc };
}
const enabled = () => true;
const secret = 'synthetic-monitor-secret-12345678901234567890';
const request = (authorization = `Bearer ${secret}`, method = 'POST', query = '') => new Request(`https://example.com/api/cron/ads${query}`, { method, headers: { authorization } });

describe('scheduled spending protection', () => {
  it('does no work while the capability is off', async () => {
    const { db, rpc } = database();
    expect(await runAdsMonitor(db, { enabled: () => false })).toMatchObject({ skipped: 'disabled' });
    expect(rpc).not.toHaveBeenCalled();
  });
  it('visits payer accounts even when no campaign hold was supplied', async () => {
    const { db, rpc } = database();
    const checkAccount = vi.fn(async () => undefined);
    expect(await runAdsMonitor(db, { enabled, checkAccount })).toEqual({ checked: 2, failed: 0 });
    expect(checkAccount.mock.calls.map(call => call[1])).toEqual(targets);
    expect(rpc.mock.calls.filter(call => call[0] === 'app_ads_monitor_finish')).toHaveLength(2);
  });
  it('isolates an account failure and records a safe failure code before continuing', async () => {
    const { db, rpc } = database();
    const checkAccount = vi.fn(async (_db, target) => { if (target.account_id === '123') throw new Error('sensitive provider body token=private'); });
    expect(await runAdsMonitor(db, { enabled, checkAccount })).toEqual({ checked: 1, failed: 1 });
    expect(rpc).toHaveBeenCalledWith('app_ads_monitor_finish', expect.objectContaining({ p_platform: 'google_ads', p_error: 'account_check_failed' }));
    expect(rpc).toHaveBeenCalledWith('app_ads_monitor_finish', expect.objectContaining({ p_platform: 'linkedin', p_error: null }));
  });
  it('does not persist an arbitrary provider secret that looks like a lowercase error identifier', async () => {
    const {db,rpc}=database();
    await runAdsMonitor(db,{enabled,checkAccount:async()=>{throw new Error('syntheticsecretvalue');}});
    expect(rpc.mock.calls.filter(call=>call[0]==='app_ads_monitor_finish').every(call=>(call[1] as {p_error:string}).p_error==='account_check_failed')).toBe(true);
  });
  it('does not check or complete a lease owned by another worker', async () => {
    const { db, rpc } = database({ claim: false });
    const checkAccount = vi.fn();
    expect(await runAdsMonitor(db, { enabled, checkAccount })).toEqual({ checked: 0, failed: 0 });
    expect(checkAccount).not.toHaveBeenCalled();
    expect(rpc.mock.calls.some(call => call[0] === 'app_ads_monitor_finish')).toBe(false);
  });
  it('does not mark an aborted provider pass healthy or begin another account', async () => {
    const { db, rpc } = database();
    const controller = new AbortController();
    const checkAccount = vi.fn(async () => { controller.abort(); });
    expect(await runAdsMonitor(db, { enabled, checkAccount, signal: controller.signal })).toEqual({ checked: 0, failed: 1 });
    expect(checkAccount).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('app_ads_monitor_finish', expect.objectContaining({ p_error: 'account_check_failed' }));
  });
  it('fails the tick when completing its lease cannot be confirmed', async () => {
    const { db } = database({ finish: false });
    await expect(runAdsMonitor(db, { enabled, checkAccount: async () => undefined })).rejects.toThrow('monitor_lease_lost');
  });
  it('requires the global switch plus an account-specific fresh successful check', async () => {
    const { db, rpc } = database({ ready: true });
    await expect(requireFreshProtection(db, 'google_ads', '123', () => false)).rejects.toMatchObject({ code: 'spending_protection_unavailable' });
    expect(rpc).not.toHaveBeenCalled();
    await expect(requireFreshProtection(db, 'google_ads', '123', enabled)).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledWith('app_ads_monitor_ready', { p_platform: 'google_ads', p_account: '123' });
    await expect(requireFreshProtection(database().db, 'linkedin', '456', enabled)).rejects.toMatchObject({ code: 'spending_protection_unavailable' });
  });
});

describe('monitor cron boundary', () => {
  it('rejects disabled/unbound capability before database or module access', async () => {
    const module = vi.fn(), database = vi.fn();
    expect((await adsMonitorHttp(request(), { enabled: () => false, module, database })).status).toBe(503);
    expect((await adsMonitorHttp(request(), { enabled, bound: () => false, module, database })).status).toBe(503);
    expect(module).not.toHaveBeenCalled(); expect(database).not.toHaveBeenCalled();
  });
  it('requires exact task, POST and a configured constant-time bearer credential', async () => {
    const module = vi.fn(), database = vi.fn();
    const options = { enabled, bound: enabled, secret: () => secret, module, database };
    expect((await adsMonitorHttp(request('Bearer wrong'), options)).status).toBe(401);
    expect((await adsMonitorHttp(request(undefined, 'GET'), options)).status).toBe(400);
    expect((await adsMonitorHttp(request(undefined, 'POST', '?extra=1'), options)).status).toBe(400);
    expect((await adsMonitorHttp(request(), { ...options, secret: () => 'short' })).status).toBe(401);
    expect(module).not.toHaveBeenCalled(); expect(database).not.toHaveBeenCalled();
  });
  it('uses the paid-ads entitlement independently of social publishing', async () => {
    const { db } = database();
    const module = vi.fn(async () => ({ ok: true as const }));
    const response = await adsMonitorHttp(request(), { enabled, bound: enabled, secret: () => secret, module,
      database: () => db, checkAccount: async () => undefined });
    expect(module).toHaveBeenCalledWith('paid_ads');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ checked: 2, failed: 0 });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
});
