import { describe, expect, it } from 'vitest';
import { opportunityHeadline } from './words';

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
});
