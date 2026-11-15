import { describe, expect, it, vi } from 'vitest';

vi.mock('./StudioWorkspace', () => ({}));
vi.mock('./StudioForms', () => ({}));
vi.mock('./social/SocialPage', () => ({ platformName: (p: string) => p }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));

import { scheduleBlockedReason } from './StudioPublishing';

const ready = { ar: true, eligible: true, stale: false, activated: true, platformsOpen: true, connected: true, placementMissing: false, rulesOk: true, preflightOk: true, preflightLoading: false, tiktokMissing: false };

describe('the schedule button says why it cannot be pressed (P1.5, W7)', () => {
  it('has no reason when everything is ready', () => {
    expect(scheduleBlockedReason(ready)).toBeNull();
  });

  it('names the first thing in the way, in the order a person fixes it', () => {
    expect(scheduleBlockedReason({ ...ready, eligible: false, activated: false })).toBe('لا يوجد محتوى معتمد نهائياً للنشر بعد.');
    expect(scheduleBlockedReason({ ...ready, activated: false, connected: false })).toBe('النشر التلقائي غير مفعّل لهذه الشركة بعد.');
    expect(scheduleBlockedReason({ ...ready, platformsOpen: false, connected: false })).toContain('لا توجد منصة متاحة للنشر الآن');
    expect(scheduleBlockedReason({ ...ready, connected: false })).toContain('حساب الوجهة غير مربوط');
    expect(scheduleBlockedReason({ ...ready, stale: true })).toContain('تغيّرت حقائق المشروع');
    expect(scheduleBlockedReason({ ...ready, placementMissing: true })).toBe('اختر الموضع الذي يُنشر فيه.');
    expect(scheduleBlockedReason({ ...ready, rulesOk: false })).toContain('متطلبات الملفات والقناة');
    expect(scheduleBlockedReason({ ...ready, preflightOk: false, preflightLoading: true })).toBe('جارٍ فحص ما قبل النشر…');
    expect(scheduleBlockedReason({ ...ready, preflightOk: false })).toContain('فحص ما قبل النشر');
    expect(scheduleBlockedReason({ ...ready, tiktokMissing: true })).toBe('أكمل خيارات نشر تيك توك أولاً.');
  });

  it('speaks English to an English reader, in plain words without codes', () => {
    expect(scheduleBlockedReason({ ...ready, ar: false, activated: false })).toBe('Automatic publishing is not switched on for this company yet.');
    const all = Object.keys(ready).filter((k) => k !== 'ar').map((k) => scheduleBlockedReason({ ...ready, ar: false, [k]: k === 'stale' || k === 'placementMissing' || k === 'tiktokMissing' || k === 'preflightLoading' ? true : false }));
    for (const line of all) expect(line ?? '').not.toMatch(/[_{}]|MARKETING:/);
  });
});
