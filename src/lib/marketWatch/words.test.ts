import { describe, expect, it } from 'vitest';
import { isolateRuns, opportunityHeadline } from './words';

const FSI = '⁨';
const PDI = '⁩';
const cheaper = {
  kind: 'competitor_cheaper' as const,
  title: null,
  facts: { competitor: 'Example Homes', competitor_project: 'Palm 7', our_project: 'مساكن المثال', their_from: 500000, gap_pct: -4.94 },
};

describe('opportunityHeadline', () => {
  it('isolates names and figures so they keep their order in Arabic', () => {
    const text = opportunityHeadline(cheaper, 'ar');
    expect(text).toContain(`${FSI}4.9%${PDI}`);
    expect(text).toContain(`${FSI}Example Homes${PDI}`);
    expect(text).toContain(`${FSI}Palm 7${PDI}`);
    expect(text).toContain(`${FSI}مساكن المثال${PDI}`);
  });

  it('isolates the percent inside the brackets of a price change', () => {
    const text = opportunityHeadline({ kind: 'price_change', title: null, facts: { competitor: 'X', old_from: 900000, new_from: 850000, change_pct: -5.6 } }, 'ar');
    expect(text).toContain(`(${FSI}5.6%${PDI})`);
    expect(text.startsWith('خفّضت')).toBe(true);
  });

  it('leaves fallback words and missing figures alone', () => {
    const text = opportunityHeadline({ kind: 'competitor_quiet', title: null, facts: { days: 30 } }, 'ar');
    expect(text).toBe(`لم نرَ إعلانًا لشركة منافس منذ ${FSI}30${PDI} يومًا`);
  });

  it('gives plain text for searching', () => {
    const text = opportunityHeadline(cheaper, 'ar', { isolate: false });
    expect(text).not.toMatch(/[⁦-⁩]/);
    expect(text).toContain('4.9%');
  });

  it('keeps a person’s own title as written', () => {
    expect(opportunityHeadline({ kind: 'manual', title: 'فرصة يدوية', facts: {} }, 'ar')).toBe('فرصة يدوية');
  });

  it('isolates names, places and offers in English too', () => {
    expect(opportunityHeadline({ kind: 'competitor_launch', title: null, facts: { competitor: 'شركة الواحة', competitor_project: 'Oasis', district: 'الياسمين' } }, 'en'))
      .toBe(`${FSI}شركة الواحة${PDI} launched ${FSI}Oasis${PDI} in ${FSI}الياسمين${PDI}`);
    expect(opportunityHeadline({ kind: 'competitor_offer', title: null, facts: { competitor: 'X', offer: 'خصم 5%' } }, 'en'))
      .toBe(`An offer by ${FSI}X${PDI}: ${FSI}خصم 5%${PDI}`);
  });
});

describe('isolateRuns', () => {
  const change = 'غيّرت شركة السهم سعر مشروع Alsahm Residence من 820,000 ر.س إلى 780,000 ر.س (-4.9%). راجع الخطة.';

  it('isolates signed percents, amounts and Latin names in agent text', () => {
    const text = isolateRuns(change);
    expect(text).toContain(`(${FSI}-4.9%${PDI})`);
    expect(text).toContain(`${FSI}820,000${PDI} ر.س`);
    expect(text).toContain(`مشروع ${FSI}Alsahm Residence${PDI} من`);
  });

  it('gives the same text however often it runs', () => {
    expect(isolateRuns(isolateRuns(change))).toBe(isolateRuns(change));
  });
});
