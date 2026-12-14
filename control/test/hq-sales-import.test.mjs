// The companies file to sales import mapping (control/scripts/import-prospects.mjs): labels to codes, refs in file
// order, clean text, the note kept in «about», over-long values shortened, and SQL quoting. No database is touched.
import { describe, expect, it } from 'vitest';
import { CHECK_CODES, LIMITS, assignRefs, checkCode, cleanText, importSql, mapCompany, refOf } from '../scripts/import-prospects.mjs';

const row = (extra = {}) => ({
  name: 'شركة المثال', city: 'الرياض', cities: '', check: 'مرخّص في وافي', src: 'وافي', lic: '12, 13', cr: '', projects: 4, units: 120,
  types: 'شقق', size: 'متوسط', web: '', phone: '', email: '', social: '', about: '', note: '', ...extra,
});

describe('import mapping', () => {
  it('maps every Arabic verification label to its code', () => {
    for (const [label, code] of Object.entries(CHECK_CODES)) expect(checkCode(label)).toBe(code);
    expect(checkCode('  مرخّص في وافي‏ ')).toBe('wafi');
    expect(checkCode('قد لا يكون مطورا سكنيا')).toBe('maybe_not_residential');
    expect(checkCode('')).toBe('unverified');
    expect(() => checkCode('شيء آخر')).toThrow(/Unknown verification label/);
  });

  it('gives refs in file order and maps the fields', () => {
    expect(refOf(0)).toBe('C-0001');
    expect(refOf(911)).toBe('C-0912');
    const { company } = mapCompany(row({ cr: '1010‎123456', web: ' example.sa ', note: 'لم نجد موقعاً' }), 4);
    expect(company).toEqual({
      ref: 'C-0005', name: 'شركة المثال', city: 'الرياض', cities: null, checked: 'wafi', dataSource: 'وافي', wafiLicences: '12, 13',
      crNumber: '1010123456', projects: 4, units: '120', projectTypes: 'شقق', sizeClass: 'متوسط', website: 'example.sa',
      phone: null, email: null, social: null, about: 'لم نجد موقعاً',
    });
    expect(mapCompany(row({ projects: '' }), 0).company.projects).toBeNull();
    expect(mapCompany(row({ about: 'نبذة', note: 'ملاحظة' }), 0).company.about).toBe('نبذة\n\nملاحظة');
    expect(cleanText('‫نص‬')).toBe('نص');
  });

  it('keeps each row\u2019s own ref and numbers only rows without one, after the highest', () => {
    expect(assignRefs([row({ ref: 'C-0007' }), row(), row({ ref: 'C-0002' }), row()])).toEqual({
      refs: ['C-0007', 'C-0008', 'C-0002', 'C-0009'], given: ['C-0008', 'C-0009'],
    });
    expect(importSql([row({ ref: 'C-0005' }), row()]).sql).toContain('"ref":"C-0005"');
    expect(() => assignRefs([row({ ref: 'X1' })])).toThrow(/not like C-0001/);
    expect(() => assignRefs([row({ ref: 'C-0001' }), row({ ref: 'C-0001' })])).toThrow(/used twice/);
  });

  it('shortens a value past the import function’s limit instead of refusing the whole import', () => {
    const { company, cut } = mapCompany(row({ about: 'ا'.repeat(1500) }), 0);
    expect([...company.about].length).toBe(LIMITS.about);
    expect(cut).toEqual(['about']);
  });

  it('writes one SQL line with its quotes doubled', () => {
    const { sql, count } = importSql([row({ name: "O'Neil Homes" }), row()]);
    expect(count).toBe(2);
    expect(sql.startsWith("SELECT control_private.hq_sales_import('[")).toBe(true);
    expect(sql.trimEnd().endsWith("]'::jsonb);")).toBe(true);
    expect(sql).toContain("O''Neil Homes");
    const json = sql.slice(sql.indexOf("'") + 1, sql.lastIndexOf("'::jsonb")).replace(/''/g, "'");
    expect(JSON.parse(json).map((entry) => entry.ref)).toEqual(['C-0001', 'C-0002']);
    expect(() => importSql([row({ name: '' })])).toThrow(/no company name/);
  });
});
