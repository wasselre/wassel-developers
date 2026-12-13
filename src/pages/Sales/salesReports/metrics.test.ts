import { describe, expect, it } from 'vitest';
import type { AppRecord } from '@/types';
import { computeSalesReport, type SalesData, type Filters } from './metrics';
const row = (id: string, data: AppRecord['data']): AppRecord => ({ id, model_id: 'model', created_at: '2026-10-08', updated_at: '2026-10-08', data });
const empty = (): SalesData => ({ clients: [], followups: [], appointments: [], visits: [], reservations: [] });
const all: Filters = { from: '', to: '', rep: '', source: '', project: '' };
const now = Date.parse('2026-10-08T12:00:00Z');
describe('Sales reporting evidence', () => {
  it('does not manufacture sales value from closed-won clients, drafts, expired or undated sales', () => {
    const data = empty(); data.clients = [row('c', { client_stage: 'مغلق ناجح' })];
    data.reservations = [row('draft', { reservation_status: 'draft', agreed_price: 900 }), row('sold', { reservation_status: 'sold', sold_at: '2026-10-02', agreed_price: 100 }), row('undated', { reservation_status: 'sold', agreed_price: 500 }), row('expired', { reservation_status: 'confirmed', expires_at: '2026-10-01' })];
    const r = computeSalesReport(data, all, now);
    expect(r.soldValue).toBe(100); expect(r.sold.map(r => r.id)).toEqual(['sold']); expect(r.confirmed).toHaveLength(0); expect(r.expired).toHaveLength(1);
  });
  it('keeps client snapshot independent of imports and excludes undated/out-of-range events in Riyadh dates', () => {
    const data = empty(); data.clients = [row('c', { client_stage: 'جديد' })];
    data.visits = [row('v', { client_id: 'c', scheduled_datetime: '2026-10-01T22:00:00Z' }), row('missing', { client_id: 'c' }), row('old', { client_id: 'c', scheduled_datetime: '2026-09-01' })];
    const r = computeSalesReport(data, { ...all, from: '2026-10-02', to: '2026-10-02' }, now);
    expect(r.clients).toHaveLength(1); expect(r.visits.map(r => r.id)).toEqual(['v']); expect(r.missingDates.visits).toBe(1);
  });
  it('counts overdue clients once and recognizes upcoming appointments and other-rep next actions', () => {
    const data = empty(); data.clients = [row('c', { client_stage: 'جديد', client_owner: 'alice' }), row('appointment', { client_stage: 'مهتم', client_owner: 'alice' }), row('retired', { client_stage: 'جديد', is_retired: true })];
    data.followups = [row('f1', { client_id: 'c', sales_rep: 'bob', followup_status: 'open', scheduled_datetime: '2026-10-01' }), row('f2', { client_id: 'c', sales_rep: 'bob', followup_status: 'open', scheduled_datetime: '2026-10-01' })];
    data.appointments = [row('a', { client_id: 'appointment', appointment_status: 'confirmed', appointment_date: '2026-10-09' })];
    expect(computeSalesReport(data, all, now).overdueClients).toHaveLength(1);
    expect(computeSalesReport(data, { ...all, rep: 'alice' }, now).overdueClients).toHaveLength(1);
    expect(computeSalesReport(data, { ...all, rep: 'alice' }, now).noAction).toHaveLength(0);
  });
  it('requires both dates for timeliness and credits the event assignee instead of current owner', () => {
    const data = empty(); data.clients = [row('c', { client_stage: 'زيارة', client_owner: 'alice' })];
    data.visits = [row('v', { client_id: 'c', sales_representative: 'bob', visit_result: 'interested' })];
    data.followups = [row('missing', { client_id: 'c', followup_status: 'completed', actual_datetime: '2026-10-02' }), row('late', { client_id: 'c', sales_rep: 'bob', followup_status: 'completed', scheduled_datetime: '2026-10-01', actual_datetime: '2026-10-02' })];
    const r = computeSalesReport(data, all, now); expect(r.measured).toHaveLength(1); expect(r.onTime).toHaveLength(0);
    expect(r.reps.find(r => r.id === 'alice')?.visits).toHaveLength(0); expect(r.reps.find(r => r.id === 'bob')?.visits).toHaveLength(1);
  });
  it('a deal that moved: the request, the confirmation and the sale each count for their own person', () => {
    const data = empty(); data.clients = [row('c', { client_stage: 'مغلق ناجح', client_owner: 'cora' })];
    data.reservations = [row('r', { client_id: 'c', sales_rep: 'cora', request_credit: 'alice', reservation_credit: 'bob', sale_credit: null, reservation_status: 'sold', sold_at: '2026-10-05', agreed_price: 100 }),
      row('kept', { client_id: 'c', sales_rep: 'cora', request_credit: 'alice', reservation_credit: 'alice', sale_credit: 'alice', reservation_status: 'sold', sold_at: '2026-10-05', agreed_price: 50 }),
      row('held', { client_id: 'c', sales_rep: 'cora', request_credit: 'alice', reservation_credit: 'bob', reservation_status: 'confirmed', confirmed_at: '2026-10-04', expires_at: '2026-12-01' })];
    const people = Object.fromEntries(computeSalesReport(data, all, now).reps.map((x) => [x.id, [x.confirmed.length, x.sold.length]]));
    expect(people).toEqual({ cora: [0, 1], alice: [0, 1], bob: [1, 0] });
    expect(computeSalesReport(data, { ...all, rep: 'alice' }, now).soldValue).toBe(50); expect(computeSalesReport(data, { ...all, rep: 'cora' }, now).soldValue).toBe(100);
    expect(computeSalesReport(data, { ...all, rep: 'bob' }, now).confirmed.map((x) => x.id)).toEqual(['held']);
    expect(computeSalesReport(data, all, now).sold).toHaveLength(2);
  });
  it('filters project/source links without double-counting clients and preserves unknown sources', () => {
    const data = empty(); data.clients = [row('c', { client_sources: ['WhatsApp'], client_stage: 'جديد' }), row('u', { client_stage: 'خاسر', lost_reason: 'price' })];
    data.visits = [row('v1', { client_id: ['c'], project_id: ['p'] }), row('v2', { client_id: 'c', project_id: 'p' })];
    const r = computeSalesReport(data, { ...all, source: 'WhatsApp', project: 'p' }, now); expect(r.clients).toHaveLength(1); expect(r.visits).toHaveLength(2);
    expect(computeSalesReport(data, { ...all, source: '__unknown' }, now).clients.map(r => r.id)).toEqual(['u']);
  });
  it('counts loss reasons by the day the client was lost, beside the period before, and leaves undated losses out of a period', () => {
    const data = empty(); const lost = (id: string, lost_at: string | null, lost_reason: string | null, more = {}) => row(id, { client_stage: 'خاسر', lost_at, lost_reason, ...more });
    data.clients = [lost('a', '2026-10-05T09:00:00Z', 'price', { main_project_id: 'p' }), lost('b', '2026-10-06T22:30:00Z', 'price'), lost('c', '2026-10-02', 'location'), lost('d', '2026-10-06', null), lost('e', null, 'price'),
      row('back', { client_stage: 'مهتم', lost_at: '2026-10-05', lost_reason: 'price' }), lost('retired', '2026-10-05', 'price', { is_retired: true })];
    const pick = (f: Partial<Filters>) => computeSalesReport(data, { ...all, ...f }, now);
    // 22:30 UTC on the 6th is the 7th in Riyadh.
    const r = pick({ from: '2026-10-04', to: '2026-10-06' });
    expect(Object.fromEntries(r.lostReasons.map(g => [g.key, [g.rows.map(c => c.id), g.previous?.map(c => c.id)]]))).toEqual({ price: [['a'], []], __unknown: [['d'], []], location: [[], ['c']] });
    expect(r.lostPeriod).toEqual({ from: '2026-10-01', to: '2026-10-03' }); expect(r.lostUndated.map(c => c.id)).toEqual(['e']);
    expect(pick({ from: '2026-10-04', to: '2026-10-07', project: 'p' }).lostReasons.map(g => [g.key, g.rows.length])).toEqual([['price', 1]]);
    const whole = pick({}); expect(whole.lostReasons[0]).toMatchObject({ key: 'price', previous: null }); expect(whole.lostReasons[0]!.rows).toHaveLength(3);
    expect(pick({ from: '2026-10-04' }).lostPeriod).toBeNull();
  });
});
