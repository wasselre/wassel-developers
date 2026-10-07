import { describe, expect, it } from 'vitest';
import type { AppRecord } from '@/types';
import { computeSalesFunnel } from './analytics';

const row = (id: string, data: Record<string, unknown>): AppRecord => ({
  id, model_id: 'test', data, created_at: '2026-10-01T10:00:00Z', updated_at: '2026-10-01T10:00:00Z', version: 1,
} as AppRecord);
describe('buyer milestones', () => {
  it('does not infer visits, appointments or financing from a cash sale or lost lead', () => {
    const result = computeSalesFunnel([
      row('cash', { client_stage: 'مغلق ناجح', sales_milestones: { 'طلب حجز': '2026-10-02T10:00:00Z', 'حجز': '2026-10-03T10:00:00Z', 'مغلق ناجح': '2026-10-04T10:00:00Z' } }),
      row('lost', { client_stage: 'خاسر' }),
    ], { followups: [], now: Date.now() });
    expect(result.appointment_booking_rate.numerator).toBe(0);
    expect(result.visit_rate.numerator).toBe(0);
    expect(result.financing_started_rate.numerator).toBe(0);
    expect(result.reservation_rate.numerator).toBe(1);
    expect(result.requested_reservation_rate.numerator).toBe(1);
    expect(result.closed_won_rate.numerator).toBe(1);
    expect(result.time_to_close.value).toBe(3);
  });
  it('distinguishes a draft reservation from confirmation and a pending transfer from a win', () => {
    const result = computeSalesFunnel([row('a', { client_stage: 'مهتم' })], {
      followups: [], now: Date.now(), downstream: {
        reservations: [row('reservation', { client_id: 'a', reservation_status: 'draft' })],
        ownership: [row('transfer', { client_id: 'a', transfer_status: 'pending' })],
        appointments: [row('appointment', { client_id: 'a', appointment_status: 'scheduled' })],
      },
    });
    expect(result.requested_reservation_rate.numerator).toBe(1);
    expect(result.reservation_rate.numerator).toBe(0);
    expect(result.closed_won_rate.numerator).toBe(0);
    expect(result.appointment_booking_rate.numerator).toBe(1);
    expect(result.appointment_confirmation_rate.numerator).toBe(0);
    expect(result.visit_rate.numerator).toBe(0);
  });
  it('retains recorded visit history after a loss without counting unrelated milestones', () => {
    const result = computeSalesFunnel([row('a', { client_stage: 'خاسر', sales_milestones: { 'زيارة': '2026-10-02T10:00:00Z' } })], { followups: [], now: Date.now() });
    expect(result.visit_rate.numerator).toBe(1);
    expect(result.appointment_booking_rate.numerator).toBe(0);
    expect(result.reservation_rate.numerator).toBe(0);
  });
  it('counts a quotation request without making it a reservation request', () => {
    const result = computeSalesFunnel([row('a', { client_stage: 'زيارة' })], {
      followups: [row('request', { client_id: 'a', followup_status: 'completed', call_result: 'request_offer' })], now: Date.now(),
    });
    expect(result.offer_request_rate.numerator).toBe(1);
    expect(result.requested_reservation_rate.numerator).toBe(0);
  });
  it('uses the actual closing milestone rather than when transfer work started', () => {
    const result = computeSalesFunnel([row('a', { client_stage: 'مغلق ناجح', sales_milestones: { 'مغلق ناجح': '2026-10-05T10:00:00Z' } })], {
      followups: [], now: Date.now(), downstream: { ownership: [row('transfer', { client_id: 'a', transfer_status: 'completed' })] },
    });
    expect(result.time_to_close.value).toBe(4);
  });
});
