import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(select: (state: { language: string }) => T) => select({ language: 'en' }) }));
vi.mock('@/lib/access/useAccess', () => ({ useCan: () => 'all' }));
import GoogleTransparency from './GoogleTransparency';
import type { Connection } from '@/lib/socialConnections';
import { supabase } from '@/lib/supabase';

const google = async () => [{ platform: 'google_ads', health: 'connected' } as Connection];

async function render(feePct: number | null | undefined): Promise<string> {
  if (!supabase) throw new Error('The test client must exist.');
  vi.mocked(supabase.rpc).mockResolvedValue({ data: [{ customer_id: '1234567890', month: '2026-11', google_spend: '200.00', impressions: 1000, clicks: 25, currency: 'SAR' }], error: null } as never);
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<GoogleTransparency loadConnections={google} feePct={feePct} />); });
  await act(async () => { await Promise.resolve(); });
  const json = JSON.stringify(renderer.toJSON());
  await act(async () => { renderer.unmount(); });
  return json;
}

describe('Google statement fee', () => {
  it('names no fee while the fee is off, zero or unknown', async () => {
    for (const fee of [0, null, undefined]) {
      const json = await render(fee);
      expect(json).toContain('200.00');
      expect(json).not.toContain('service fee');
      expect(json).not.toContain('30%');
    }
  });

  it('names the real fee setting and computes the fee at it', async () => {
    const json = await render(12.5);
    expect(json).toContain('Wassel service fee (12.5%)');
    expect(json).toContain('25.00');
    expect(json).not.toContain('30%');
  });
});
