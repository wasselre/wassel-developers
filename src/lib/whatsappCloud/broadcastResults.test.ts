import { describe, expect, it } from 'vitest';
import { recipientMoment, recipientNumber, recipientReason, type BroadcastRecipient } from './broadcastResults';

const row = (status: BroadcastRecipient['status'], error: Record<string, unknown> | null = null, times: Partial<BroadcastRecipient> = {}): BroadcastRecipient => ({
  chat_record_id: null, chat_wid: '966501234567@c.us', name: 'Ahmad', status, error, sent_at: null, delivered_at: null, read_at: null,
  failed_at: null, replied_at: null, updated_at: '2026-12-01T10:00:00Z', ...times,
});

describe('why a recipient was not reached', () => {
  it("says Meta's reason in plain words, from a receipt's code or a send's meta_code", () => {
    expect(recipientReason(row('failed', { code: 131049, title: 'x' }), false)).toMatch(/^Meta held back this marketing message/);
    expect(recipientReason(row('failed', { code: 'META_ERROR', meta_code: 131026 }), true)).toMatch(/^لا يستقبل هذا الرقم/);
    expect(recipientReason(row('failed', { code: 131050 }), true)).toContain('أوقف العميل الرسائل التسويقية');
  });

  it('says our own refusals and the skips', () => {
    expect(recipientReason(row('failed', { code: 'LINE_NOT_ACTIVE' }), false)).toContain('not active');
    expect(recipientReason(row('skipped', { reason: 'opted_out' }), true)).toBe('لم تُرسل: طلب العميل إيقاف الرسائل.');
    expect(recipientReason(row('skipped', { reason: 'template_changed' }), false)).toBe('Left out: the template changed before their turn.');
  });

  it("keeps an unknown code visible so support can look it up, and says nothing for a message that arrived", () => {
    expect(recipientReason(row('failed', { code: 139999 }), true)).toBe('لم تصل، ولم توضح ميتا السبب (الرمز 139999).');
    expect(recipientReason(row('failed', null), false)).toBe('Not delivered; Meta gave no reason.');
    expect(recipientReason(row('read', { code: 131026 }), false)).toBeNull();
  });

  it('writes Arabic without Arabic-Indic digits', () => {
    for (const code of [131026, 131049, 131050, 130472, 131048, 132015, 139999]) {
      expect(recipientReason(row('failed', { code }), true)).not.toMatch(/[٠-٩]/);
    }
  });
});

describe('a recipient row', () => {
  it('writes a Saudi number in groups and keeps others whole', () => {
    expect(recipientNumber('966501234567@c.us')).toBe('+966 50 123 4567');
    expect(recipientNumber('15551945085@c.us')).toBe('+15551945085');
    expect(recipientNumber('bsuid:SA.12345')).toBe('SA.12345');
  });

  it("shows the time of the latest thing that happened", () => {
    expect(recipientMoment(row('read', null, { sent_at: 'a', delivered_at: 'b', read_at: 'c' }))).toBe('c');
    expect(recipientMoment(row('delivered', null, { sent_at: 'a', delivered_at: 'b' }))).toBe('b');
    expect(recipientMoment(row('read'))).toBe('2026-12-01T10:00:00Z');
    expect(recipientMoment(row('pending'))).toBeNull();
  });
});
