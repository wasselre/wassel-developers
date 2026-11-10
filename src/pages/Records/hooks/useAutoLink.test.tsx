import type { Dispatch, SetStateAction } from 'react';
import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppModel, AppRecord, SaveResult } from '@/types';

const store = vi.hoisted(() => ({
  toasts: [] as { message: string; tone: string }[],
  saveRecord: null as unknown as (r: AppRecord) => Promise<SaveResult>,
}));

vi.mock('@/stores/appStore', () => {
  const state = {
    language: 'en',
    addToast: (message: string, tone: string) => { store.toasts.push({ message, tone }); },
    saveRecord: (r: AppRecord) => store.saveRecord(r),
  };
  const useAppStore = <T,>(selector: (s: typeof state) => T): T => selector(state);
  useAppStore.getState = () => state;
  return { useAppStore };
});

// No client has the typed phone, so the hook creates one while typing.
vi.mock('@/lib/supabase', () => {
  const chain = { select: () => chain, eq: () => chain, limit: async () => ({ data: [], error: null }) };
  return { supabase: { from: () => chain } };
});

import { useAutoLink } from './useAutoLink';

const model = {
  id: 'm-visits',
  schema: {
    sections: [{
      id: 's1',
      fields: [
        { id: 'f-client', name: 'client_id', type: 'lookup', lookup_model_id: 'm-clients' },
        {
          id: 'f-phone', name: 'phone', type: 'phone', auto_link_lookup_field_id: 'f-client',
          auto_link_target_field_name: 'phone_number', auto_link_normalize: 'phone',
          auto_link_create_if_missing: true, auto_link_create_min_length: 9,
          auto_link_create_set_fields: [{ to: 'initial_action', value: 'none' }],
        },
      ],
    }],
  },
} as unknown as AppModel;

function Host({ formData, setFormData }: { formData: Record<string, unknown>; setFormData: Dispatch<SetStateAction<Record<string, unknown>>> }) {
  useAutoLink({ model, formData, setFormData });
  return null;
}

async function typePhone(phone: string, result: SaveResult) {
  store.saveRecord = vi.fn(async () => result);
  let form: Record<string, unknown> = { phone };
  const setFormData = vi.fn((next: SetStateAction<Record<string, unknown>>) => { form = typeof next === 'function' ? next(form) : next; });
  let renderer: ReturnType<typeof create> | null = null;
  await act(async () => { renderer = create(<Host formData={form} setFormData={setFormData} />); });
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  return { setFormData, form: () => form, retype: async (again: string) => act(async () => { renderer!.update(<Host formData={{ ...form, phone: again }} setFormData={setFormData} />); await vi.advanceTimersByTimeAsync(400); }) };
}

beforeEach(() => { vi.useFakeTimers(); store.toasts = []; });
afterEach(() => { vi.useRealTimers(); });

describe('a linked record created while typing', () => {
  it('says why once when the database refuses it, and links nothing', async () => {
    const typed = await typePhone('0551234567', { status: 'conflict', kind: 'hard_stop', message: 'Permission required to save this record' });
    expect(store.saveRecord).toHaveBeenCalledTimes(1);
    expect(store.toasts).toEqual([{ message: 'A linked record was not saved: You do not have permission for this.', tone: 'error' }]);
    expect(typed.setFormData).not.toHaveBeenCalled();
    // The same number, written another way, is not sent or announced again.
    await typed.retype('+966551234567');
    expect(store.saveRecord).toHaveBeenCalledTimes(1);
    expect(store.toasts).toHaveLength(1);
  });

  it('links the new record when it is saved', async () => {
    const typed = await typePhone('0551234567', { status: 'saved' });
    expect(store.toasts).toEqual([]);
    const created = (store.saveRecord as ReturnType<typeof vi.fn>).mock.calls[0]![0] as AppRecord;
    expect(typed.form()).toEqual({ phone: '0551234567', client_id: created.id });
    expect(created.data).toEqual({ phone_number: '+966551234567', initial_action: 'none' });
  });
});
