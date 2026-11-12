import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: null }));

import WhatsAppUsageCard from './WhatsAppUsageCard';

const month = {
  month: '2026-11-01',
  lines: [
    { line: 'Sales line', kind: 'official' as const, proxy_gb: 0, meta_marketing: 1200, meta_utility: 40, meta_authentication: 3, meta_service: 250 },
    { line: 'Rep line', kind: 'wassel' as const, proxy_gb: 2.46, meta_marketing: 0, meta_utility: 0, meta_authentication: 0, meta_service: 0 },
  ],
};

describe('WhatsApp use this month', () => {
  it('shows official messages by type and cloud-phone data against what is included, in English', () => {
    const out = renderToStaticMarkup(<WhatsAppUsageCard ar={false} includedGb={5} initial={month} />);
    expect(out).toContain('Marketing 1,200');
    expect(out).toContain('Replies 250');
    expect(out).toContain('Cloud-phone data 2.5 of 5 GB included');
  });

  it('uses Latin digits inside Arabic text', () => {
    const out = renderToStaticMarkup(<WhatsAppUsageCard ar includedGb={5} initial={month} />);
    expect(out).toContain('تسويقية <bdi>1,200</bdi>');
    expect(out).toContain('جيجابايت مشمولة');
    expect(out).not.toMatch(/[٠-٩]/);
  });

  it('says plainly when nothing is recorded, and offers a retry when loading fails', async () => {
    expect(renderToStaticMarkup(<WhatsAppUsageCard ar={false} includedGb={5} initial={{ month: '2026-11-01', lines: [] }} />)).toContain('No use recorded this month yet.');
    const load = vi.fn().mockRejectedValue(new Error('down'));
    let view!: ReturnType<typeof create>;
    await act(async () => { view = create(<WhatsAppUsageCard ar={false} includedGb={5} load={load} />); });
    expect(JSON.stringify(view.toJSON())).toContain('Use could not be loaded. Nothing changed.');
    expect(load).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-01$/));
    await act(async () => { view.unmount(); });
  });
});
