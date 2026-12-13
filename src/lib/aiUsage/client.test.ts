import { describe, expect, it } from 'vitest';
import { formatRiyadhDateTime } from '@/lib/dateFormat';
import { aiReadError, aiSar, aiSaveRefusal, aiSupportContact, blockedText, canResume, classText, countText, featurePlanText, featureVisible, instantDay, monthText, pauseText, usedShare } from './client';

describe('the AI use page helpers', () => {
  it('keeps a hidden registry row visible when it has current-month activity', () => {
    expect(featureVisible({ shown: false, calls: 0, sar: 0 })).toBe(false);
    expect(featureVisible({ shown: false, calls: 1, sar: 0 })).toBe(true);
    expect(featureVisible({ shown: false, calls: 0, sar: 0.01 })).toBe(true);
    expect(featureVisible({ shown: true, calls: 0, sar: 0 })).toBe(true);
    expect(featureVisible({ calls: 0, sar: 0 })).toBe(true);
  });

  it('measure use against the ceiling, and say nothing when there is none', () => {
    expect(usedShare({ used_sar: 150, ceiling_sar: 300 })).toBe(50);
    expect(usedShare({ used_sar: 450, ceiling_sar: 300 })).toBe(100);
    expect(usedShare({ used_sar: 0, ceiling_sar: 0 })).toBe(0);
    expect(usedShare({ used_sar: 5, ceiling_sar: 0 })).toBe(100);
    expect(usedShare({ used_sar: 5, ceiling_sar: null })).toBeNull();
  });

  it('say why a feature paused in the company\'s words, never naming a supplier', () => {
    for (const reason of ['rejected_key', 'quota', 'failures', 'manual'] as const) {
      for (const isAr of [true, false]) {
        const text = pauseText(reason, isAr);
        expect(text).not.toBe('');
        expect(text).not.toMatch(/anthropic|claude|moonshot|kimi|deepseek|fal/i);
      }
    }
  });

  it('offer Resume only for pauses the company can lift; Wassel fixes keys and provider accounts', () => {
    expect(canResume('manual')).toBe(true);
    expect(canResume('failures')).toBe(true);
    expect(canResume('rejected_key')).toBe(false);
    expect(canResume('quota')).toBe(false);
    expect(pauseText('rejected_key', false)).toMatch(/on Wassel's side.*contact Wassel/);
    expect(pauseText('rejected_key', false)).not.toMatch(/has been told/);
    expect(pauseText('quota', true)).toContain('من جهة وصل');
    expect(pauseText('rejected_key', false, 'support@example.test')).toMatch(/contact Wassel at support@example\.test$/);
    expect(pauseText('quota', false)).not.toContain('00:00 UTC');
    expect(pauseText('quota', true)).not.toContain('00:00 UTC');
  });

  it('says when a feature is outside the plan, with support for admins and an admin request for viewers', () => {
    expect(featurePlanText(false, false)).toBe('Not in your plan. Ask an admin.');
    expect(featurePlanText(false, true)).toBe('ليست ضمن باقتك. اطلب من أحد المشرفين.');
    expect(featurePlanText(false, false, true)).toBe('Not in your plan. Ask Wassel.');
    expect(featurePlanText(false, true, true, 'support@example.test')).toContain('تواصل مع وصل');
    expect(featurePlanText(false, false, true, 'support@example.test')).toBe('Not in your plan. Ask Wassel at support@example.test.');
    expect(featurePlanText(false, true, true, 'support@example.test')).toContain('support@example.test');
    expect(featurePlanText(true, false)).toBe('');
    expect(featurePlanText(true, true)).toBe('');
    expect(featurePlanText(undefined, false)).toBe('');
    expect(featurePlanText(undefined, true)).toBe('');
  });

  it('keep a phone-only contact in order and on one line inside a pause sentence', () => {
    const phone = '+966 11 000 0000';
    const oneLine = phone.replace(/ /g, '\u{00a0}');
    expect(pauseText('quota', true, phone)).toContain(oneLine);
    expect(pauseText('quota', false, phone)).toContain(` at ${oneLine}`);
    expect(aiSupportContact({ email: 'support@example.test', phone })).toBe(`support@example.test · ${oneLine}`);
  });

  it('omit malformed legacy support fields and keep a valid phone on one line', () => {
    expect(aiSupportContact({ email: 5, phone: { number: '+966110000000' } })).toBe('');
    expect(aiSupportContact({ email: ['support@example.test'], phone: null })).toBe('');
    expect(aiSupportContact({ email: null, phone: 966110000000 })).toBe('');
    expect(aiSupportContact(null)).toBe('');
    for (const email of ['@', '@example.test', 'local@', 'local@@example.test', 'local@example@test', 'local part@example.test', 'local@example test']) {
      expect(aiSupportContact({ email })).toBe('');
    }
    const emailWhitespaceCodePoints = [9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279];
    for (const codePoint of emailWhitespaceCodePoints) {
      const whitespace = String.fromCodePoint(codePoint);
      expect(aiSupportContact({ email: `local${whitespace}part@example.test` })).toBe('');
      expect(aiSupportContact({ email: `local@example${whitespace}test` })).toBe('');
      expect(aiSupportContact({ email: `${whitespace}support+ai@localhost${whitespace}` })).toBe('support+ai@localhost');
    }
    const phone = '+966\u{00a0}11 000 0000';
    expect(aiSupportContact({ email: { legacy: true }, phone })).toBe('+966\u{00a0}11\u{00a0}000\u{00a0}0000');
    expect(aiSupportContact({ email: '@', phone })).toBe('+966\u{00a0}11\u{00a0}000\u{00a0}0000');
    for (const codePoint of [160, 8239, 65279]) {
      expect(aiSupportContact({ email: `local${String.fromCodePoint(codePoint)}part@example.test`, phone })).toBe(phone.replace(/ /g, String.fromCodePoint(160)));
    }
    expect(aiSupportContact({ email: 'support@example.test', phone: 'not-a-phone' })).toBe('support@example.test');
    expect(aiSupportContact({ email: ' support+ai@localhost ', phone: 5 })).toBe('support+ai@localhost');
    expect(aiSupportContact({ email: ' support@example.test ', phone: 5 })).toBe('support@example.test');
  });

  it('localize known save refusals, including permission, with a full stop', () => {
    expect(aiSaveRefusal('Permission required: AI ceiling and alerts', false)).toBe('Not saved: permission to manage AI use is required.');
    expect(aiSaveRefusal('Permission required: AI ceiling and alerts', true)).toContain('لم يُحفظ:');
    expect(aiSaveRefusal('The ceiling is 0 to 10,000,000 riyals, to the halala', false)).toMatch(/\.$/);
    expect(aiSaveRefusal('Choose active people only', true)).toBe('اختر أشخاصًا نشطين فقط.');
    expect(aiSaveRefusal('Another database refusal', false)).toBeNull();
  });

  it('say why a working feature waits, and what it means for the WhatsApp assistant', () => {
    expect(blockedText('budget_reached', false)).toMatch(/ceiling is reached/);
    expect(blockedText('budget_tight', false)).toMatch(/too little is left/);
    expect(blockedText('budget_tight', false, 'whatsapp_assistant')).toMatch(/Chats go to your team/);
    expect(blockedText('hourly_cap', true)).toContain('الساعة');
    expect(blockedText(null, false)).toBe('');
  });

  it('mark what is not charged, and why', () => {
    expect(classText('billable', false)).toBe('Charged');
    expect(classText('failed', false)).toMatch(/not charged/);
    expect(classText('unknown', false)).toMatch(/not charged/);
    expect(classText('priced_late', false)).toMatch(/not charged/);
    expect(classText('wassel', true)).toContain('غير محتسب');
    expect(classText(null, false)).toBe('Being checked');
  });

  it('never show a real amount as zero, and group thousands', () => {
    const nbsp = '\u{00a0}';
    expect(aiSar(0.003, false)).toBe(`under SAR${nbsp}0.01`);
    expect(aiSar(0.003, true)).toBe(`أقل من 0.01${nbsp}ر.س\u061c`);
    expect(aiSar(0, false)).toBe(`SAR${nbsp}0.00`);
    expect(aiSar(1234.5, false)).toBe(`SAR${nbsp}1,234.50`);
    expect(aiSar(null, false)).toBe('—');
    expect(countText(12345, false)).toBe('12,345');
  });

  it('date an instant in Riyadh, not by its UTC day', () => {
    expect(instantDay('2026-11-30T22:30:00Z', false)).toBe('1 Dec 2026');
    expect(instantDay(null, false)).toBe('—');
  });

  it('format the cap retry as a full Riyadh date and time with Latin digits', () => {
    const retry = '2026-12-01T00:00:00Z';
    const now = new Date('2026-11-11T12:00:00Z');
    expect(formatRiyadhDateTime(retry, false, now)).toBe('Tuesday 1 December, 3:00 AM');
    expect(formatRiyadhDateTime(retry, true, now)).toBe('الثلاثاء 1 ديسمبر · 3:00 ص');
    expect(formatRiyadhDateTime(retry, false, new Date('2025-11-11T12:00:00Z'))).toBe('Tuesday 1 December 2026, 3:00 AM');
    expect(formatRiyadhDateTime(retry, true, new Date('2025-11-11T12:00:00Z'))).toBe('الثلاثاء 1 ديسمبر 2026 · 3:00 ص');
    expect(formatRiyadhDateTime(retry, true, now)).not.toMatch(/[٠-٩]/);
    expect(formatRiyadhDateTime(retry, false, now)).not.toContain('00:00 UTC');
    expect(formatRiyadhDateTime('not-a-date', false, now)).toBe('');
  });

  it('name a month without slipping across time zones', () => {
    expect(monthText('2026-11-01', false)).toBe('November 2026');
    expect(monthText('2026-12-01', false)).toBe('December 2026');
  });

  it('localizes read failures without exposing transport or SQL diagnostics', () => {
    for (const isAr of [false, true]) {
      const transport = aiReadError(new TypeError('Failed to fetch invoice select * from private_ledger'), isAr, 'invoice');
      expect(transport).toMatch(isAr ? /أعد المحاولة/ : /retry/);
      expect(transport).not.toMatch(/Failed to fetch|select|private_ledger/);
      expect(aiReadError(new Error('Permission required: ai.usage_view'), isAr)).toMatch(isAr ? /مشرف/ : /admin/);
      expect(aiReadError(new Error('Permission required: ai.usage_view'), isAr)).not.toMatch(/ai\.usage_view/);
      expect(aiReadError(new Error('no_such_invoice'), isAr, 'invoice')).toMatch(isAr ? /لم نجد هذه الفاتورة/ : /invoice was not found/);
      const unknown = aiReadError({ secret: 'database diagnostics' }, isAr, 'payment');
      expect(unknown).toMatch(isAr ? /حالة الدفع/ : /payment status/);
      expect(unknown).not.toMatch(/secret|database diagnostics/);
    }
  });
});
