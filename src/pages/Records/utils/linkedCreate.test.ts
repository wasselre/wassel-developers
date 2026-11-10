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
