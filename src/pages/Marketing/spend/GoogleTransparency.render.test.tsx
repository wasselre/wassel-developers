import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(select: (state: { language: string }) => T) => select({ language: 'en' }) }));
vi.mock('@/lib/access/useAccess', () => ({ useCan: () => 'all' }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
import { CompactFilter } from '../MarketingFilterRow';
import GoogleTransparency from './GoogleTransparency';
import type { Connection } from '@/lib/socialConnections';
import { supabase } from '@/lib/supabase';

const google = async () => [{ platform: 'google_ads', health: 'connected' } as Connection];

async function render(): Promise<string> {
  if (!supabase) throw new Error('The test client must exist.');
  vi.mocked(supabase.rpc).mockResolvedValue({ data: [{ customer_id: '1234567890', month: '2026-11', google_spend: '200.00', impressions: 1000, clicks: 25, currency: 'SAR' }], error: null } as never);
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<GoogleTransparency loadConnections={google} />); });
  await act(async () => { await Promise.resolve(); });
  const json = JSON.stringify(renderer.toJSON());
  await act(async () => { renderer.unmount(); });
  return json;
}

describe('Google statement', () => {
  it('shows actual Google cost only, with no Wassel fee line or wording', async () => {
    const json = await render();
    expect(json).toContain('200.00');
    expect(json).toContain('Actual Google cost');
    expect(json).not.toMatch(/fee/i);
    expect(json).not.toContain('60.00');
    expect(json).not.toContain('%');
  });

  it('offers the same six months in one compact choice and reads the month that is chosen', async () => {
    if (!supabase) throw new Error('The test client must exist.');
    vi.mocked(supabase.rpc).mockResolvedValue({ data: [], error: null } as never);
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<GoogleTransparency loadConnections={google} />); });
    const now = new Date();
    const month = (back: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
    const { filter } = renderer.root.findByType(CompactFilter).props;
    expect(filter.value).toBe(month(0));
    expect(filter.options.map((option: { value: string }) => option.value)).toEqual([0, 1, 2, 3, 4, 5].map(month));
    await act(async () => { filter.onChange(month(3)); });
    expect(supabase.rpc).toHaveBeenLastCalledWith('app_google_ads_insights', expect.objectContaining({ p_from: `${month(3)}-01` }));
    expect(JSON.stringify(renderer.toJSON())).toContain('No Google cost is recorded for this month.');
    await act(async () => { renderer.unmount(); });
  });
});
