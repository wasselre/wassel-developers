import { describe, expect, it, vi } from 'vitest';
import type { AppModel, AppRecord, SaveResult } from '@/types';
import { createMissingLinkedRecords, linkedCreatedClause, linkedCreateFailureText } from './createMissingLinkedRecords';

// An appointment whose typed phone creates the client on Save when none matches.
const model = {
  id: 'm-visits',
  name: 'visits',
  schema: {
    sections: [{
      id: 's1',
      fields: [
        { id: 'f-client', name: 'client_id', type: 'lookup', lookup_model_id: 'm-clients' },
        {
          id: 'f-phone', name: 'phone', type: 'phone',
          auto_link_create_if_missing: true, auto_link_create_timing: 'on_save',
          auto_link_lookup_field_id: 'f-client', auto_link_target_field_name: 'phone_number',
          auto_link_normalize: 'phone', auto_link_create_min_length: 9,
          auto_link_create_copy_fields: [{ from: 'name', to: 'client_name' }],
          auto_link_create_set_fields: [{ to: 'initial_action', value: 'none' }],
        },
        { id: 'f-name', name: 'name', type: 'text' },
      ],
    }],
  },
} as unknown as AppModel;

const formData = { phone: '0551234567', name: 'Sara' };
const client = (phone: string): AppRecord => ({ id: 'c-existing', model_id: 'm-clients', data: { phone_number: phone }, created_at: '', updated_at: '' });

describe('a linked record created on Save', () => {
  it('is not linked or announced when the database refuses it, and says why through `failed`', async () => {
    const refusal: SaveResult = { status: 'conflict', kind: 'hard_stop', message: 'Permission required to save this record' };
    const saveRecord = vi.fn(async () => refusal);
    const res = await createMissingLinkedRecords({ model, formData, records: {}, saveRecord });
    expect(saveRecord).toHaveBeenCalledTimes(1);
    expect(res.failed).toEqual(refusal);
    expect(res.patch).toEqual({});
    expect(res.created).toEqual([]);
  });

  it('is linked and announced when it is saved, or queued while offline', async () => {
    for (const outcome of [{ status: 'saved' }, { status: 'queued', reason: 'offline' }] as SaveResult[]) {
      const saveRecord = vi.fn(async (_r: AppRecord) => outcome);
      const res = await createMissingLinkedRecords({ model, formData, records: {}, saveRecord });
      const createdId = saveRecord.mock.calls[0]![0].id;
      expect(res.failed).toBeUndefined();
      expect(res.patch).toEqual({ client_id: createdId });
      expect(res.created).toEqual([{ id: createdId, label: 'Sara', modelId: 'm-clients' }]);
      // The phone field's own settings give the new client the first action the sales rules require.
      expect(saveRecord.mock.calls[0]![0].data).toEqual({ phone_number: '+966551234567', client_name: 'Sara', initial_action: 'none' });
    }
  });

  it('links an existing match without creating anything', async () => {
    const saveRecord = vi.fn(async () => ({ status: 'saved' }) as SaveResult);
    const res = await createMissingLinkedRecords({ model, formData, records: { 'm-clients': [client('+966551234567')] }, saveRecord });
    expect(saveRecord).not.toHaveBeenCalled();
    expect(res).toEqual({ patch: { client_id: 'c-existing' }, created: [] });
  });

  it('keeps what was created before a refused one, and the message says this record was not saved', async () => {
    // A second on-Save link: the agent from a typed agent phone.
    const twoLinks = structuredClone(model) as AppModel;
    twoLinks.schema.sections[0]!.fields.push(
      { id: 'f-agent', name: 'agent_id', type: 'lookup', lookup_model_id: 'm-agents' } as never,
      { id: 'f-agent-phone', name: 'agent_phone', type: 'phone', auto_link_create_if_missing: true, auto_link_create_timing: 'on_save',
        auto_link_lookup_field_id: 'f-agent', auto_link_target_field_name: 'phone', auto_link_normalize: 'phone' } as never,
    );
    const refusal: SaveResult = { status: 'conflict', kind: 'hard_stop', message: 'Permission required to save this record' };
    const saveRecord = vi.fn(async (r: AppRecord): Promise<SaveResult> => (r.model_id === 'm-agents' ? refusal : { status: 'saved' }));
    const res = await createMissingLinkedRecords({ model: twoLinks, formData: { ...formData, agent_phone: '0559876543' }, records: {}, saveRecord });
    const clientId = saveRecord.mock.calls[0]![0].id;
    expect(res.failed).toEqual(refusal);
    expect(res.patch).toEqual({ client_id: clientId });
    expect(res.created).toEqual([{ id: clientId, label: 'Sara', modelId: 'm-clients' }]);
    expect(linkedCreateFailureText(res.failed!, res.created, false)).toBe(
      'The record was not saved: its linked record could not be created — you do not have permission for this. ⁨Sara⁩ was created and stays linked in the form for the next save.',
    );
    expect(linkedCreateFailureText(res.failed!, [], true)).toBe('لم يُحفظ السجل: تعذّر إنشاء السجل المرتبط — ليست لديك صلاحية لهذا الإجراء.');
  });

  it("says a refused new client's phone belongs to a client the person cannot open", () => {
    const hidden: SaveResult = { status: 'conflict', kind: 'hard_stop', message: 'This phone already belongs to a client; open the existing record' };
    expect(linkedCreateFailureText(hidden as never, [], false)).toBe(
      'The record was not saved: its linked record could not be created — this phone belongs to a client who is not in your list; ask their owner or a manager.',
    );
  });

  it('names the linked records a stopped Save created, in both languages, with the verbs agreeing', () => {
    const one = [{ id: 'c1', label: 'Sara', modelId: 'm-clients' }];
    const two = [...one, { id: 'c2', label: 'Huda', modelId: 'm-clients' }];
    expect(linkedCreatedClause([], true)).toBe('');
    expect(linkedCreatedClause(one, true)).toBe(' أُنشئ ⁨Sara⁩ ويبقى مرتبطاً في النموذج للحفظ القادم.');
    expect(linkedCreatedClause(two, true)).toBe(' أُنشئت ⁨Sara⁩، ⁨Huda⁩ وتبقى مرتبطة في النموذج للحفظ القادم.');
    expect(linkedCreatedClause(two, false)).toBe(' ⁨Sara⁩, ⁨Huda⁩ were created and stay linked in the form for the next save.');
  });
});
