import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));
import { readSpendStatement, spendMoney, WASSEL_AD_FEE_LABEL } from './SpendPage';
import { supabase } from '@/lib/supabase';

describe('ad spend statement', () => {
  it('keeps platform spend and Wassel’s 30% fee distinct with Latin digits and no VAT', () => {
    expect(WASSEL_AD_FEE_LABEL).toBe('رسوم خدمة الإعلانات من وصل (30%)');
    expect(spendMoney(1234.5, true)).toBe('1,234.50 ريال');
    expect(spendMoney(1234.5, false)).toBe('1,234.50 SAR');
    expect(spendMoney(1234.5, true)).not.toMatch(/[٠-٩]/);
  });

  it('reads the permission-enforced statement RPC directly with an inclusive range', async () => {
    if (!supabase) throw new Error('The test Supabase client must exist.');
    vi.mocked(supabase.rpc).mockResolvedValue({ data: [], error: null } as never);
    await expect(readSpendStatement('2026-11-01', '2026-11-30')).resolves.toEqual([]);
    expect(supabase.rpc).toHaveBeenCalledWith('app_ad_spend_statement', { p_from: '2026-11-01', p_to: '2026-11-30' });
  });
});
