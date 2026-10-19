import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AppRecord } from '@/types';

// Client options land a moment after the first paint (lazyModels
// .PAINT_DEFERRED_MODEL_NAMES). Every write here decides from the store's
// options, so it must wait for them — never create a duplicate or a second
// main option from a list that is still loading.
const saveRecord = vi.fn(async (_r: AppRecord, _o?: unknown) => ({ status: 'saved' as const }));
const deleteRecord = vi.fn();
vi.mock('@/stores/appStore', async () => {
  const { create } = await import('zustand');
  const useAppStore = create(() => ({
    initialized: true,
    models: [{ id: 'm-options', name: 'client_property_options' }],
    records: {} as Record<string, AppRecord[]>,
    bootPendingModelIds: [] as string[],
    currentUserId: 'u1',
    saveRecord: (r: AppRecord, o?: unknown) => saveRecord(r, o),
    deleteRecord: (m: string, id: string) => deleteRecord(m, id),
  }));
  return { useAppStore };
});

import { useAppStore } from '@/stores/appStore';
import { deleteClientOption, saveClientOption, setMainOption } from './clientOptions';

const option = (id: string, data: Record<string, unknown>, version = 1): AppRecord => ({
  id, model_id: 'm-options', version,
  data: { client_id: 'c1', source_type: 'project', status: 'suitable', ...data },
  created_at: '2026-10-19T08:00:00+00:00', updated_at: '2026-10-19T08:00:00+00:00',
});

/** The options the server holds for client c1: p1 (main) and p2. */
const landed = [option('o1', { source_id: 'p1', is_main: true, status: 'main_focus' }), option('o2', { source_id: 'p2' })];

function optionsPending(): void {
  useAppStore.setState({ records: {}, bootPendingModelIds: ['m-options'] } as never);
}
function optionsLand(): void {
  useAppStore.setState({ records: { 'm-options': landed }, bootPendingModelIds: [] } as never);
}
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  saveRecord.mockClear();
  deleteRecord.mockClear();
  optionsPending();
});

describe('client option writes wait for the options', () => {
  it('"create unless it exists" waits, then finds the existing option instead of creating a duplicate', async () => {
    const p = saveClientOption({ clientId: 'c1', sourceType: 'project', sourceId: 'p2', matchScore: 80 });
    await tick();
    expect(saveRecord).not.toHaveBeenCalled();
    optionsLand();
    const res = await p;
    expect(res.outcome).toBe('updated');
    expect(res.optionId).toBe('o2');
    expect(saveRecord).toHaveBeenCalledTimes(1);
    expect(saveRecord.mock.calls[0]![0].id).toBe('o2');
  });

  it('a genuinely new option is created only once the list is complete', async () => {
    const p = saveClientOption({ clientId: 'c1', sourceType: 'project', sourceId: 'p3' });
    await tick();
    expect(saveRecord).not.toHaveBeenCalled();
    optionsLand();
    expect((await p).outcome).toBe('created');
  });

  it('"make this the main option" waits, then demotes the existing main (never two mains)', async () => {
    const p = setMainOption('c1', 'o2');
    await tick();
    expect(saveRecord).not.toHaveBeenCalled();
    optionsLand();
    expect((await p).ok).toBe(true);
    const written = saveRecord.mock.calls.map(([r]) => [r.id, (r.data as Record<string, unknown>).is_main]);
    expect(written).toEqual([['o1', false], ['o2', true]]);
  });

  it('delete is refused while the options are loading (it cannot see the option yet)', () => {
    const res = deleteClientOption('o1');
    expect(res.ok).toBe(false);
    expect(deleteRecord).not.toHaveBeenCalled();
  });

  it('when the options never load, writes fail with an error rather than act on an empty list', async () => {
    vi.useFakeTimers();
    try {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const p = saveClientOption({ clientId: 'c1', sourceType: 'project', sourceId: 'p2' });
      await vi.advanceTimersByTimeAsync(61_000);
      const res = await p;
      expect(res.ok).toBe(false);
      expect(saveRecord).not.toHaveBeenCalled();
      error.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });
});
