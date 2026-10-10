import { describe, expect, it } from 'vitest';
import { byUrgency, countdown, incompleteSince, inboxUrl, isLate, noReplyError, promiseError, unhealthy, type ChannelHealth, type Obligation } from './responses';

const at = (s: string) => Date.parse(s);
const ob = (over: Partial<Obligation>): Obligation => ({
  id: 'x', channel: 'whatsapp', company_number: 'manychat:1', customer_phone: '966500000000', client_id: null, client_name: null, client_stage: null,
  owner_user_id: null, first_arrival_at: '2027-01-03T07:00:00Z', last_arrival_at: '2027-01-03T07:00:00Z', due_at: '2027-01-03T07:05:00Z', status: 'open',
  coverage: 'customer_service', outside_hours: false, assigned_user_id: null, backup_user_id: null, messages: 1, preview: null, manychat_contact_id: null,
  exception: null, mine: true, ...over,
});
const health = (over: Partial<ChannelHealth>): ChannelHealth => ({ channel_key: 'manychat_collector', label_en: 'Collector', label_ar: 'الجامع', enabled: true,
  last_ok_at: '2027-01-03T07:20:00Z', error: null, status: 'ok', detail: {}, ...over });

describe('Level Zero response helpers', () => {
  it('counts down to the deadline and past it', () => {
    expect(countdown('2027-01-03T07:05:00Z', at('2027-01-03T07:02:30Z'))).toEqual({ overdue: false, label: '2:30', seconds: 150 });
    expect(countdown('2027-01-03T07:05:00Z', at('2027-01-03T07:06:05Z'))).toEqual({ overdue: true, label: '1:05', seconds: -65 });
    expect(countdown('2027-01-03T16:05:00Z', at('2027-01-03T06:00:00Z'))?.label).toBe('10:05:00');
    expect(countdown(null, 0)).toBeNull();
  });

  it('treats an open obligation past its deadline as late before the tick runs', () => {
    expect(isLate(ob({}), at('2027-01-03T07:04:59Z'))).toBe(false);
    expect(isLate(ob({}), at('2027-01-03T07:05:00Z'))).toBe(true);
    expect(isLate(ob({ status: 'late_open' }), 0)).toBe(true);
    expect(isLate(ob({ due_at: null }), at('2030-01-01T00:00:00Z'))).toBe(false);
  });

  it('orders late work first, then by deadline, then the oldest message', () => {
    const now = at('2027-01-03T07:06:00Z');
    const list = [
      ob({ id: 'later', due_at: '2027-01-03T08:00:00Z' }),
      ob({ id: 'late', due_at: '2027-01-03T07:05:00Z' }),
      ob({ id: 'none', due_at: null }),
      ob({ id: 'soon', due_at: '2027-01-03T07:30:00Z' }),
    ].sort(byUrgency(now));
    expect(list.map((o) => o.id)).toEqual(['late', 'soon', 'later', 'none']);
  });

  it('validates "no reply needed" like the database', () => {
    expect(noReplyError('', '', false)).toMatch(/Choose/);
    expect(noReplyError('other', '  ', false)).toMatch(/note/);
    expect(noReplyError('other', 'Asked about rent', false)).toBeNull();
    expect(noReplyError('thanks_or_emoji', '', true)).toBeNull();
  });

  it('validates a promise: future time and what will be sent', () => {
    const now = at('2027-01-03T07:00:00Z');
    expect(promiseError('2027-01-03T06:59:00Z', 'Price list', now, false)).toMatch(/future/);
    expect(promiseError('2027-01-03T09:00:00Z', ' ', now, false)).toMatch(/get back with/);
    expect(promiseError('2027-01-03T09:00:00Z', 'Price list', now, false)).toBeNull();
  });

  it('shows "data may be incomplete" only for enabled channels that are stale or failing', () => {
    expect(incompleteSince([health({}), health({ enabled: false, status: 'off' })], 'Asia/Riyadh', false)).toBeNull();
    const list = [health({ status: 'stale', last_ok_at: '2027-01-03T07:20:00Z' }), health({ channel_key: 'b', status: 'error', last_ok_at: '2027-01-03T09:00:00Z' })];
    expect(unhealthy(list)).toHaveLength(2);
    expect(incompleteSince(list, 'Asia/Riyadh', false)).toBe('Data may be incomplete since 10:20');
    expect(incompleteSince([health({ status: 'stale', last_ok_at: null })], 'Asia/Riyadh', false)).toBe('Data may be incomplete.');
  });

  it('links unlinked conversations to the unified inbox', () => {
    expect(inboxUrl('123')).toBe('/sales-workspace/whatsapp?source=unified&contact=123');
    expect(inboxUrl(null)).toBeNull();
  });
});
