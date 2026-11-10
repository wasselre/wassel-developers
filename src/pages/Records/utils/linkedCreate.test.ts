import { describe, expect, it } from 'vitest';
import type { ModelField } from '@/types';
import { linkedCreateData, type LinkedCreateField } from './linkedCreate';

const field = (extra: Partial<LinkedCreateField> = {}) => ({
  id: 'f-phone', name: 'phone_number', type: 'phone', auto_link_target_field_name: 'phone_number', ...extra,
}) as ModelField as LinkedCreateField;

describe('the record a lookup creates when nothing matches', () => {
  it("carries the field's constants beside the matched value and the copied form values", () => {
    const f = field({
      auto_link_create_set_fields: [{ to: 'initial_action', value: 'none' }],
      auto_link_create_copy_fields: [{ from: 'client_name', to: 'client_name' }],
    });
    expect(linkedCreateData(f, 'phone_number', '+966551234567', { client_name: 'Sara' }))
      .toEqual({ phone_number: '+966551234567', initial_action: 'none', client_name: 'Sara' });
  });

  it('lets a typed value win over a constant, and never lets a constant replace the matched value', () => {
    const f = field({
      auto_link_create_set_fields: [{ to: 'initial_action', value: 'none' }, { to: 'phone_number', value: 'x' }, { to: '', value: 1 }],
      auto_link_create_copy_fields: [{ from: 'action', to: 'initial_action' }],
    });
    expect(linkedCreateData(f, 'phone_number', '+966551234567', { action: 'call' }))
      .toEqual({ phone_number: '+966551234567', initial_action: 'call' });
  });

  it('is the matched value alone for a field with no constants or copies', () => {
    expect(linkedCreateData(field(), 'phone_number', '+966551234567', { any: 1 })).toEqual({ phone_number: '+966551234567' });
  });
});

describe('the seeded appointments and visits phone fields', () => {
  it("give a client created from the typed phone its first action, source and the record's project", async () => {
    const { SEED_MODELS } = await import('@/data/seedModels');
    const phoneOf = (model: string) => SEED_MODELS.find((m) => m.name === model)!.schema.sections
      .flatMap((s) => s.fields)
      .find((f) => f.type === 'phone' && f.auto_link_create_if_missing) as LinkedCreateField;
    const appt = phoneOf('appointments');
    const visit = phoneOf('visits');
    expect(linkedCreateData(appt, 'phone_number', '+966551234567', { client_name: 'Sara', project_id: 'p1' }))
      .toEqual({ phone_number: '+966551234567', initial_action: 'none', creation_source: 'manual', client_name: 'Sara', main_project_id: 'p1' });
    expect(linkedCreateData(visit, 'phone_number', '+966551234567', { name: 'Huda', project_id: 'p2' }))
      .toEqual({ phone_number: '+966551234567', initial_action: 'none', creation_source: 'walk_in_visit', client_name: 'Huda', main_project_id: 'p2' });
    // A visit without a project creates the client without one.
    expect(linkedCreateData(visit, 'phone_number', '+966551234567', { name: 'Huda' })).not.toHaveProperty('main_project_id');
  });
});
