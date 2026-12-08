import { describe, expect, it } from 'vitest';
import {
  cancelledDuesDetail, dueRefundState, paidOnSchedule, refundDecisionWaits, refundRefusal, refundReviews,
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
});
