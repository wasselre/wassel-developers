import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { GoogleTransportRequest } from '../ads/adapters/google.js';
import {
  assertNoOtherCampaignsRunning, checkGoogleOutsideSpend, GoogleOutsideSpendError,
  outsideSpendQuery, outsideSpendWindow, pauseEnabledOutsideCampaigns, runningCampaignsQuery,
} from './outsideSpend.js';

const CUSTOMER = '1234567890';
const MANAGER = '9988776655';
const NOW = Date.parse('2026-11-17T09:00:00Z');

function fixture(options: { start?: string | null; insertError?: boolean; pauseStatus?: number; zeroCost?: boolean } = {}) {
  const inserted: Record<string, unknown>[] = [];
  const upsert = vi.fn(async (row: Record<string, unknown>) => {
    if (!options.insertError) inserted.push(row);
    return { error: options.insertError ? { message: 'documented fake insert failure' } : null };
  });
  const from = vi.fn((table: string) => {
    if (table === 'app_google_ads_outside_spend_events') return { upsert };
    const builder: Record<string, unknown> = {};
    builder.select = vi.fn(() => builder);
    builder.eq = vi.fn(() => builder);
    builder.not = vi.fn(() => builder);
    builder.maybeSingle = vi.fn(async () => ({
      data: table === 'app_google_ads_billing_links'
        ? { billing_start_date_time: options.start === undefined ? '2026-11-10 00:00:00' : options.start }
        : null,
      error: null,
    }));
    builder.then = (resolve: (value: unknown) => unknown) => resolve({
      data: table === 'app_ad_platform_objects' ? [{ external_id: '42' }] : [], error: null,
    });
    return builder;
  });
  const transport = vi.fn(async (request: GoogleTransportRequest) => {
    if (request.url.endsWith('/campaigns:mutate')) {
      return { status: options.pauseStatus ?? 200, body: options.pauseStatus ? { error: { message: 'documented fake refusal' } } : { results: [] } };
    }
    const query = String(request.body?.query ?? '');
    if (query === runningCampaignsQuery) return { status: 200, body: { results: [
      { campaign: { id: '99', name: 'Direct campaign', status: 'ENABLED' } },
      { campaign: { id: '42', name: 'Wassel campaign', status: 'ENABLED' } },
      ...(options.zeroCost ? [{ campaign: { id: '100', name: 'Zero-cost direct campaign', status: 'ENABLED' } }] : []),
    ] } };
    if (query === outsideSpendQuery('2026-11-10', '2026-11-17')) return { status: 200, body: { results: [
      { campaign: { id: '99', name: 'Direct campaign' }, segments: { date: '2026-11-10' }, metrics: { costMicros: '1000000' } },
      { campaign: { id: '99', name: 'Direct campaign' }, segments: { date: '2026-11-12' }, metrics: { costMicros: '2500000' } },
      { campaign: { id: '42', name: 'Wassel campaign' }, segments: { date: '2026-11-12' }, metrics: { costMicros: '9000000' } },
      ...(options.zeroCost ? [{ campaign: { id: '100', name: 'Zero-cost direct campaign' }, segments: { date: '2026-11-17' }, metrics: { costMicros: '0' } }] : []),
    ] } };
    return { status: 200, body: { results: [] } };
  });
  const resolveAccount = vi.fn(async (externalId: string) => ({ externalId, token: 'synthetic-client-token', mode: 'client_owned' as const }));
  const resolveManagerAccount = vi.fn(async (externalId: string) => ({
    externalId, token: 'synthetic-manager-token', managerId: MANAGER, mode: 'client_owned' as const, managerFallback: true,
  }));
  const permit = vi.fn(async () => true);
  return {
    db: { from } as unknown as SupabaseClient, inserted, upsert, transport, resolveAccount, resolveManagerAccount, permit,
    options: { transport, resolveAccount, resolveManagerAccount, permit, now: () => NOW },
  };
}

describe('Google account-wide outside-spend guard', () => {
  it('starts at the later of the Riyadh billing start and today minus 29 days', () => {
    expect(outsideSpendWindow(NOW, '2026-11-10 00:00:00')).toEqual({ from: '2026-11-10', to: '2026-11-17' });
    expect(outsideSpendWindow(NOW, '2026-10-01 00:00:00')).toEqual({ from: '2026-10-19', to: '2026-11-17' });
    expect(outsideSpendWindow(NOW, null)).toEqual({ from: '2026-10-19', to: '2026-11-17' });
    expect(outsideSpendQuery('2026-11-10', '2026-11-17')).toBe(
      "SELECT campaign.id, campaign.name, segments.date, metrics.cost_micros FROM campaign WHERE segments.date BETWEEN '2026-11-10' AND '2026-11-17'",
    );
  });

  it('refuses activation with campaign names, total cost and the date each spend window clears', async () => {
    const f = fixture();
    await expect(checkGoogleOutsideSpend(f.db, 'actor', CUSTOMER, 'refuse', f.options)).rejects.toMatchObject({
      status: 409, code: 'outside_spend', extra: {
        campaigns: [{ name: 'Direct campaign', cost_micros: '3500000', clears_on: '2026-12-12' }],
        window_from: '2026-11-10', window_to: '2026-11-17',
      },
    });
    expect(f.transport).toHaveBeenCalledOnce();
    expect(f.resolveManagerAccount).not.toHaveBeenCalled();
    expect(f.inserted).toEqual([]);
  });

  it('pauses outside campaigns with the manager token and login customer, then writes complete deduplicated audit rows', async () => {
    const f = fixture();
    await expect(checkGoogleOutsideSpend(f.db, 'actor', CUSTOMER, 'pause', f.options)).resolves.toEqual([
      expect.objectContaining({ campaign_name: 'Direct campaign', cost_micros: '3500000', clears_on: '2026-12-12', paused: true }),
    ]);
    const pause = f.transport.mock.calls.find(call => call[0].url.endsWith('/campaigns:mutate'))?.[0];
    expect(pause).toMatchObject({
      url: `https://googleads.googleapis.com/v26/customers/${CUSTOMER}/campaigns:mutate`,
      token: 'synthetic-manager-token', loginCustomerId: MANAGER,
      body: { operations: [{ update: { resourceName: `customers/${CUSTOMER}/campaigns/99`, status: 'PAUSED' }, updateMask: 'status' }] },
    });
    expect(f.inserted).toEqual([expect.objectContaining({
      customer_id: CUSTOMER, campaign_id: '99', campaign_name: 'Direct campaign', cost_micros: '3500000',
      window_from: '2026-11-10', window_to: '2026-11-17', clears_on: '2026-12-12', paused: true,
    })]);
    expect(f.upsert).toHaveBeenCalledWith(expect.any(Object), { onConflict: 'customer_id,campaign_id,window_to' });
  });

  it('pauses and logs every ENABLED outside campaign, including one with zero cost', async () => {
    const f = fixture({ zeroCost: true });
    await expect(pauseEnabledOutsideCampaigns(f.db, 'actor', CUSTOMER, f.options)).resolves.toEqual([
      expect.objectContaining({ campaign_id: '99', campaign_name: 'Direct campaign', cost_micros: '3500000', paused: true }),
      expect.objectContaining({ campaign_id: '100', campaign_name: 'Zero-cost direct campaign', cost_micros: '0', clears_on: '2026-11-17', paused: true }),
    ]);
    const pauses = f.transport.mock.calls.filter(call => call[0].url.endsWith('/campaigns:mutate'));
    expect(pauses.map(call => call[0].body)).toEqual(['99', '100'].map(id => ({
      operations: [{ update: { resourceName: `customers/${CUSTOMER}/campaigns/${id}`, status: 'PAUSED' }, updateMask: 'status' }],
    })));
    expect(f.inserted).toHaveLength(2);
  });

  it('uses the active manager account for a spend read when the client token is unavailable', async () => {
    const f = fixture();
    f.resolveAccount.mockRejectedValueOnce(new Error('documented fake revoked token'));
    await expect(checkGoogleOutsideSpend(f.db, 'actor', CUSTOMER, 'refuse', f.options)).rejects.toMatchObject({ code: 'outside_spend' });
    expect(f.resolveManagerAccount).toHaveBeenCalledOnce();
    expect(f.transport.mock.calls[0]?.[0]).toMatchObject({ token: 'synthetic-manager-token', loginCustomerId: MANAGER });
  });

  it('records an unconfirmed manager pause instead of claiming it succeeded', async () => {
    const f = fixture({ pauseStatus: 400 });
    await expect(checkGoogleOutsideSpend(f.db, 'actor', CUSTOMER, 'pause', f.options)).resolves.toEqual([
      expect.objectContaining({ paused: false, detail: expect.stringContaining('not confirmed') }),
    ]);
    expect(f.inserted[0]).toMatchObject({ paused: false });
  });

  it('fails closed when the outside-spend audit cannot be saved', async () => {
    const f = fixture({ insertError: true });
    await expect(checkGoogleOutsideSpend(f.db, 'actor', CUSTOMER, 'pause', f.options)).rejects.toMatchObject({
      status: 503, code: 'outside_spend_log_unavailable',
    });
  });

  it('does no provider work when the billing start is after today', async () => {
    const f = fixture({ start: '2026-11-18 00:00:00' });
    await expect(checkGoogleOutsideSpend(f.db, 'actor', CUSTOMER, 'refuse', f.options)).resolves.toEqual([]);
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('refuses billing setup with the names of enabled campaigns Wassel does not own', async () => {
    const f = fixture();
    await expect(assertNoOtherCampaignsRunning(f.db, 'actor', CUSTOMER, f.options)).rejects.toEqual(
      expect.objectContaining<Partial<GoogleOutsideSpendError>>({ status: 409, code: 'other_campaigns_running', extra: { campaigns: ['Direct campaign'] } }),
    );
    expect(f.transport.mock.calls[0]?.[0].body).toEqual({ query: runningCampaignsQuery });
    expect(f.transport.mock.calls.some(call => call[0].url.endsWith('/paymentsAccounts'))).toBe(false);
  });
});
