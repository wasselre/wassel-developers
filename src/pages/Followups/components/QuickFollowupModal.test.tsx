import { describe, expect, it } from 'vitest';
import type { AppModel, ModelField } from '@/types';
import { missingQuickFollowupField, nextWorkingSlot, quickFollowupChanged, quickFollowupDefaults } from './QuickFollowupModal';

/** A UTC instant from a Riyadh wall-clock time (UTC+3). */
const riyadh = (wall: string) => new Date(`${wall}:00+03:00`);

describe('the suggested follow-up time is the next working slot (DB-BW-5)', () => {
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
    field('notes', { type: 'textarea' }), field('followup_status', { type: 'dropdown' }), field('stage_at_creation'),
  ] }] },
} as unknown as AppModel;

describe('what the short form starts with', () => {
  it('fills the client, its phone, open, the client\'s owner and the next working slot; nothing internal', () => {
    const data = quickFollowupDefaults({ model, clientSlug: 'client_id', clientId: 'c1', phone: '+966500000001', salesRep: 'u-owner', now: riyadh('2026-11-15T11:10') });
    expect(data).toEqual({
      client_id: 'c1', phone_number: '+966500000001', followup_status: 'open', sales_rep: 'u-owner', scheduled_datetime: '2026-11-15T12:30',
    });
  });

  it('names the first required field still empty (starred in the form), and none once filled', () => {
    const fields = model.schema.sections[0]!.fields.filter((f) => ['followup_type', 'scheduled_datetime', 'sales_rep', 'notes'].includes(f.name));
    expect(missingQuickFollowupField(fields, { scheduled_datetime: '2026-11-15T12:30' })?.name).toBe('followup_type');
    expect(missingQuickFollowupField(fields, { followup_type: [], scheduled_datetime: '2026-11-15T12:30' })?.name).toBe('followup_type');
    expect(missingQuickFollowupField(fields, { followup_type: ['call'], scheduled_datetime: '2026-11-15T12:30' })).toBeNull();
  });
});

describe('closing asks only when something would be lost (DB-BW-6)', () => {
  const initial = { client_id: 'c1', followup_status: 'open', scheduled_datetime: '2026-11-15T12:30' };
  it('an untouched form closes; a picked type or typed note asks first', () => {
    expect(quickFollowupChanged(initial, { ...initial })).toBe(false);
    expect(quickFollowupChanged(initial, { ...initial, notes: '' })).toBe(false);
    expect(quickFollowupChanged(initial, { ...initial, followup_type: ['call'] })).toBe(true);
    expect(quickFollowupChanged(initial, { ...initial, notes: 'اتصل بعد الظهر' })).toBe(true);
    expect(quickFollowupChanged(initial, { ...initial, scheduled_datetime: '2026-11-16T10:00' })).toBe(true);
  });
});
