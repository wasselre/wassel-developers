import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));
import { readGoogleTransparency } from './GoogleTransparency';
import { supabase } from '@/lib/supabase';

describe('Google transparency screen data', () => {
  it('reads one inclusive month through the permission-enforced RPC', async () => {
    if (!supabase) throw new Error('The test client must exist.');
    vi.mocked(supabase.rpc).mockResolvedValue({ data: [{ customer_id: '1234567890', month: '2026-11', google_spend: '100.00', impressions: 1000, clicks: 25, currency: 'SAR' }], error: null } as never);
    await expect(readGoogleTransparency('2026-11')).resolves.toEqual([{ customerId: '1234567890', month: '2026-11', googleSpend: 100, wasselFee: 30, impressions: 1000, clicks: 25, currency: 'SAR' }]);
    expect(supabase.rpc).toHaveBeenCalledWith('app_google_ads_insights', { p_from: '2026-11-01', p_to: '2026-11-30' });
  });
});
