import { describe, expect, it } from 'vitest';
import { DEFAULT_SALES_PROCESS, getOutcomeConfig, validateFollowUpCompletion } from '@/lib/salesProcess';
import { liveOrSeed, usableCatalog } from './liveCatalog';

describe('live catalog for completion screens', () => {
  it('uses the live catalog when usable and keeps seed types it lacks; falls back to the seed otherwise', () => {
    const live = structuredClone(DEFAULT_SALES_PROCESS);
    const booking = live.followup_types.find((t) => t.type === 'appointment_booking_call')!;
    // An admin removed "Contact later" and made notes required on "Interested".
    booking.allowed_outcomes = booking.allowed_outcomes.filter((o) => o.value !== 'recontact_later');
    booking.allowed_outcomes.find((o) => o.value === 'interested')!.requires = { actual_datetime: true, outcome_notes: true };
    live.followup_types = live.followup_types.filter((t) => t.type !== 'promised_answer');
    const cfg = liveOrSeed(live);
    expect(getOutcomeConfig('appointment_booking_call', 'recontact_later', cfg)).toBeUndefined();
    expect(getOutcomeConfig('appointment_booking_call', 'recontact_later')).toBeDefined();
    expect(getOutcomeConfig('promised_answer', 'answer_given', cfg)).toBeDefined();
    const v = validateFollowUpCompletion({ followupType: 'appointment_booking_call', selectedOutcome: 'interested', draft: { actual_datetime: new Date().toISOString() }, config: cfg });
    expect(v.ok).toBe(false);
    expect(v.hardErrors.map((e) => e.field)).toContain('outcome_notes');
    expect(usableCatalog(null)).toBe(false);
    expect(usableCatalog({ stages: [], followup_types: [{ type: 'x' }] })).toBe(false);
    expect(liveOrSeed({ broken: true })).toBe(DEFAULT_SALES_PROCESS);
  });
});
