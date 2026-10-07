import { describe, expect, it } from 'vitest';
import { resolveMirror } from './mirrorResolver';
import { clientPaginationFixture } from '@/dev/clientPaginationFixture';
import { fieldByName, modelContainingField } from './records/largeCollections';
import type { ModelField } from '@/types';

describe('linked client display at import scale', () => {
  it('resolves every linked value, updated buckets, deleted clients and updated schema', () => {
    const fixture = clientPaginationFixture();
    const model = fixture.model('followups');
    const fields = model.schema.sections.flatMap(s => s.fields);
    const lookup = fields.find(f => f.name === 'client_id')!;
    const mirror = fields.find(f => f.type === 'mirror' && f.mirror_via_lookup_field_id === lookup.id && f.mirror_target_field_name === 'phone_number')!;
    expect(mirror).toBeDefined();
    const clients = fixture.records[fixture.model('clients').id]!;
    for (let i = 0; i < clients.length; i++) expect(resolveMirror(mirror, { client_id: clients[i]!.id }, fixture.records, fixture.models).value).toBe(`TEST-${String(i + 1).padStart(5, '0')}`);
    const last = clients[clients.length - 1]!;
    const updated = { ...fixture.records, [last.model_id]: [...clients.slice(0, -1), { ...last, data: { ...last.data, phone_number: 'Updated' } }] };
    expect(resolveMirror(mirror, { client_id: last.id }, updated, fixture.models).value).toBe('Updated');
    expect(resolveMirror(mirror, { client_id: last.id }, { ...fixture.records, [last.model_id]: clients.slice(0, -1) }, fixture.models).status).toBe('target_record_missing');
    const changedModels = structuredClone(fixture.models);
    const changed = changedModels.find(m => m.id === last.model_id)!;
    const field = changed.schema.sections.flatMap(s => s.fields).find(f => f.name === 'phone_number')!;
    field.name = 'other_phone'; // before this snapshot is used
    expect(fieldByName(fixture.model('clients'), 'phone_number')).toBeDefined();
    // Snapshot replacement invalidates the model schema index.
    const fresh = structuredClone(changed);
    expect(fieldByName(fresh, 'phone_number')).toBeUndefined();
    expect(modelContainingField(changedModels, mirror.id)?.id).toBe(model.id);
  });
  it('preserves the order and missing values in a multi-client mirror', () => {
    const fixture = clientPaginationFixture();
    const model = fixture.model('followups');
    const fields = model.schema.sections.flatMap(s => s.fields);
    const lookup = fields.find(f => f.name === 'client_id')!;
    lookup.is_multi = true;
    const mirror = fields.find(f => f.type === 'mirror' && f.mirror_via_lookup_field_id === lookup.id && f.mirror_target_field_name === 'phone_number') as ModelField;
    expect(resolveMirror(mirror, { client_id: [fixture.id(12256), 'missing', fixture.id(1000)] }, fixture.records, fixture.models).value).toEqual(['TEST-11257', undefined, 'TEST-00001']);
  });
});
