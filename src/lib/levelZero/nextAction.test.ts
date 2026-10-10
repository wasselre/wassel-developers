import { describe, expect, it } from 'vitest';
import { DEFAULT_SALES_PROCESS, getOutcomeConfig } from '@/lib/salesProcess';
import { actionDelay, actionYields, describeDelay, formatDue, fromZonedInput, outcomeProblem, withDelay, zonedInput } from './nextAction';

describe('next-action helpers', () => {
  it('reads legacy delay_days and replaces it when a unit is set', () => {
    expect(actionDelay({ delay_days: 2 })).toEqual({ value: 2, unit: 'days' });
    expect(actionDelay({ delay: { value: 30, unit: 'minutes' } })).toEqual({ value: 30, unit: 'minutes' });
    const next = withDelay({ kind: 'create_followup' as const, delay_days: 2 }, { value: 3, unit: 'days' }, '17:00');
    expect(next).toEqual({ kind: 'create_followup', delay: { value: 3, unit: 'days' }, at_time: '17:00' });
    expect(withDelay({ delay: { value: 1, unit: 'days' as const }, at_time: '09:00' }, { value: 1, unit: 'hours' }, null).at_time).toBeUndefined();
  });

  it('describes delays in both languages', () => {
    expect(describeDelay({ delay_days: 2 }, false, '10:00')).toBe('in 2 days at 10:00');
    expect(describeDelay({ delay_days: 0 }, false)).toBe('now (within coverage)');
    expect(describeDelay({ delay: { value: 30, unit: 'minutes' } }, false)).toBe('in 30 covered minutes');
    expect(describeDelay({ delay: { value: 0, unit: 'next_period' } }, false)).toBe('in the next shift period');
    expect(describeDelay({ delay: { value: -1, unit: 'at_time' } }, false, '10:00')).toBe('1 day before at 10:00');
    expect(describeDelay({ use_field: 'reschedule_contact_date' }, false)).toBe('at the time the employee picks');
    expect(describeDelay({ delay_days: 1 }, true, '10:00')).toBe('بعد 1 يوم الساعة 10:00');
  });

  it('flags dead ends the database also rejects, and accepts the seeded catalog', () => {
    for (const t of DEFAULT_SALES_PROCESS.followup_types) {
      for (const o of [...t.allowed_outcomes, ...(t.system_outcomes ?? [])]) expect(outcomeProblem(o, false), `${t.type}.${o.value}`).toBeNull();
    }
    const interested = getOutcomeConfig('appointment_booking_call', 'interested')!;
    expect(outcomeProblem({ ...interested, next_action_preview: { kind: 'none' } }, false)).toMatch(/nothing follows/);
    expect(outcomeProblem({ ...interested, next_action_preview: { kind: 'none' }, waiting: 'appointment' }, false)).toBeNull();
    const noAnswer = getOutcomeConfig('appointment_booking_call', 'no_answer')!;
    // Level Zero phase 4: two unanswered calls, then the unknown-interest sequence (was 10).
    expect(noAnswer.max_attempts).toBe(2);
    expect(noAnswer.on_max_attempts?.next_action).toMatchObject({ kind: 'start_sequence', sequence: 'unknown_interest' });
    expect(outcomeProblem({ ...noAnswer, on_max_attempts: { next_action: null } }, false)).toMatch(/maximum attempts/);
    expect(outcomeProblem({ ...noAnswer, on_max_attempts: { next_action: { kind: 'start_sequence' } } }, false)).toMatch(/maximum attempts/);
  });

  it('phase 4: sequences, continuing a step and catalog-setting delays count as next actions', () => {
    expect(actionYields({ kind: 'start_sequence', sequence: 'interested_silent' })).toBe(true);
    expect(actionYields({ kind: 'start_sequence' })).toBe(false);
    expect(actionYields({ kind: 'continue_sequence' })).toBe(true);
    expect(describeDelay({ delay_ref: 'reservation.followup_days' }, false)).toMatch(/reservation follow-up interval/);
    expect(describeDelay({ use_field: 'reschedule_contact_date', delay: { value: 0, unit: 'next_period' } }, false))
      .toBe('at the time the employee picks, else in the next shift period');
  });

  it('converts between instants and workspace wall-clock time', () => {
    expect(zonedInput('2027-01-04T13:00:00.000Z', 'Asia/Riyadh')).toBe('2027-01-04T16:00');
    expect(fromZonedInput('2027-01-04T16:00', 'Asia/Riyadh')).toBe('2027-01-04T13:00:00.000Z');
    expect(fromZonedInput('not a date', 'Asia/Riyadh')).toBeNull();
    expect(formatDue('2027-01-04T13:00:00.000Z', 'Asia/Riyadh', false)).toMatch(/16:00/);
  });
});
