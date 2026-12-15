import { restrictionSendError } from '@/lib/whatsappLine/labels';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';

vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (s: object) => unknown) => selector({ language: 'ar' }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => false }));
vi.mock('@/lib/whatsappLine/client', () => ({ loadDownLines: async () => [] }));

import { LineDownAlert } from './WhatsAppLineBanner';
import { formatSince, isLineDownFailure, lineDownAction, lineDownSendError, lineDownTitle, type LineInfo } from '@/lib/whatsappLine/labels';
import type { DownLine } from '@/lib/whatsappLine/client';

const line: LineInfo = { session_name: 'app_sales', label_ar: 'خط المبيعات', label_en: 'Sales line', status: 'STOPPED', down_since: '2026-11-01T08:00:00.000Z', needs_relink: false, time_zone: 'Asia/Riyadh' };
const down: DownLine = { ...line, last_good_at: null, is_outage: true };
const html = (el: ReactElement) => renderToStaticMarkup(<MemoryRouter>{el}</MemoryRouter>);

describe('the banner', () => {
  it('shows nothing while every line is up', () => {
    expect(html(<LineDownAlert lines={[]} isAr canFix />)).toBe('');
  });
  it('says which line, since when and what to do, in Arabic', () => {
    const out = html(<LineDownAlert lines={[down]} isAr canFix />);
    expect(out).toContain('role="alert"');
    expect(out).toContain('dir="rtl"');
    expect(out).toContain('خط واتساب «خط المبيعات» مقطوع منذ');
    expect(out).toContain('11:00');
    expect(out).toContain('أعد تشغيله من مساحة واتساب ← الخطوط');
  });
  it('says the same in English, on the left', () => {
    const out = html(<LineDownAlert lines={[down]} isAr={false} canFix />);
    expect(out).toContain('dir="ltr"');
    expect(out).toContain('Sales line');
    expect(out).toContain('11:00');
    expect(out).toContain('Restart it from WhatsApp workspace → Lines');
  });
  it('sends only someone who can fix the line to its settings', () => {
    expect(html(<LineDownAlert lines={[down]} isAr canFix />)).toContain('/whatsapp-workspace/lines?view=wassel');
    const rep = html(<LineDownAlert lines={[down]} isAr canFix={false} />);
    expect(rep).not.toContain('/settings/whatsapp');
    expect(rep).toContain('بلّغ المسؤول عن واتساب');
  });
  it('one row per line', () => {
    const out = html(<LineDownAlert lines={[down, { ...down, session_name: 'app_two', label_ar: 'الخط الثاني' }]} isAr canFix={false} />);
    expect(out).toContain('خط المبيعات');
    expect(out).toContain('الخط الثاني');
  });
});

describe('the reason and restriction wording', () => {
  for (const isAr of [true, false]) {
    it(`shows a ban without re-link advice (${isAr ? 'Arabic' : 'English'})`, () => {
      const banned: DownLine = { ...down, failure_kind: 'banned', banned_until: '2026-11-20T08:00:00.000Z', needs_relink: false };
      const out = html(<LineDownAlert lines={[banned]} isAr={isAr} canFix />);
      expect(out).toContain(isAr ? 'حظر واتساب خط «خط المبيعات»' : 'WhatsApp banned the line');
      expect(out).toContain(isAr ? 'الحظر حتى' : 'The ban lasts until');
      expect(out).toContain(formatSince(banned.banned_until!, isAr, banned.time_zone));
      expect(out).toContain(isAr ? 'لا تعد ربطه أو تشغيله: ذلك لا يرفع الحظر.' : 'Do not re-link or restart it: that does not lift the ban.');
      expect(out).not.toMatch(/re-link it from|أعد ربطه|إعادة ربط|has been down|مقطوع منذ/);
    });
    it(`explains an outdated gateway without re-link advice (${isAr ? 'Arabic' : 'English'})`, () => {
      const outdated: DownLine = { ...down, failure_kind: 'outdated', needs_relink: false };
      const out = html(<LineDownAlert lines={[outdated]} isAr={isAr} canFix />);
      expect(out).toContain(isAr ? 'تحتاج وصل إلى تحديث الاتصال؛ وقد أُبلغ الفريق بذلك.' : 'Wassel needs to update the connection; we have been told.');
      expect(out).not.toMatch(/re-link it from|أعد ربطه|إعادة ربط/);
    });
    it(`keeps the re-link instruction for a logout (${isAr ? 'Arabic' : 'English'})`, () => {
      const loggedOut: DownLine = { ...down, failure_kind: 'logged_out', needs_relink: true };
      const out = html(<LineDownAlert lines={[loggedOut]} isAr={isAr} canFix />);
      expect(out).toContain(isAr ? 'أعد ربطه من جوال الشركة' : 're-link it from the company phone');
    });
    it(`shows a restriction without saying the line is down (${isAr ? 'Arabic' : 'English'})`, () => {
      const restricted: DownLine = { ...down, status: 'WORKING', is_outage: false, down_since: null, restriction_kind: 'capped', restricted_until: '2026-11-20T08:00:00.000Z' };
      const out = html(<LineDownAlert lines={[restricted]} isAr={isAr} canFix={false} />);
      expect(out).toContain(isAr ? 'الردود ما زالت تعمل' : 'replies still work');
      expect(out).toContain(formatSince(restricted.restricted_until!, isAr, restricted.time_zone));
      expect(out).not.toMatch(/has been down|مقطوع/);
    });
  }
  it('handles a ban without a known expiry', () => {
    expect(lineDownAction({ ...line, failure_kind: 'banned', banned_until: null }, false, true)).toBe('Do not re-link or restart it: that does not lift the ban.');
    expect(lineDownAction({ ...line, failure_kind: 'banned', banned_until: null }, true, true)).toBe('لا تعد ربطه أو تشغيله: ذلك لا يرفع الحظر.');
  });
});

describe('the words', () => {
  it('tells a logged-out line apart: a restart cannot bring it back', () => {
    expect(lineDownAction({ ...line, needs_relink: true }, false, true)).toContain('A restart cannot bring it back');
    expect(lineDownAction({ ...line, needs_relink: true }, true, false)).toContain('يحتاج إعادة ربط');
  });
  it('never says the system is bringing the line back: nothing here does', () => {
    for (const isAr of [true, false]) for (const canFix of [true, false]) for (const needs_relink of [true, false]) {
      expect(lineDownAction({ ...line, needs_relink }, isAr, canFix)).not.toMatch(/system|النظام/i);
    }
  });
  it('shows the company\'s time, whatever the device\'s', () => {
    expect(formatSince('2026-11-01T08:00:00.000Z', false, 'Asia/Riyadh')).toBe('Sunday 1 November · 11:00 AM');
    expect(formatSince('2026-11-01T08:00:00.000Z', false, 'UTC')).toBe('Sunday 1 November · 8:00 AM');
    expect(formatSince('2026-11-01T14:30:00.000Z', true, 'Asia/Riyadh')).toBe('الأحد 1 نوفمبر · 5:30 م');
  });
  it('survives a line with no time or no name', () => {
    expect(formatSince(null, true)).toBe('');
    expect(formatSince('not a date', true)).toBe('');
    expect(lineDownTitle({ ...line, label_en: '', down_since: null }, false)).toBe('WhatsApp line “app_sales” is down');
  });
});

describe('a person\'s send that met a dead line', () => {
  const failure = { code: 'LINE_DOWN', line };
  it('reads as a sentence in their language', () => {
    expect(lineDownSendError(failure, true)).toContain('لم تُرسل الرسالة');
    expect(lineDownSendError(failure, true)).toContain('خط المبيعات');
    expect(lineDownSendError(failure, false)).toContain('Not sent');
    expect(lineDownSendError(failure, false)).toContain('Sales line');
  });
  it('leaves every other error alone', () => {
    expect(lineDownSendError(new Error('boom'), true)).toBeNull();
    expect(lineDownSendError({ code: 'LINE_DOWN' }, true)).toBeNull();
    expect(lineDownSendError(null, true)).toBeNull();
    expect(isLineDownFailure('LINE_DOWN')).toBe(false);
  });
});

describe('a send refused while WhatsApp restricts new contacts', () => {
  const refused = { status: 409, code: 'NEW_CONTACT_SEND_BLOCKED', restricted_until: '2026-11-20T08:00:00.000Z', time_zone: 'Asia/Riyadh' };
  it('says until when, and that replies still work, in both languages', () => {
    expect(restrictionSendError(refused, false)).toBe('Not sent: new contacts cannot be messaged until Friday 20 November · 11:00 AM. Replies to existing customers still work.');
    expect(restrictionSendError(refused, true)).toBe('لم تُرسل الرسالة: لا يمكن مراسلة جهات جديدة حتى الجمعة 20 نوفمبر · 11:00 ص. الردود على العملاء الحاليين ما زالت تعمل.');
  });
  it('still explains it when the time is unknown, and ignores other errors', () => {
    expect(restrictionSendError({ code: 'NEW_CONTACT_SEND_BLOCKED' }, true)).toContain('الردود على العملاء الحاليين ما زالت تعمل');
    expect(restrictionSendError(new Error('other'), false)).toBeNull();
  });
});

describe('billing wait notice (Sales V1 S3)', () => {
  it('says the assistant waits for the wallet while replies and people’s own messages continue', async () => {
    const { LineBillingWaitNotice } = await import('./WhatsAppLineBanner');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const lines = [{ session_name: 'app_line_1', label_ar: 'خط المبيعات', label_en: 'Sales line' }];
    const ar = renderToStaticMarkup(<LineBillingWaitNotice lines={lines} isAr />);
    expect(ar).toContain('رسائل المساعد الجديدة على هذا الخط تنتظر حتى شحن المحفظة؛ الردود ورسائلكم أنتم مستمرة.');
    expect(ar).toContain('role="status"');
    expect(renderToStaticMarkup(<LineBillingWaitNotice lines={lines} isAr={false} />)).toContain('Sales line');
    expect(renderToStaticMarkup(<LineBillingWaitNotice lines={[]} isAr />)).toBe('');
  });
});
