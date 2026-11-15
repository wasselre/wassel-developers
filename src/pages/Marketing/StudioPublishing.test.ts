import { describe, expect, it, vi } from 'vitest';

vi.mock('./StudioWorkspace', () => ({}));
vi.mock('./StudioForms', () => ({}));
vi.mock('./social/SocialPage', () => ({ platformName: (p: string) => p, CONNECT_REASONS: new Set(), CONNECTIONS_HOLDER: ['', ''] }));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: () => true }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));

import { scheduleBlockedReason } from './StudioPublishing';

const ready = { ar: true, eligible: true, stale: false, activated: true, platformsOpen: true, connected: true, platform: 'instagram' as const, routeOpen: true, routeReason: null as string | null, routesKnown: true, placementMissing: false, rulesOk: true, preflightOk: true, preflightLoading: false, tiktokMissing: false };

describe('the schedule button says why it cannot be pressed (P1.5, W7)', () => {
  it('has no reason when everything is ready', () => {
    expect(scheduleBlockedReason(ready)).toBeNull();
  });

  it('names the first thing in the way, in the order a person fixes it', () => {
    expect(scheduleBlockedReason({ ...ready, eligible: false, activated: false })).toBe('لا يوجد محتوى معتمد نهائياً للنشر بعد.');
    expect(scheduleBlockedReason({ ...ready, activated: false, connected: false })).toBe('النشر التلقائي غير مفعّل لهذه الشركة بعد.');
    expect(scheduleBlockedReason({ ...ready, platformsOpen: false, connected: false })).toContain('لا توجد منصة متاحة للنشر الآن');
    expect(scheduleBlockedReason({ ...ready, connected: false })).toBe('حساب الوجهة غير مربوط. اربطه من صفحة الحسابات المتصلة.');
    expect(scheduleBlockedReason({ ...ready, stale: true })).toContain('تغيّرت حقائق المشروع');
    expect(scheduleBlockedReason({ ...ready, placementMissing: true })).toBe('اختر الموضع الذي يُنشر فيه.');
    expect(scheduleBlockedReason({ ...ready, rulesOk: false })).toContain('متطلبات الملفات والقناة');
    expect(scheduleBlockedReason({ ...ready, preflightOk: false, preflightLoading: true })).toBe('جارٍ فحص ما قبل النشر…');
    expect(scheduleBlockedReason({ ...ready, preflightOk: false })).toContain('فحص ما قبل النشر');
    expect(scheduleBlockedReason({ ...ready, tiktokMissing: true })).toBe('أكمل خيارات نشر تيك توك أولاً.');
  });

  it('on a reschedule whose platform is closed, says that platform\'s own reason, not "not linked"', () => {
    const closed = { ...ready, platform: 'tiktok' as const, routeOpen: false, connected: false };
    expect(scheduleBlockedReason({ ...closed, routeReason: 'bridge_unreachable' })).toBe('الخدمة الشريكة لم ترد. حاول بعد قليل.');
    expect(scheduleBlockedReason({ ...closed, routeReason: 'in_house_blocked' })).toBe('اتصال وصل المباشر مع تيك توك لم يكتمل بعد.');
    expect(scheduleBlockedReason({ ...closed, routeReason: 'connect_account' })).toBe('اربط حساب تيك توك للشركة من صفحة الحسابات المتصلة.');
    expect(scheduleBlockedReason({ ...closed, routeReason: 'bridge_unreachable' })).not.toContain('غير مربوط');
  });

  it('on a reschedule with every platform closed, points to the reasons listed under Channel', () => {
    expect(scheduleBlockedReason({ ...ready, platform: 'tiktok', routeOpen: false, connected: false, platformsOpen: false, routeReason: 'bridge_unreachable' }))
      .toBe('لا توجد منصة متاحة للنشر الآن، والأسباب تحت «القناة».');
  });

  it('keeps "connect it in Connections" for an older server that sends no routes', () => {
    expect(scheduleBlockedReason({ ...ready, routesKnown: false, routeOpen: false, connected: false })).toBe('حساب الوجهة غير مربوط. اربطه من صفحة الحسابات المتصلة.');
  });

  it('speaks English to an English reader, in plain words without codes', () => {
    expect(scheduleBlockedReason({ ...ready, ar: false, activated: false })).toBe('Automatic publishing is not switched on for this company yet.');
    const all = Object.keys(ready).filter((k) => k !== 'ar').map((k) => scheduleBlockedReason({ ...ready, ar: false, [k]: k === 'platform' ? 'x' : k === 'routeReason' ? 'unknown' : k === 'stale' || k === 'placementMissing' || k === 'tiktokMissing' || k === 'preflightLoading' ? true : false }));
    for (const line of all) expect(line ?? '').not.toMatch(/[_{}]|MARKETING:/);
  });
});
