import { describe, expect, it } from 'vitest';
import { enquiryOverdue } from './leasingLate';

const now = Date.parse('2026-12-15T10:00:00Z'), min = 60_000;
const iso = (offset: number) => new Date(now + offset).toISOString();

describe('enquiryOverdue', () => {
  it('a routed enquiry inside its reply window is due, not late', () => {
    expect(enquiryOverdue({ next_step_at: iso(-59 * min), reply_due_at: iso(1 * min) }, now)).toBe(false);
  });
  it('late once the reply deadline has passed too', () => {
    expect(enquiryOverdue({ next_step_at: iso(-61 * min), reply_due_at: iso(-1 * min) }, now)).toBe(true);
  });
  it('an enquiry with no reply deadline is late once its next step passes', () => {
    expect(enquiryOverdue({ next_step_at: iso(-1 * min), reply_due_at: null }, now)).toBe(true);
    expect(enquiryOverdue({ next_step_at: iso(5 * min) }, now)).toBe(false);
  });
  it('no next step: never late', () => {
    expect(enquiryOverdue({ next_step_at: null, reply_due_at: iso(-5 * min) }, now)).toBe(false);
  });
  it('a next step set later than the deadline waits for the next step', () => {
    expect(enquiryOverdue({ next_step_at: iso(30 * min), reply_due_at: iso(-30 * min) }, now)).toBe(false);
  });
});
