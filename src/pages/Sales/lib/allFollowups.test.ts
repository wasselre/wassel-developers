import { describe, expect, it } from 'vitest';
import type { AppRecord } from '@/types';
import { buildFollowupRows, countByWhen, EMPTY_FILTERS, filterFollowupRows } from './allFollowups';

const NOW = Date.parse('2026-10-13T09:00:00Z'); // 12:00 Riyadh
const rec = (id: string, data: Record<string, unknown>, updated = '2026-10-12T10:00:00Z') =>
  ({ id, model_id: 'fu', data, created_at: updated, updated_at: updated }) as unknown as AppRecord;
const clients = new Map<string, AppRecord>([
  ['c1', rec('c1', { client_name: 'نوف', phone_number: '+966500709070' })],
  ['c2', rec('c2', { client_name: 'Ali', phone_number: '+966595955941' })],
]);
const followups = [
  rec('done', { client_id: 'c1', followup_status: 'completed', followup_type: ['appointment_booking_call'], call_result: 'interested',
    actual_datetime: '2026-10-12T12:00:00Z', scheduled_datetime: '2026-10-11T07:00:00Z', sales_rep: 'ahmed', outcome_notes: 'ترغب ببيانات المشروع' }),
  rec('late', { client_id: 'c2', followup_status: 'open', followup_type: ['appointment_booking_call'], scheduled_datetime: '2026-10-12T07:00:00Z', sales_rep: 'ahmed', call_list_badge: 'مهتمين مشروع سما' }),
  rec('today', { client_id: 'c1', followup_status: 'open', followup_type: ['whatsapp_follow_up'], scheduled_datetime: '2026-10-13T18:00:00Z' }),
  rec('next', { client_id: 'c2', followup_status: 'open', followup_type: ['whatsapp_follow_up'], scheduled_datetime: '2026-10-14T07:00:00Z', sales_rep: 'ahmed' }),
  rec('gone', { client_id: 'c2', followup_status: 'cancelled', followup_type: ['appointment_booking_call'], scheduled_datetime: '2026-10-10T07:00:00Z', cancelled_at: '2026-10-13T07:00:00Z' }),
];
// A task closed by booking an appointment from it.
const bookedTask = rec('booked', { client_id: 'c1', followup_status: 'cancelled', cancel_reason: 'appointment_booked', followup_type: ['appointment_booking_call'],
  scheduled_datetime: '2026-10-13T07:00:00Z', cancelled_at: '2026-10-13T10:48:57Z', sales_rep: 'ahmed' });
const rows = buildFollowupRows(followups, clients, NOW);
const ids = (f: Partial<typeof EMPTY_FILTERS>) => filterFollowupRows(rows, { ...EMPTY_FILTERS, ...f }).map((r) => r.id);

describe('all follow-ups', () => {
  it('sorts each follow-up into past, current (late or today) and upcoming', () => {
    expect(Object.fromEntries(rows.map((r) => [r.id, r.when]))).toEqual({ done: 'past', late: 'current', today: 'current', next: 'upcoming', gone: 'past' });
    expect(countByWhen(rows)).toEqual({ past: 2, current: 2, upcoming: 1 });
  });

  it('finds a client by name, by any phone format, or by a word in the notes', () => {
    expect(ids({ search: 'نوف' }).sort()).toEqual(['done', 'today']);
    expect(ids({ search: '0595955941' }).sort()).toEqual(['gone', 'late', 'next']);
    expect(ids({ search: 'بيانات' })).toEqual(['done']);
  });

  it('finds a client by phone typed with Arabic digits, partly, or with spaces and the country code', () => {
    const ali = ['gone', 'late', 'next'];
    expect(ids({ search: '٠٥٩٥٩٥٥٩٤١' }).sort()).toEqual(ali);
    expect(ids({ search: '0595' }).sort()).toEqual(ali);
    expect(ids({ search: '+966 59 595 5941' }).sort()).toEqual(ali);
    expect(ids({ search: '966595955941' }).sort()).toEqual(ali);
    expect(ids({ search: '0599999999' })).toEqual([]);
  });

  it('filters by status, type, rep, result and date range', () => {
    expect(ids({ status: 'cancelled' })).toEqual(['gone']);
    expect(ids({ status: 'open', type: 'whatsapp_follow_up' }).sort()).toEqual(['next', 'today']);
    expect(ids({ rep: '-' }).sort()).toEqual(['gone', 'today']);
    expect(ids({ result: 'interested' })).toEqual(['done']);
    expect(ids({ from: '2026-10-13', to: '2026-10-13' }).sort()).toEqual(['gone', 'today']);
  });

  it('lists coming work soonest first and done work most recent first', () => {
    expect(ids({ when: 'current' })).toEqual(['late', 'today']);
    expect(ids({ when: 'past' })).toEqual(['gone', 'done']);
  });

  it('keeps the call list badge', () => {
    expect(rows.find((r) => r.id === 'late')?.badge).toBe('مهتمين مشروع سما');
  });

  it('counts a task closed by booking an appointment as done with the result «تم حجز موعد»', () => {
    const all = buildFollowupRows([...followups, bookedTask], clients, NOW);
    const [row] = all.filter((r) => r.id === 'booked');
    expect(row).toMatchObject({ status: 'completed', result: 'appointment_booked', when: 'past', dateISO: '2026-10-13T10:48:57Z' });
    const pick = (f: Partial<typeof EMPTY_FILTERS>) => filterFollowupRows(all, { ...EMPTY_FILTERS, ...f }).map((r) => r.id);
    expect(pick({ result: 'appointment_booked', from: '2026-10-13' })).toEqual(['booked']);
    expect(pick({ status: 'completed', from: '2026-10-13' })).toContain('booked');
    expect(pick({ status: 'cancelled' })).not.toContain('booked');
  });
});
