import { describe, expect, it, vi } from 'vitest';
import type { AppModel, AppRecord, SaveResult } from '@/types';
import { completeLoggedInteraction } from './logInteractionCompletion';

const model = { id: 'tasks', schema: { sections: [{ fields: [] }] } } as unknown as AppModel;
const task: AppRecord = { id: 'current-task', model_id: 'tasks', version: 7, created_at: '2026-10-06T08:00:00Z', updated_at: '2026-10-06T08:00:00Z', data: { client_id: 'client', sales_rep: 'owner', followup_type: ['whatsapp_follow_up'], followup_status: 'in_progress', whatsapp_state: 'replied' } };
function setup() {
  const rows = new Map<string, AppRecord>();
  const save = vi.fn(async (row: AppRecord): Promise<SaveResult> => { rows.set(row.id, { ...row, version: 1 }); return { status: 'saved' }; });
  return { rows, save, args: { openTask: task, taskAction: 'complete' as 'complete' | 'keep' | 'cancel', newTask: { ...task, id: 'stable-interaction', version: undefined, data: { ...task.data, followup_status: 'open' } }, model,
    draft: { actual_datetime: '2026-10-06T08:00:00Z', completed_by_chat_id: 'chat', outcome_notes: 'Human recorded response' },
    outcomeKey: 'interested', typeKey: 'whatsapp_follow_up', currentUserId: 'covering-agent', clientData: {},
    saveRecord: save, readTask: (id: string) => rows.get(id) } };
}
describe('Chats interaction completion shares the authoritative follow-up path', () => {
  it('completes the current task once, preserving owner and clearing stale waiting state', async () => {
    const { save, args } = setup();
    expect(await completeLoggedInteraction(args)).toMatchObject({ ok: true, queued: false });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toMatchObject({ id: 'current-task', data: { sales_rep: 'owner', completed_by_user: 'covering-agent', completed_by_chat_id: 'chat', followup_status: 'completed', whatsapp_state: null } });
  });
  it('validates a requested callback before creating or cancelling any work', async () => {
    const { save, args } = setup();
    expect(await completeLoggedInteraction({ ...args, taskAction: 'cancel', outcomeKey: 'recontact_later' })).toMatchObject({ ok: false, reason: 'validation' });
    expect(save).not.toHaveBeenCalled();
  });
  it('creates the replacement before cancelling, so a refused creation cancels nothing', async () => {
    const refusal: SaveResult = { status: 'conflict', kind: 'hard_stop', message: 'Permission required to save this record' };
    const { save, args } = setup(); save.mockResolvedValue(refusal);
    expect(await completeLoggedInteraction({ ...args, taskAction: 'cancel' })).toEqual({ ok: false, reason: 'conflict', conflict: refusal });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].id).toBe('stable-interaction');
  });
  it('stops when the cancellation conflicts, keeping the new task for the retry', async () => {
    const { save, rows, args } = setup();
    save.mockImplementationOnce(async (row: AppRecord) => { rows.set(row.id, { ...row, version: 1 }); return { status: 'saved' }; })
      .mockResolvedValueOnce({ status: 'conflict', kind: 'version_mismatch', message: 'New version' });
    expect(await completeLoggedInteraction({ ...args, taskAction: 'cancel' })).toMatchObject({ ok: false, reason: 'conflict', conflict: { message: 'New version' } });
    expect(save.mock.calls.map(([row]) => [row.id, row.data.followup_status])).toEqual([['stable-interaction', 'open'], ['current-task', 'cancelled']]);
    // The retry reuses the created task and cancels, then completes it.
    save.mockClear();
    expect(await completeLoggedInteraction({ ...args, taskAction: 'cancel' })).toMatchObject({ ok: true });
    expect(save.mock.calls.map(([row]) => [row.id, row.data.followup_status])).toEqual([['current-task', 'cancelled'], ['stable-interaction', 'completed']]);
  });
  it("carries a refused task creation's reason instead of asking to refresh", async () => {
    const refusal: SaveResult = { status: 'conflict', kind: 'hard_stop', message: 'Permission required to save this record' };
    const { save, args } = setup(); save.mockResolvedValue(refusal);
    expect(await completeLoggedInteraction({ ...args, openTask: null })).toEqual({ ok: false, reason: 'conflict', conflict: refusal });
    expect(save).toHaveBeenCalledTimes(1);
  });
  it('does not complete a new task while its creation is only queued offline', async () => {
    const { save, args } = setup(); save.mockResolvedValue({ status: 'queued', reason: 'offline' });
    expect(await completeLoggedInteraction({ ...args, openTask: null })).toMatchObject({ ok: false, reason: 'pending' });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].data.followup_status).toBe('open');
  });
  it('retries the same partially saved task rather than allocating a second record', async () => {
    const { save, rows, args } = setup(); rows.set(args.newTask.id, { ...args.newTask, version: 1 });
    expect(await completeLoggedInteraction({ ...args, openTask: null })).toMatchObject({ ok: true });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toMatchObject({ id: 'stable-interaction', data: { followup_status: 'completed' } });
  });
  it('retains an existing task when the user deliberately logs separate work', async () => {
    const { save, args } = setup();
    expect(await completeLoggedInteraction({ ...args, taskAction: 'keep' })).toMatchObject({ ok: true });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls.every(([row]) => row.id === 'stable-interaction')).toBe(true);
  });
});
