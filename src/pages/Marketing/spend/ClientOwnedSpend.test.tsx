import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(select: (state: { language: string }) => T) => select({ language: 'ar' }) }));
vi.mock('./GoogleTransparency', () => ({ default: () => null }));
vi.mock('./BudgetSection', () => ({ BudgetSection: () => null }));
// No browser here: the shared pop-ups and pickers ask for the screen's width.
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
import ClientOwnedSpend, { readClientOwnedSpend, type ClientOwnedRow } from './ClientOwnedSpend';
import { supabase } from '@/lib/supabase';

const row = (extra: Partial<ClientOwnedRow> = {}): ClientOwnedRow => ({
  campaign_ref: 'حملة الربيع', external_campaign_id: '120200000000001', card_spend: 1000, fee_charged: 270,
  fee_not_charged: 30, fee_owed_back: 0, fee_not_chargeable: 0, estimate: false, estimate_only: false, impressions: 100, clicks: 5, ...extra,
});

async function show(rows: ClientOwnedRow[], read: (from: string, to: string) => Promise<ClientOwnedRow[]> = async () => rows) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ClientOwnedSpend range={{ from: '2026-11-01', to: '2026-11-30' }} ar read={read} />); });
  return renderer;
}

describe('client-owned Meta spend on /m/spend (B23)', () => {
  it('is hidden when there is nothing (fee off, or migration not applied)', async () => {
    expect((await show([])).toJSON()).toBeNull();
    if (!supabase) throw new Error('mock');
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { code: 'PGRST202' } } as never);
    await expect(readClientOwnedSpend('2026-11-01', '2026-11-30')).resolves.toEqual([]);
    expect(supabase.rpc).toHaveBeenCalledWith('app_ad_client_fee_statement', { p_from: '2026-11-01', p_to: '2026-11-30' });
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { code: '57014' } } as never);
    await expect(readClientOwnedSpend('2026-11-01', '2026-11-30')).rejects.toThrow();
  });

  it('says it could not load, with a retry, on any other failure', async () => {
    vi.stubGlobal('window', globalThis);
    const read = vi.fn<(from: string, to: string) => Promise<ClientOwnedRow[]>>().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce([row()]);
    const r = await show([], read);
    expect(JSON.stringify(r.toJSON())).toContain('تعذر تحميل حملات حسابك في ميتا');
    vi.unstubAllGlobals();
  });

  it('keeps card-paid spend apart from what the wallet was charged, and says what is not yet charged', async () => {
    const json = JSON.stringify((await show([row()])).toJSON());
    expect(json).toContain('الإنفاق على حساب ميتا (تُحاسَب عليه بطاقتك)');
    expect(json).not.toContain('دُفع لميتا');
    expect(json).not.toContain('8E2F22');
    expect(json).toContain('خُصم من المحفظة');
    expect(json).toContain('1,000.00');
    expect(json).toContain('270.00');
    expect(json).toContain('رسوم وصل لم تُخصم بعد: ');
    expect(json).toContain('30.00');
    expect(json).not.toContain('(تقدير)');
  });

  it('labels a shadow-mode fee as an estimate and shows money owed back', async () => {
    const json = JSON.stringify((await show([row({ estimate: true, estimate_only: true, fee_not_charged: 0, fee_owed_back: 6, fee_not_chargeable: 4 })])).toJSON());
    expect(json).toContain('يُعاد إلى محفظتك تلقائياً');
    expect(json).toContain('رسوم لن تُخصم: ');
    expect(json).not.toContain('2F5634');
    expect(json).toContain('رسوم وصل (تقدير)');
    expect(json).toContain('فهذه الرسوم تقدير ولم يُخصم منها شيء');
    expect(json).toContain('مستحق لك بعد أن خفّضت ميتا الإنفاق: ');
    expect(json).not.toContain('رسوم وصل لم تُخصم بعد');
  });
});
