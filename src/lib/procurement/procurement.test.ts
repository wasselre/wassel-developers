import { describe, expect, it } from 'vitest';
import { PROCUREMENT_PAGE_GRANTS } from './pageGrants';
import { PROCUREMENT_CUSTOM_PAGES } from './navigation';
import { PROCUREMENT_SECTIONS } from '@/pages/Procurement/sections';
import { tradeOf, type ProcOrder } from './api';
import { BLOCKERS, PROC_ERRORS, changeArrow, procError, procSar, word } from './labels';
import { orderSheetHtml, pageBreaks } from './orderDocument';

describe('procurement words', () => {
  it('words every refusal and blocker in Arabic and English', () => {
    for (const [code, [ar, en]] of Object.entries({ ...PROC_ERRORS, ...BLOCKERS })) {
      expect(ar, code).toMatch(/[؀-ۿ]/);
      expect(en, code).toMatch(/[A-Za-z]/);
    }
  });

  it('names each blocker of an order that cannot be issued', () => {
    expect(procError(new Error('order_blocked: awaiting_finance,awaiting_legal'), false)).toBe('The order cannot be issued yet: Awaiting Finance, Awaiting Legal');
    expect(procError(new Error('order_blocked: awaiting_finance'), true)).toContain('بانتظار المالية');
  });

  it('falls back to the shared words, then to the message as it came', () => {
    expect(procError(new Error('evidence_by_sender: x'), false)).toMatch(/another colleague/);
    expect(procError(new Error('procurement_off: Procurement is switched off'), true)).toMatch(/المشتريات متوقفة/);
    expect(procError(new Error('something new'), false)).toBe('something new');
    expect(word(BLOCKERS, 'not_a_code', false)).toBe('not_a_code');
  });
});

describe('trade details', () => {
  it('reads unknown or missing values as the defaults', () => {
    expect(tradeOf(null).status).toBe('provisional');
    expect(tradeOf({ status: 'weird', categories: ['Steel', 3] }).categories).toEqual(['Steel']);
    expect(tradeOf({ status: 'suspended', status_reason: 'Late' })).toMatchObject({ status: 'suspended', status_reason: 'Late' });
  });
});

describe('every section opens by its own page', () => {
  it('has a grant for each section and sidebar row', () => {
    for (const s of PROCUREMENT_SECTIONS) expect(PROCUREMENT_PAGE_GRANTS[s.page], s.page).toBeTruthy();
    for (const p of PROCUREMENT_CUSTOM_PAGES) expect(PROCUREMENT_PAGE_GRANTS[p.id], p.id).toBeTruthy();
    expect(PROCUREMENT_CUSTOM_PAGES.filter((p) => !p.hidden_from_sidebar).map((p) => p.id)).toEqual(['procurement']);
  });
});

describe('the issued order sheet', () => {
  it('escapes what people typed and shows the amount in four parts', () => {
    const order = {
      number: 'PO-2026-0001', version: 2, terms_mode: 'custom', deliver_by: null, delivery_note: '<script>x</script>', project: { id: 'p', name: 'Tower' },
      supplier: { id: 's', name_ar: 'مورد', name_en: 'Supplier & Sons', cr_number: '1010000001', vat_number: null, status: 'active', trade_status: 'approved' },
      amount: { before_vat: '1000.00', vat_rate: '15.00', vat: '150.00', total: '1150.00' },
      lines: [{ id: 'l', line_no: 1, request_line_id: null, description: 'Rebar <12mm>', qty: '10', issued_qty: '0', unit: 'ton', unit_price: '100.00', amount: '1000.00',
        delivered: '0', accepted: '0', held: '0', rejected: '0', open: '0' }],
    } as unknown as ProcOrder;
    const html = orderSheetHtml(order, { display_name_ar: 'شركة', display_name_en: 'Company', legal_name_ar: '', legal_name_en: '', logo_path: null, website: '',
      support_phone: '', support_email: '', address_ar: '', address_en: '', primary_color: '#1d4ed8' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Supplier &amp; Sons');
    expect(html).toContain('1,150.00');
    expect(html).toContain('VAT 15%');
    expect(html).toContain('border-bottom:2px solid #1d4ed8'); // the company's colour
    expect(html).not.toContain('#6B4226');
  });

  it('breaks pages between rows, and cuts a row only when it is taller than a page', () => {
    expect(pageBreaks(250, 100, [40, 90, 130, 170, 220, 250])).toEqual([90, 170, 250]);
    expect(pageBreaks(250, 100, [60, 240])).toEqual([60, 160, 250]);
    expect(pageBreaks(80, 100, [40])).toEqual([80]);
  });
});

describe('amounts and changes inside Arabic (R17-U-3, U-4)', () => {
  it('keeps an amount whole: isolated, with a no-break space before the currency', () => {
    expect(procSar('1311.25', true)).toBe('\u2068\u2067\u20661,311.25\u2069\u00a0ر.س\u061c\u2069\u2069');
    expect(procSar('-40', false)).toBe('\u2068SAR\u00a0-40.00\u2069');
    expect(procSar(null, true)).toBe('—');
  });
  it('points the change arrow the way the line reads', () => {
    expect(changeArrow(true)).toBe('←');
    expect(changeArrow(false)).toBe('→');
  });
});
