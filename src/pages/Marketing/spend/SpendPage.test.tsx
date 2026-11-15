import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(select: (state: { language: string }) => T) => select({ language: 'ar' }) }));
vi.mock('./GoogleTransparency', () => ({ default: () => null }));
vi.mock('./MetaAccountOverview', () => ({ default: () => null }));
vi.mock('./ClientOwnedSpend', () => ({ default: () => null }));
vi.mock('@/pages/Records/components/DateTimePicker', () => ({
  default: ({ value, onChange }: { value: string; onChange: (next: string) => void }) => <input data-picker aria-label="date" value={value} onChange={event => onChange(event.target.value)} />,
}));
import SpendPage, { daysRange, Money, readSpendStatement, spendMoney, validRange, WASSEL_AD_FEE_LABEL, WASSEL_AD_FEE_LABEL_EN } from './SpendPage';
import { supabase } from '@/lib/supabase';

const nodeText = (value: unknown): string => typeof value === 'string' || typeof value === 'number' ? String(value)
  : Array.isArray(value) ? value.map(nodeText).join('') : '';

describe('ad spend statement', () => {
  it('keeps platform spend and Wassel’s 30% fee distinct with Latin digits and no VAT', () => {
    expect(WASSEL_AD_FEE_LABEL).toBe('رسوم خدمة الإعلانات من وصل (30%)');
    expect(WASSEL_AD_FEE_LABEL_EN).toBe('Wassel advertising service fee (30%)');
    expect(spendMoney(1234.5, true)).toBe('1,234.50 ريال');
    expect(spendMoney(1234.5, false)).toBe('1,234.50 SAR');
    expect(spendMoney(1234.5, true)).not.toMatch(/[٠-٩]/);
  });

  it('isolates only the figure, so the unit follows the Arabic sentence', () => {
    const html = renderToStaticMarkup(<Money value={1234.5} ar />);
    expect(html).toBe('<span><bdi>1,234.50</bdi> ريال</span>');
    expect(html).not.toContain('dir="ltr"');
  });

  it('reads the permission-enforced statement RPC directly with an inclusive range', async () => {
    if (!supabase) throw new Error('The test Supabase client must exist.');
    vi.mocked(supabase.rpc).mockResolvedValue({ data: [], error: null } as never);
    await expect(readSpendStatement('2026-11-01', '2026-11-30')).resolves.toEqual([]);
    expect(supabase.rpc).toHaveBeenCalledWith('app_ad_spend_statement', { p_from: '2026-11-01', p_to: '2026-11-30' });
  });

  it('builds inclusive quick ranges and refuses a reversed one', () => {
    const now = Date.parse('2026-11-12T09:00:00Z');
    expect(daysRange(7, now)).toEqual({ from: '2026-11-06', to: '2026-11-12' });
    expect(validRange({ from: '2026-11-12', to: '2026-11-01' })).toBe(false);
    expect(validRange({ from: '2026-11-01', to: '2026-11-01' })).toBe(true);
  });

  it('loads a quick range the moment it is chosen and marks it pressed', async () => {
    if (!supabase) throw new Error('The test Supabase client must exist.');
    const rpc = vi.mocked(supabase.rpc);
    rpc.mockReset();
    rpc.mockResolvedValue({ data: [{ campaign_ref: 'C-1', platform: 'tiktok', external_campaign_id: null, platform_spend: 10, fee: 3, total: 13, impressions: 100, clicks: 5 }], error: null } as never);
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<MemoryRouter><SpendPage /></MemoryRouter>); });
    expect(rpc).toHaveBeenCalledTimes(1);
    const chip = (days: number) => renderer.root.findAllByType('button').find(node => nodeText(node.props.children).includes(`آخر ${days} يوماً`))!;
    expect(chip(30).props['aria-pressed']).toBe(true);
    expect(chip(7).props['aria-pressed']).toBe(false);
    await act(async () => { chip(7).props.onClick(); });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith('app_ad_spend_statement', { p_from: daysRange(7).from, p_to: daysRange(7).to });
    expect(chip(7).props['aria-pressed']).toBe(true);
    const json = JSON.stringify(renderer.toJSON());
    expect(json).toContain('تيك توك');
    expect(json).not.toContain('"tiktok"');
    expect(json).not.toContain('right-0');
    expect(renderer.root.findAllByType('button').filter(node => String(node.props.className ?? '').includes('primary'))).toHaveLength(0);
    // A reversed pick waits with its message instead of loading.
    const [from] = renderer.root.findAll(node => node.type === 'input' && node.props['data-picker']);
    await act(async () => { from!.props.onChange({ target: { value: '2099-01-01' } }); });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(renderer.toJSON())).toContain('اختر تاريخ بداية لا يتجاوز تاريخ النهاية.');
    await act(async () => { renderer.unmount(); });
  });
});
