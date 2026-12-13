import { describe, expect, it } from 'vitest';
import type { ExportLayout } from './api';
import { exportCsv, exportTable, formatDay, parseDay } from './exportFile';
import { finError } from './labels';
import { fromHalalas, lineAmount, money, toHalalas, vatPreview } from './money';
import { FINANCE_PAGE_GRANTS } from './pageGrants';
import { FINANCE_CUSTOM_PAGES } from './navigation';
import { FINANCE_SECTIONS } from '@/pages/Finance/sections';

describe('Finance money on screen', () => {
  it('reads amounts as halalas, Arabic digits and thousands separators included', () => {
    expect(toHalalas('1,250.5')).toBe(125050);
    expect(toHalalas('١٠٠٫٢٥')).toBe(10025);
    expect(toHalalas('12.345')).toBeNull();
    expect(fromHalalas(125050)).toBe('1250.50');
    expect(fromHalalas(-5)).toBe('-0.05');
  });

  it('previews VAT with the database rule: before VAT times the rate, rounded to the halala', () => {
    expect(vatPreview('10000.00', '15')).toEqual({ before_vat: '10000.00', vat: '1500.00', total: '11500.00' });
    expect(vatPreview('0.10', '15')).toEqual({ before_vat: '0.10', vat: '0.02', total: '0.12' });
    expect(vatPreview('0.03', '15')).toEqual({ before_vat: '0.03', vat: '0.00', total: '0.03' });
    expect(vatPreview('x', '15')).toBeNull();
    expect(lineAmount('40', '100')).toBe('4000.00');
    expect(lineAmount('2.5', '10.10')).toBe('25.25');
  });

  it('always shows two decimals, isolated so it reads correctly in Arabic', () => {
    expect(money('4000', false)).toBe('SAR\u00a04,000.00');
    expect(money('4000.5', true)).toBe('\u2067\u20664,000.50\u2069\u00a0ر.س\u061c\u2069');
    expect(money(null, false)).toBe('—');
  });

  it('words Finance refusals and falls back to the groundwork words', () => {
    expect(finError(new Error('holds_open: 1 hold(s) to resolve first'), false)).toBe('Resolve the open holds first.');
    expect(finError(new Error('four_eyes_required: x'), false)).toBe('Someone other than the person who prepared, registered, corrected or asked for it approves it.');
    expect(finError(new Error('iban_invalid: x'), true)).toContain('الآيبان');
  });
});

describe('the accounting export file', () => {
  const layout: ExportLayout = { version: 3, file_type: 'csv', delimiter: ';', date_format: 'DD/MM/YYYY',
    columns: [{ key: 'reference', header: 'Ref' }, { key: 'supplier_name', header: 'Supplier' }, { key: 'bill_date', header: 'Date' }, { key: 'total', header: 'Amount' }] };
  const rows = [{ reference: 'FB-000001', supplier_name: 'شركة الألواح; فرع الرياض', bill_date: '2026-11-01', total: '4000.00' },
    { reference: 'FB-000002', supplier_name: '=HYPERLINK("x")', bill_date: null, total: '-12.00' }];

  it('puts the layout\'s columns in its order, with its headers and date format', () => {
    expect(exportTable(rows, layout)).toEqual([['Ref', 'Supplier', 'Date', 'Amount'],
      ['FB-000001', 'شركة الألواح; فرع الرياض', '01/11/2026', '4000.00'], ['FB-000002', '=HYPERLINK("x")', '', '-12.00']]);
    expect(formatDay('2026-11-01', 'MM/DD/YYYY')).toBe('11/01/2026');
  });

  it('writes CSV with a byte-order mark, quotes the delimiter and never lets a cell run as a formula', () => {
    const csv = exportCsv(rows, layout);
    expect(csv.startsWith('﻿Ref;Supplier;Date;Amount\r\n')).toBe(true);
    expect(csv).toContain('"شركة الألواح; فرع الرياض"');
    expect(csv).toContain('"\'=HYPERLINK(""x"")"');
    expect(csv).toContain(';-12.00\r\n');
  });

  it('reads the posting dates an accounting system writes back', () => {
    expect(parseDay('2026-11-08')).toBe('2026-11-08');
    expect(parseDay('8/11/2026')).toBe('2026-11-08');
    expect(parseDay(46334)).toBe('2026-11-08');
    expect(parseDay('soon')).toBeNull();
  });
});

describe('Finance access wiring', () => {
  it('every section and sidebar row has a page grant, and every grant names a Finance key', () => {
    for (const s of FINANCE_SECTIONS) expect(FINANCE_PAGE_GRANTS[s.page], s.page).toBeTruthy();
    for (const p of FINANCE_CUSTOM_PAGES) expect(FINANCE_PAGE_GRANTS[p.id], p.id).toBeTruthy();
    for (const [id, g] of Object.entries(FINANCE_PAGE_GRANTS)) {
      expect(g.kind, id).toBe('finance');
      expect(g.key.startsWith('finance.'), id).toBe(true);
    }
  });
});
