import { describe, expect, it } from 'vitest';
import type { FollowupTask } from './myWork';
import { ALL_KINDS, callKind, kindTabs, whatsappKind } from './taskKinds';

const task = (id: string, extra: Partial<FollowupTask> = {}): FollowupTask => ({
  followupId: id, clientId: null, clientName: id, phone: '', typeKey: 'whatsapp_follow_up', channel: 'whatsapp',
  scheduledISO: null, followupStatus: 'open', whatsappState: null, clientMessagedAt: null, result: null, priority: null,
  salesRep: null, bucket: 'today', createdAtISO: null, clientStage: null, clientCreatedAtISO: null, listBadge: null,
  campaignDay: null, campaignRepliedAt: null, firstCall: false, callSlot: null, clientCalledAt: null, callerKind: null,
  recontactLater: false, nextActionRule: null, ...extra,
});

describe('callKind', () => {
  it('names a call task by its follow-up type', () => {
    expect(callKind(task('a', { typeKey: 'appointment_booking_call', channel: 'call' }))).toMatchObject({ key: 'appointment_booking_call', ar: 'مكالمة حجز موعد' });
    expect(callKind(task('b', { typeKey: 'maintenance_request', channel: 'call' }))).toMatchObject({ ar: 'طلب صيانة' });
    expect(callKind(task('c', { typeKey: 'made_up_type' }))).toMatchObject({ key: 'made_up_type', ar: 'made_up_type' });
    expect(callKind(task('d', { typeKey: null })).key).toBe('other');
  });
});

describe('whatsappKind', () => {
  it('classifies a WhatsApp follow-up by why it was booked', () => {
    const kind = (extra: Partial<FollowupTask>) => whatsappKind(task('x', extra)).key;
    expect(kind({ nextActionRule: 'catalog:appointment_booking_call.interested' })).toBe('interested');
    expect(kind({ nextActionRule: 'catalog:whatsapp_follow_up.interested' })).toBe('interested');
    expect(kind({ nextActionRule: 'sequence:unknown_interest:step2' })).toBe('never_reached');
    expect(kind({ nextActionRule: 'sequence:interested_silent:step1' })).toBe('went_quiet');
    expect(kind({ nextActionRule: 'catalog:whatsapp_follow_up.no_response' })).toBe('no_response');
    expect(kind({ nextActionRule: 'catalog:missed_call_callback.no_answer' })).toBe('callback');
    expect(kind({ nextActionRule: 'catalog:appointment_booking_call.recontact_later', recontactLater: true })).toBe('recontact');
    expect(kind({})).toBe('other');
  });

  it('puts a client who replied in «replied», whatever booked the task', () => {
    expect(whatsappKind(task('a', { whatsappState: 'replied', nextActionRule: 'sequence:unknown_interest:step1' })).key).toBe('replied');
    expect(whatsappKind(task('b', { clientMessagedAt: '2026-10-18T08:00:00Z' })).key).toBe('replied');
  });

  it('names a task of another WhatsApp type by its type', () => {
    expect(whatsappKind(task('a', { typeKey: 'appointment_reminder' })).key).toBe('appointment_reminder');
  });
});

describe('kindTabs', () => {
  it('starts with «all», follows the sales-process order, hides empty kinds, «other» last', () => {
    const tasks = [
      task('1', { typeKey: 'follow_up_call_after_visit', channel: 'call' }),
      task('2', { typeKey: 'appointment_booking_call', channel: 'call' }),
      task('3', { typeKey: 'appointment_booking_call', channel: 'call' }),
      task('4', { typeKey: null, channel: 'call' }),
      task('5', { typeKey: 'no_show_recovery_call', channel: 'call' }),
    ];
    const tabs = kindTabs(tasks, callKind);
    expect(tabs.map((t) => [t.key, t.count])).toEqual([
      [ALL_KINDS, 5],
      ['appointment_booking_call', 2],
      ['no_show_recovery_call', 1],
      ['follow_up_call_after_visit', 1],
      ['other', 1],
    ]);
  });

  it('orders WhatsApp reasons with «replied» first', () => {
    const tasks = [
      task('1', { nextActionRule: 'sequence:unknown_interest:step1' }),
      task('2', { nextActionRule: 'catalog:appointment_booking_call.interested' }),
      task('3', { whatsappState: 'replied' }),
    ];
    expect(kindTabs(tasks, whatsappKind).map((t) => t.key)).toEqual([ALL_KINDS, 'replied', 'interested', 'never_reached']);
  });
});
