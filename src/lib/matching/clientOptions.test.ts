import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AppRecord, SaveResult } from '@/types';

// Client options land a moment after the first paint (lazyModels
// .PAINT_DEFERRED_MODEL_NAMES). Every write here decides from the store's
// options, so it must wait for them — never create a duplicate or a second
// main option from a list that is still loading.
const saveRecord = vi.fn(async (_r: AppRecord, _o?: unknown): Promise<SaveResult> => ({ status: 'saved' }));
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
import { deleteClientOption, saveClientOption, setMainOption, updateOptionStatus } from './clientOptions';
import { saveConflictText } from '@/lib/parties/errors';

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

describe("an option save that did not go through carries the store's outcome", () => {
  const refusal: SaveResult = { status: 'conflict', kind: 'hard_stop', message: 'Permission required to save this record' };
  const edited: SaveResult = { status: 'conflict', kind: 'version_mismatch', message: 'version_mismatch: record was edited' };

  beforeEach(optionsLand);

  it('a refused new option hands back no id to link, and the refusal says why', async () => {
    saveRecord.mockResolvedValueOnce(refusal);
    const res = await saveClientOption({ clientId: 'c1', sourceType: 'project', sourceId: 'p9' });
    expect(res).toEqual({ ok: false, outcome: 'conflict', reason: 'hard_stop', conflict: refusal });
    expect(saveConflictText(res.conflict!, false)).toBe('The record was not saved: You do not have permission for this.');
    expect(saveConflictText(res.conflict!, false)).not.toMatch(/another user|elsewhere/);
  });

  it("another user's edit of an existing option is still worded as one", async () => {
    saveRecord.mockResolvedValueOnce(edited);
    const res = await saveClientOption({ clientId: 'c1', sourceType: 'project', sourceId: 'p2', matchScore: 70 });
    expect(res).toMatchObject({ ok: false, outcome: 'conflict', optionId: 'o2', reason: 'version_mismatch', conflict: edited });
    expect(saveConflictText(res.conflict!, false)).toMatch(/edited by another user/);
  });

  it('a status change and "make main" carry the refusal too', async () => {
    saveRecord.mockResolvedValueOnce(refusal);
    expect(await updateOptionStatus('o2', 'presented')).toEqual({ ok: false, status: 'conflict', reason: 'hard_stop', conflict: refusal });
    saveRecord.mockResolvedValueOnce({ status: 'saved' }).mockResolvedValueOnce(refusal);
    expect(await setMainOption('c1', 'o2')).toEqual({ ok: false, reason: 'hard_stop', conflict: refusal });
  });
});
