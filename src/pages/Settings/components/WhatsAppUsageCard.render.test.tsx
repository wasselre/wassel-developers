import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: null }));

import WhatsAppUsageCard from './WhatsAppUsageCard';

// The ⓘ beside the card's title reads the screen width; here the screen is a computer.
vi.stubGlobal('window', { ...globalThis, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });

const month = {
  month: '2026-11-01',
  lines: [
    { line: 'app_sales_official', label_en: 'Sales line', label_ar: 'خط المبيعات', phone: '+966555000111', kind: 'official' as const, proxy_gb: 0, meta_marketing: 1200, meta_utility: 40, meta_authentication: 3, meta_service: 250 },
    { line: 'app_rep_ahmed', label_en: 'Rep line', label_ar: 'خط المندوب', phone: null, kind: 'wassel' as const, proxy_gb: 2.46, meta_marketing: 0, meta_utility: 0, meta_authentication: 0, meta_service: 0 },
  ],
};

describe('WhatsApp use this month', () => {
  it('shows official messages by type and cloud-phone data against what is included, in English', () => {
    const out = renderToStaticMarkup(<WhatsAppUsageCard ar={false} includedGb={5} initial={month} />);
    expect(out).toContain('Marketing 1,200');
    expect(out).toContain('Replies 250');
    expect(out).toContain('Cloud-phone data 2.5 of 5 GB included');
    expect(out).toContain('Sales line');
    expect(out).toContain('055 500 0111');
    expect(out).not.toContain('app_sales_official');
    expect(out).not.toContain('app_rep_ahmed');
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

const wasselMonth = (gb: number) => ({ month: '2026-11-01', lines: [{ line: 'app_line_1', phone: '+966555000111', kind: 'wassel' as const, proxy_gb: gb, meta_marketing: null, meta_utility: null, meta_authentication: null, meta_service: null }] });

describe('WhatsApp usage card: included data per line', () => {
  it('uses the number’s own included data and warns at 80% and 100%, with no charge and no slowing', () => {
    const own = (phone: string | null | undefined) => (phone === '+966555000111' ? 10 : undefined);
    expect(renderToStaticMarkup(<WhatsAppUsageCard ar={false} includedGb={5} includedFor={own} initial={wasselMonth(4)} />)).toContain('4.0 of 10 GB included for this line');
    expect(renderToStaticMarkup(<WhatsAppUsageCard ar={false} includedGb={5} includedFor={own} initial={wasselMonth(4)} />)).not.toContain('Going over');
    const near = renderToStaticMarkup(<WhatsAppUsageCard ar={false} includedGb={5} includedFor={own} initial={wasselMonth(8.5)} />);
    expect(near).toContain('This line has used 85% of its included data this month. Going over costs nothing extra and does not slow it.');
    const over = renderToStaticMarkup(<WhatsAppUsageCard ar includedGb={5} initial={wasselMonth(6)} />);
    expect(over).toContain('استخدم هذا الخط كل البيانات المشمولة هذا الشهر (120٪). لا رسوم إضافية ولا إبطاء.');
  });
});
