import { describe, expect, it } from 'vitest';
import type { AppModel, ModelField } from '@/types';
import { coverageSlot, coverageSpan, optionLabel, outsideCoverage, PICKER_SPAN, riyadhDayStart, missingQuickFollowupField, nextWorkingSlot, quickFollowupChanged, quickFollowupDefaults } from './QuickFollowupModal';

/** A UTC instant from a Riyadh wall-clock time (UTC+3). */
const riyadh = (wall: string) => new Date(`${wall}:00+03:00`);

/** Sales coverage 16:00–22:00 Riyadh every day, as TEST has it. */
const salesDays = (first: string, days: number) => Array.from({ length: days }, (_, i) => {
  const day = new Date(Date.parse(`${first}T00:00:00+03:00`) + i * 86_400_000 + 3 * 3600_000).toISOString().slice(0, 10);
  return { start: riyadh(`${day}T16:00`).getTime(), end: riyadh(`${day}T22:00`).getTime() };
});

describe('the suggested time follows the Sales coverage (D2-BW-1)', () => {
  it('is the first coverage window at least an hour away, on the half hour', () => {
    const windows = salesDays('2026-11-13', 3);
    expect(coverageSlot(riyadh('2026-11-14T02:50'), windows)).toBe('2026-11-14T16:00');
    expect(coverageSlot(riyadh('2026-11-14T16:10'), windows)).toBe('2026-11-14T17:30');
    // Friday is a sales day on TEST: no skipping.
    expect(coverageSlot(riyadh('2026-11-13T09:00'), windows)).toBe('2026-11-13T16:00');
    // Too late for today's window: tomorrow's start.
    expect(coverageSlot(riyadh('2026-11-14T21:20'), windows)).toBe('2026-11-15T16:00');
    expect(coverageSlot(riyadh('2026-11-20T10:00'), windows)).toBeNull();
  });
  it('the picker offers the coverage span, or the fallback hours when none is configured', () => {
    expect(coverageSpan(salesDays('2026-11-13', 3))).toEqual({ from: '16:00', to: '21:45' });
    expect(coverageSpan(null)).toEqual({ from: '10:00', to: '21:00' });
  });
});

describe('a time outside Sales coverage can still be chosen (D2-BW-4)', () => {
  it('the picker offers the whole day, and an outside time is only marked', () => {
    expect(PICKER_SPAN).toEqual({ from: '00:00', to: '23:45' });
    const windows = salesDays('2026-11-13', 3);
    expect(outsideCoverage('2026-11-14T09:00', windows)).toBe(true);
    expect(outsideCoverage('2026-11-14T16:30', windows)).toBe(false);
    expect(outsideCoverage('2026-11-14T09:00', null)).toBe(false);
    // Past the coverage that was read nothing is known: no mark.
    expect(outsideCoverage('2026-12-20T09:00', windows)).toBe(false);
  });
  it('a time earlier today, before the first window, is outside when the read started at the start of today (DG-UI-2)', () => {
    const now = riyadh('2026-11-14T06:30');
    const from = riyadhDayStart(now).getTime();
    expect(from).toBe(riyadh('2026-11-14T00:00').getTime());
    const windows = salesDays('2026-11-14', 3);
    const range = { from, to: now.getTime() + 14 * 86_400_000 };
    expect(outsideCoverage('2026-11-14T09:00', windows, range)).toBe(true);
    expect(outsideCoverage('2026-11-14T16:30', windows, range)).toBe(false);
    // Without the range, the first window bounds what is known (the old behaviour this case guards against).
    expect(outsideCoverage('2026-11-14T09:00', windows)).toBe(false);
  });
});

describe('type labels never show a raw key', () => {
  it('reads a key as words, or uses the other language when it is a real label', () => {
    expect(optionLabel({ value: 'no_show_recovery_call', label_ar: 'استعادة بعد عدم الحضور', label_en: 'no_show_recovery_call' }, false)).toBe('No show recovery call');
    expect(optionLabel({ value: 'no_show_recovery_call', label_ar: 'استعادة بعد عدم الحضور', label_en: 'no_show_recovery_call' }, true)).toBe('استعادة بعد عدم الحضور');
    expect(optionLabel({ value: 'x_y', label_ar: '', label_en: 'WhatsApp follow-up' }, true)).toBe('WhatsApp follow-up');
    expect(optionLabel({ value: 'call', label_ar: 'مكالمة', label_en: 'Call' }, false)).toBe('Call');
  });
});

describe('without coverage, the fallback is the next working slot', () => {
  it('is at least an hour away, on the half hour, in Riyadh time', () => {
    expect(nextWorkingSlot(riyadh('2026-11-15T11:10'))).toBe('2026-11-15T12:30');
    expect(nextWorkingSlot(riyadh('2026-11-15T11:30'))).toBe('2026-11-15T12:30');
  });
  it('starts at 10:00 in the morning and moves past 21:00 to the next working day', () => {
    expect(nextWorkingSlot(riyadh('2026-11-15T06:00'))).toBe('2026-11-15T10:00');
    expect(nextWorkingSlot(riyadh('2026-11-15T20:30'))).toBe('2026-11-16T10:00');
    // 2026-11-13 is a Friday: Thursday night and Friday move to Saturday.
    expect(nextWorkingSlot(riyadh('2026-11-12T22:00'))).toBe('2026-11-14T10:00');
    expect(nextWorkingSlot(riyadh('2026-11-13T12:00'))).toBe('2026-11-14T10:00');
  });
});

const field = (name: string, extra: Partial<ModelField> = {}) => ({ id: `f-${name}`, name, type: 'text', label_ar: name, label_en: name, required: false, ...extra }) as unknown as ModelField;
const model = {
  id: 'm-followups', name: 'followups',
  schema: { sections: [{ id: 's', fields: [
    field('client_id', { type: 'lookup' }), field('followup_type', { type: 'multiselect', required: true }),
    field('scheduled_datetime', { type: 'datetime', required: true }), field('sales_rep', { type: 'assignee' }),
    field('outcome_notes', { type: 'textarea' }), field('followup_status', { type: 'dropdown' }), field('stage_at_creation'),
  ] }] },
} as unknown as AppModel;

describe('what the short form starts with', () => {
  it('fills the client, its phone and open; no rep (routing assigns it, DG-BW-1) and nothing internal', () => {
    const data = quickFollowupDefaults({ model, clientSlug: 'client_id', clientId: 'c1', phone: '+966500000001' });
    expect(data).toEqual({ client_id: 'c1', phone_number: '+966500000001', followup_status: 'open' });
  });

  it('names the first required field still empty (starred in the form), and none once filled', () => {
    const fields = model.schema.sections[0]!.fields.filter((f) => ['followup_type', 'scheduled_datetime'].includes(f.name));
    expect(missingQuickFollowupField(fields, { scheduled_datetime: '2026-11-15T12:30' })?.name).toBe('followup_type');
    expect(missingQuickFollowupField(fields, { followup_type: [], scheduled_datetime: '2026-11-15T12:30' })?.name).toBe('followup_type');
    expect(missingQuickFollowupField(fields, { followup_type: ['call'], scheduled_datetime: '2026-11-15T12:30' })).toBeNull();
  });
});

describe('closing asks only when something would be lost (DB-BW-6)', () => {
  const initial = { client_id: 'c1', followup_status: 'open', scheduled_datetime: '2026-11-15T12:30' };
  it('an untouched form closes; a picked type or a changed time asks first', () => {
    expect(quickFollowupChanged(initial, { ...initial })).toBe(false);
    expect(quickFollowupChanged(initial, { ...initial, sales_rep: '' })).toBe(false);
    expect(quickFollowupChanged(initial, { ...initial, followup_type: ['call'] })).toBe(true);
    expect(quickFollowupChanged(initial, { ...initial, scheduled_datetime: '2026-11-16T10:00' })).toBe(true);
  });
});
