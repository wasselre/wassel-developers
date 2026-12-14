import { describe, expect, it } from 'vitest';
import {
  cancelledDuesDetail, dueRefundState, paidOnSchedule, refundAmount, refundCode, refundDecisionWaits, refundedWaits, refundFeeBack, refundFloor, refundMin,
  refundPreview, refundRecorded, refundRefusal, refundReviews,
} from './refundReviews';

describe('refund review after a cancelled lease (20261208670000)', () => {
  it('reads the rent read’s refund_reviews, and none from an older read', () => {
    expect(refundReviews({})).toEqual([]);
    const rows = refundReviews({ refund_reviews: [{ id: 7, lease_id: 'l1', number: 'L-1', lease_status: 'cancelled', unit: 'U 1', tenant: 'T', kind: 'rent', due_on: '2026-12-01', amount: '1000', paid: '400', left: '600', flagged_at: '2026-12-08T10:00:00Z' }] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: '7', lease_id: 'l1', number: 'L-1', paid: 400, left: 600 });
  });

  it('needs a decision and a note before it saves', () => {
    expect(refundDecisionWaits('', 'x')?.[1]).toMatch(/decision/);
    expect(refundDecisionWaits('refunded', '  ')?.[1]).toMatch(/note/);
    expect(refundDecisionWaits('kept', 'Agreed compensation')).toBeUndefined();
  });

  it('words the database’s refusals', () => {
    for (const code of ['refund_decided', 'refund_not_flagged', 'reason_required', 'refund_decision', 'due_not_found']) {
      const w = refundRefusal(new Error(code + ': x'));
      expect(w, code).toBeDefined();
      expect(w![0], code).toMatch(/[؀-ۿ]/);
      expect(w![1], code).not.toMatch(/[؀-ۿ]/);
    }
    expect(refundRefusal(new Error('other: x'))).toBeUndefined();
  });

  it('a schedule due says it waits for refund review until decided', () => {
    expect(dueRefundState({})).toBeNull();
    expect(dueRefundState({ refund_review_at: '2026-12-08' })).toBe('waiting');
    expect(dueRefundState({ refund_review_at: '2026-12-08', refund_decision: 'kept', refund_decided_at: '2026-12-09' })).toBe('kept');
  });

  it('counts the paid dues a cancel would keep, when the schedule is read', () => {
    expect(paidOnSchedule(null)).toBeNull();
    expect(paidOnSchedule([{ allocated: 400 }, { allocated: 0 }, { allocated: 100, cancelled: true }, { allocated: '250.5' }])).toEqual({ count: 2, amount: 650.5 });
  });

  it('reads the lease history’s cancelled-dues details', () => {
    expect(cancelledDuesDetail({ cancelled: 3, kept: 1, refund_review: 400 })).toEqual({ cancelled: 3, kept: 1, paid: 400 });
    expect(cancelledDuesDetail(null)).toBeNull();
    expect(cancelledDuesDetail({ from: 1 })).toBeNull();
  });

  it('reads a typed refund amount with at most two decimals', () => {
    expect(refundAmount('1,234.50')).toBe(1234.5);
    expect(refundAmount('٣٠٠٫٢٥')).toBe(300.25);
    expect(refundAmount('1.234')).toBeNull();
    expect(refundAmount('')).toBeNull();
  });

  it('scales what «refunded» does by amount / paid (20261208910000)', () => {
    const back = refundFeeBack({ paid: 400, fee: 32, vat: 4.8, total: 36.8, rent_vat: 0, owners: [
      { party_id: 'a', name: 'A', rent: 240, fee: 22.08 }, { party_id: 'b', name: 'B', rent: 160, fee: 14.72 }] })!;
    const all = refundPreview(back, 400, 400);
    expect(all).toMatchObject({ fee: 36.8, vat: 4.8, kept: 0, creditNote: true });
    const part = refundPreview(back, 300, 400);
    expect(part.owners).toEqual([{ party_id: 'a', name: 'A', rent: 180, fee: 16.56 }, { party_id: 'b', name: 'B', rent: 120, fee: 11.04 }]);
    expect(part).toMatchObject({ fee: 27.6, vat: 3.6, kept: 100, creditNote: true });
    const noFee = refundPreview(refundFeeBack({ paid: 400, fee: 0, vat: 0, total: 0, rent_vat: 0, owners: [{ party_id: 'a', name: 'A', rent: 400, fee: 0 }] })!, 400, 400);
    expect(noFee.creditNote).toBe(false);
    expect(refundPreview(refundFeeBack({ paid: 115, total: 0, rent_vat: 15, owners: [] })!, 23, 115)).toMatchObject({ vat: 3, creditNote: true });
  });

  it('«refunded» waits for the amount, the day, the reference and, when VAT goes back, the credit note', () => {
    const f = { amount: '400', paid: 400, paidOn: '2026-12-08', today: '2026-12-08', reference: 'TRF-1', creditNeeded: true, creditNote: 'CN-1' };
    expect(refundedWaits(f)).toBeUndefined();
    expect(refundedWaits({ ...f, amount: '400.01' })?.[1]).toMatch(/refund/);
    expect(refundedWaits({ ...f, amount: '0' })?.[1]).toMatch(/refund/);
    expect(refundedWaits({ ...f, paidOn: '2026-12-09' })?.[1]).toMatch(/day/);
    expect(refundedWaits({ ...f, reference: ' ' })?.[1]).toMatch(/reference/);
    // RV-T20-1: not before the lease was cancelled.
    expect(refundedWaits({ ...f, from: '2026-12-08', paidOn: '2026-12-07' })?.[1]).toMatch(/cancelled or ended/);
    expect(refundedWaits({ ...f, from: '2026-12-08' })).toBeUndefined();
    expect(refundFloor('2026-12-07T22:30:00Z')).toBe('2026-12-08');
    expect(refundFloor(null)).toBe('');
    // TEST check of 14 Dec and M1: the server's floor (end day, receipt day) wins; the flag day only when it is not read.
    expect(refundMin(refundFeeBack({ paid: 10, refund_floor: '2026-12-13' }), '2026-12-07T22:30:00Z')).toBe('2026-12-13');
    expect(refundMin(refundFeeBack({ paid: 10, refund_floor: '2026-12-01' }), '2026-12-07T22:30:00Z')).toBe('2026-12-01');
    expect(refundMin(refundFeeBack({ paid: 10 }), '2026-12-07T22:30:00Z')).toBe('2026-12-08');
    expect(refundMin(null, '2026-12-07T22:30:00Z')).toBe('2026-12-08');
    expect(refundedWaits({ ...f, creditNote: '' })?.[1]).toMatch(/credit note/);
    expect(refundedWaits({ ...f, creditNeeded: false, creditNote: '' })).toBeUndefined();
  });

  it('reads what a «refunded» decision recorded', () => {
    expect(refundRecorded({ decision: 'kept' })).toBeNull();
    expect(refundRecorded({ decision: 'refunded', refunded: 300, fee_returned: { fee: 24, vat: 3.6, total: 27.6, owners: [{ name: 'A', amount: 16.56 }, { name: 'B', amount: 0 }] } }))
      .toEqual({ refunded: 300, vat: 3.6, owners: [{ name: 'A', amount: 16.56 }] });
    expect(refundCode(new Error('credit_note_required: x'))).toBe('credit_note_required');
  });
});
