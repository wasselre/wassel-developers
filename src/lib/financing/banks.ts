/**
 * Financing calculator banks: the rate table (bankRates.ts) and its live loader from `financing_banks`.
 */
import { supabase } from '@/lib/supabase';
import { DEFAULT_BANKS, type FinancingBank } from './bankRates';

export * from './bankRates';

interface BankRow {
  slug: string;
  name_ar: string;
  name_en: string;
  rates: Record<string, number> | null;
  sort_order: number;
}

/**
 * Live rates from `financing_banks`, falling back to DEFAULT_BANKS when
 * Supabase is unconfigured, the query fails, or the table is empty. The
 * fallback is reported via console.error (never silently) per the
 * silent-failures rule; an empty table is a legitimate state, not an error.
 */
export async function loadBanks(): Promise<FinancingBank[]> {
  if (!supabase) return DEFAULT_BANKS;
  const { data, error } = await supabase
    .from('financing_banks')
    .select('slug,name_ar,name_en,rates,sort_order')
    .eq('is_active', true)
    .order('sort_order');
  if (error) {
    console.error('[financing] financing_banks read failed; using built-in defaults', error);
    return DEFAULT_BANKS;
  }
  if (!data || data.length === 0) return DEFAULT_BANKS;
  return (data as BankRow[]).map((r) => ({
    slug: r.slug,
    name_ar: r.name_ar,
    name_en: r.name_en,
    sort_order: r.sort_order,
    rates: Object.fromEntries(Object.entries(r.rates ?? {}).map(([y, v]) => [Number(y), Number(v)])),
  }));
}
