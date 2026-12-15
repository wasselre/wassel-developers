import { describe, expect, it } from 'vitest';
import type { PackageRow } from './api';
import { flagReason, packageState, partState, when } from './words';

const base = { parts: ['text', 'design'], attention: null, card: null, design: null, brochure: null } as unknown as PackageRow;

describe('Content words', () => {
  it('a design waits for its words, then follows its own steps', () => {
    expect(partState(base, 'design', 'ar').label).toBe('ينتظر اعتماد الكلمات');
    const p = { ...base, card: { id: 'c', step: 'approved', attention: null, content_id: null, archived: false },
      design: { id: 'd', step: 'review', attention: null, content_id: null, drawn: 2, archived: false } } as PackageRow;
    expect(partState(p, 'text', 'ar')).toMatchObject({ label: 'معتمدة', stage: 'done', href: '/m/studio/cards/c' });
    expect(partState(p, 'design', 'en')).toMatchObject({ label: 'Ready to review', stage: 'review' });
    expect(packageState(p, 'ar')).toMatchObject({ label: 'بانتظار المراجعة', tone: 'sand' });
  });
  it('a refusal the package met puts it first for a person', () => {
    const p = { ...base, attention: [{ part: 'text', code: 'writer_off', ar: 'الكاتب غير مفعّل.', en: 'The writer is off.' }] } as PackageRow;
    expect(packageState(p, 'ar').stage).toBe('attention');
  });
  it('a released brochure is done; a ready one waits for its release', () => {
    const p = { ...base, parts: ['brochure'], brochure: { id: 'b', status: 'ready', no: 3, released: false, error: null } } as PackageRow;
    expect(partState(p, 'brochure', 'ar').stage).toBe('review');
    expect(packageState({ ...p, brochure: { ...p.brochure!, released: true } }, 'en').label).toBe('Complete');
  });
  it('says what changed in words, with the riyal symbol', () => {
    const line = flagReason({ reason: 'price_changed', unit_type: null, change_count: 2,
      changes: [{ before: { total_price: 1500000 }, after: { total_price: 1450000 } }] }, 'ar');
    expect(line).toContain('تغيّر سعر وحدة');
    expect(line).toContain('1,500,000.00');
    expect(line).toContain('تغيير آخر');
    expect(flagReason({ reason: 'type_sold_out', unit_type: 'فيلا', change_count: 1, changes: [] }, 'ar')).toBe('نفدت وحدات «فيلا»');
  });
  it('says today and yesterday, then the date', () => {
    const now = new Date('2026-12-15T12:00:00+03:00');
    expect(when('2026-12-15T09:12:00+03:00', 'ar', now)).toMatch(/^اليوم 9:12/);
    expect(when('2026-12-14T21:12:00+03:00', 'ar', now)).toMatch(/^أمس 9:12/);
    expect(when('2026-12-01T10:00:00+03:00', 'ar', now)).toContain('ديسمبر');
  });
});
