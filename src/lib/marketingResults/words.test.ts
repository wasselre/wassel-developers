import { describe, expect, it } from 'vitest';
import type { ResultsLine, ResultsReport } from './api';
import { costWords, countAr, newClientsAr, rate, roasWords, sourceWords, spendWords, valueWords, whatChanged } from './words';

const line = (over: Partial<ResultsLine> = {}): ResultsLine => ({
  key: 'total', interested: 0, visits: 0, bookings: 0, cancelled: 0, sales: 0, sales_value: 0, value_status: 'known', value_unknown: 0,
  spend: null, spend_status: 'unknown', cost_per_booking: null, cost_per_sale: null, roas: null, roas_status: 'unknown', ...over,
});
const report = (totals: ResultsLine, rows: ResultsLine[], previous?: { totals: ResultsLine; rows: ResultsLine[] }): ResultsReport => ({
  from: '2026-11-01', to: '2026-11-30', model: 'last', basis: 'period', group: 'campaign', client: null, project: null, currency: 'SAR',
  coverage: { state: 'covered', covered_from: null, covered_to: null, last_success_at: null }, totals, rows,
  previous: previous ? { from: '2026-10-02', to: '2026-10-31', ...previous } : null,
});

describe('marketing results words', () => {
  it('never says an unknown amount as zero', () => {
    expect(spendWords({ spend: null, spend_status: 'unknown' }, 'SAR', 'en')).toBe('Unknown');
    expect(spendWords({ spend: 1000, spend_status: 'partial' }, 'SAR', 'en')).toMatch(/^At least /);
    expect(spendWords({ spend: null, spend_status: 'none' }, 'SAR', 'ar')).toBe('—');
    expect(valueWords({ sales: 2, sales_value: null, value_status: 'unknown' }, 'SAR', 'ar')).toBe('السعر غير مسجّل');
    expect(valueWords({ sales: 2, sales_value: 500000, value_status: 'partial' }, 'SAR', 'en')).toMatch(/^At least /);
    expect(costWords(null, { spend_status: 'partial', spend: 100 }, 2, 'SAR', 'ar')).toBe('لا تُحسب: الإنفاق غير مكتمل');
  });

  it('says the return, and why it cannot be worked out', () => {
    expect(roasWords(line({ roas: 4.2, roas_status: 'known', spend_status: 'known', spend: 10 }), 'en')).toBe('×4.2');
    expect(roasWords(line({ roas: 3, roas_status: 'at_least', spend_status: 'known', spend: 10 }), 'ar')).toBe('×3 على الأقل');
    expect(roasWords(line({ spend_status: 'partial', spend: 10, sales: 1 }), 'en')).toBe('Not worked out: spend incomplete');
    expect(roasWords(line({ spend_status: 'known', spend: 10, sales: 0 }), 'ar')).toBe('لا مبيعات بعد');
    expect(roasWords(line({ spend_status: 'known', spend: 10, sales: 1, value_status: 'unknown' }), 'en')).toBe('Not worked out: sale prices not recorded');
  });

  it('names a source by where it is known from', () => {
    expect(sourceWords('channel:paid_ad', 'ar')).toEqual({ label: 'إعلان مدفوع', hint: 'مسجّل في الحملات' });
    expect(sourceWords('answer:billboard', 'ar')).toEqual({ label: 'لوحة إعلانية', hint: 'حسب إجابة العميل' });
    expect(sourceWords('not_recorded', 'en').label).toBe('Not recorded');
  });

  it('counts clients in Arabic with the right agreement', () => {
    expect([0, 1, 2, 5, 12].map(newClientsAr)).toEqual(['لم يصل عملاء جدد', 'وصل عميل جديد واحد', 'وصل عميلان جديدان', 'وصل 5 عملاء جدد', 'وصل 12 عميلًا جديدًا']);
  });

  it('says what changed and which line moved it', () => {
    const now = report(line({ interested: 12, bookings: 3, sales: 1, spend_status: 'partial', spend: 100 }),
      [line({ key: 'a', label: 'Billboard north', interested: 9 }), line({ key: 'b', label: 'Launch', interested: 3 })],
      { totals: line({ interested: 8, bookings: 2 }), rows: [line({ key: 'a', interested: 4 }), line({ key: 'b', interested: 4 })] });
    const ar = whatChanged(now, 'ar', { label: (l) => l.label ?? l.key });
    expect(ar[0]).toBe('وصل 12 عميلًا جديدًا، مقابل 8 في الفترة السابقة (+50%).');
    expect(ar[1]).toBe('أكثر ما زاد: Billboard north (+5).');
    expect(ar[2]).toBe('الحجوزات الموقّعة 3 مقابل 2، والمبيعات 1 مقابل 0.');
    expect(ar[3]).toBe('العائد لا يُحسب: الإنفاق غير مكتمل.');
    const en = whatChanged(report(line({ interested: 2 }), []), 'en', { label: (l) => l.key });
    expect(en).toEqual(['2 new clients in this period.']);
  });

  it('works out step rates only from someone at the first step', () => {
    expect(rate(0, 0)).toBeNull();
    expect(rate(8, 2)).toBe(25);
  });
});

describe('review fixes (UI-01, UI-06)', () => {
  it('says unknown, never «at least 0», when spend is partial and nothing is known', () => {
    expect(spendWords({ spend: 0, spend_status: 'partial' }, 'SAR', 'ar')).toBe('غير معروف');
    expect(spendWords({ spend: null, spend_status: 'partial' }, 'SAR', 'en')).toBe('Unknown');
    expect(spendWords({ spend: 100, spend_status: 'partial' }, 'SAR', 'en')).toMatch(/^At least/);
  });
  it('counts hundreds with the singular', () => {
    expect(countAr(100, 'عميل', 'عميلان', 'عملاء', 'عميلًا')).toBe('100 عميل');
    expect(countAr(102, 'عميل', 'عميلان', 'عملاء', 'عميلًا')).toBe('102 عميل');
    expect(countAr(111, 'عميل', 'عميلان', 'عملاء', 'عميلًا')).toBe('111 عميلًا');
    expect(countAr(105, 'عميل', 'عميلان', 'عملاء', 'عميلًا')).toBe('105 عملاء');
  });
});
