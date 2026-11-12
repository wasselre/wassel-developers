import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));
import { hasGoogleAdsConnection, monthLabel, readGoogleTransparency } from './GoogleTransparency';
import type { Connection } from '@/lib/socialConnections';
import { supabase } from '@/lib/supabase';

describe('Google transparency screen data', () => {
  it('reads one inclusive month through the permission-enforced RPC', async () => {
    if (!supabase) throw new Error('The test client must exist.');
    vi.mocked(supabase.rpc).mockResolvedValue({ data: [{ customer_id: '1234567890', month: '2026-11', google_spend: '100.00', impressions: 1000, clicks: 25, currency: 'SAR' }], error: null } as never);
    await expect(readGoogleTransparency('2026-11')).resolves.toEqual([{ customerId: '1234567890', month: '2026-11', googleSpend: 100, wasselFee: 30, impressions: 1000, clicks: 25, currency: 'SAR' }]);
    expect(supabase.rpc).toHaveBeenCalledWith('app_google_ads_insights', { p_from: '2026-11-01', p_to: '2026-11-30' });
  });

  it('hides only when the connections list says the company has no live Google Ads account', async () => {
    const google = (health: Connection['health']) => ({ platform: 'google_ads', health } as Connection);
    await expect(hasGoogleAdsConnection(async () => [google('connected')])).resolves.toBe(true);
    await expect(hasGoogleAdsConnection(async () => [google('revoked')])).resolves.toBe(false);
    await expect(hasGoogleAdsConnection(async () => [])).resolves.toBe(false);
    await expect(hasGoogleAdsConnection(async () => { throw new Error('denied'); })).resolves.toBeNull();
  });

  it('writes the statement month as a month, with Latin digits', () => {
    expect(monthLabel('2026-11', false)).toBe('November 2026');
    expect(monthLabel('2026-11', true)).toContain('2026');
    expect(monthLabel('2026-11', true)).not.toMatch(/[٠-٩]/);
    expect(monthLabel('2026-11', true)).not.toContain('2026-11');
  });
});
