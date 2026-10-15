import { describe, expect, it } from 'vitest';
import { branches, NO_BUTTON, select } from './report';
import type { BroadcastRecipient, BroadcastTotals } from './client';

const base = (id: string, over: Partial<BroadcastRecipient> = {}): BroadcastRecipient => ({
  contact_id: id, client_id: `c-${id}`, in_app_list: true, name: id, phone: null, tag_status: 'tagged', response: 'unknown', groups: [],
  mc: { known: false, sent: false, delivered: false, read: false, clicked: false, last_interaction_at: null },
  message_at: null, message_error: null, anchor_at: '2026-10-14T15:30:00Z', anchor_source: 'manychat_send', window_end: '2026-10-21T15:30:00Z',
  taps: [], tap_count: 0, first_tap_at: null, typed: 0, bot_replies: 0, first_reply_at: null, staff_reply_after_typed: false,
  bot_events: [], linked_requests: [], first_request_at: null, sales_request: false, interest: false,
  calls: { inbound: 0, inbound_connected: 0, outbound: 0, outbound_connected: 0, after_request: 0, last_at: null },
  booked: [], visits: [], reservations: [], prior: { open_appointment: false, visit: false, reservation: false },
  linked_tasks: [], open_tasks: 0, checked_at: null, pending_check: false, client: null, ...over,
});
const tap = (caption: string) => ({ caption, at: '2026-10-14T15:31:00Z' });
const totals = { button_options: ['بيانات المشروع', 'حجز موعد زيارة', 'تحدث مع المبيعات'] } as BroadcastTotals;
const recipients = [
  base('1', { taps: [tap('بيانات المشروع'), tap('حجز موعد زيارة'), tap('حجز موعد زيارة')], tap_count: 3, response: 'responded',
    booked: [{ id: 'a', created_at: '', date: null, status: 'scheduled', linked: true }] }),
  base('2', { taps: [tap('بيانات المشروع')], tap_count: 1, response: 'responded', calls: { inbound: 0, inbound_connected: 0, outbound: 2, outbound_connected: 1, after_request: 0, last_at: null } }),
  base('3', { response: 'no_response', groups: [] }),
  base('4', { typed: 2, response: 'responded', groups: ['wrote_no_staff_reply'] }),
  base('5', { in_app_list: false, taps: [tap('بيانات المشروع')], tap_count: 1 }),
];
const report = { recipients, totals };

describe('broadcast branches', () => {
  it('counts unique clients per button and tap events apart; a client with two buttons is in both', () => {
    const b = branches(report);
    expect(b.map((x) => [x.caption, x.clients, x.taps])).toEqual([
      ['بيانات المشروع', 2, 2], ['حجز موعد زيارة', 1, 2], ['تحدث مع المبيعات', 0, 0], [null, 2, 0]]);
  });
  it('shows what the same clients did later, and which of it is linked to the broadcast', () => {
    const info = branches(report)[0];
    expect(info.later.booked).toBe(1); expect(info.linked.booked).toBe(1);
    expect(info.later.call_attempted).toBe(1); expect(info.later.reached).toBe(1);
  });
  it('leaves contacts outside the app list out of every branch', () => {
    expect(branches(report)[0].clients).toBe(2);
    expect(select(report, { outside: true }).map((r) => r.contact_id)).toEqual(['5']);
  });
});

describe('client list selection', () => {
  it('combines a button, a later activity, a response and a follow-up group', () => {
    expect(select(report, { button: 'بيانات المشروع', activity: 'booked' }).map((r) => r.contact_id)).toEqual(['1']);
    expect(select(report, { button: NO_BUTTON }).map((r) => r.contact_id)).toEqual(['3', '4']);
    expect(select(report, { response: 'no_response' }).map((r) => r.contact_id)).toEqual(['3']);
    expect(select(report, { group: 'wrote_no_staff_reply' }).map((r) => r.contact_id)).toEqual(['4']);
    expect(select(report, { activity: 'typed' }).map((r) => r.contact_id)).toEqual(['4']);
  });
});
