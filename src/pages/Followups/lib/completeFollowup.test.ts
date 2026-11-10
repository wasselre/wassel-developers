import { describe, expect, it, vi } from 'vitest';
import type { AppModel, AppRecord, SaveResult } from '@/types';
import { saveConflictText } from '@/lib/parties/errors';
import { completeFollowUp } from './completeFollowup';

const model = { id: 'tasks', schema: { sections: [{ fields: [] }] } } as unknown as AppModel;
const task: AppRecord = { id: 'task', model_id: 'tasks', version: 3, created_at: '2026-11-10T08:00:00Z', updated_at: '2026-11-10T08:00:00Z',
  data: { client_id: 'client', followup_type: ['whatsapp_follow_up'], followup_status: 'in_progress' } };
const complete = (result: SaveResult) => completeFollowUp({ record: task, model, draft: { ...task.data }, outcomeKey: 'interested',
  typeKey: 'whatsapp_follow_up', currentUserId: 'agent', expectedVersion: 3, saveRecord: vi.fn(async () => result) });

describe('completing a follow-up whose save did not go through', () => {
  it("carries the database's refusal, so the screen says why instead of 'edited elsewhere'", async () => {
    const refusal: SaveResult = { status: 'conflict', kind: 'hard_stop', message: 'Permission required to save this record' };
    const res = await complete(refusal);
    expect(res).toEqual({ ok: false, reason: 'conflict', conflict: refusal });
    if (res.ok || res.reason !== 'conflict') throw new Error('expected a conflict');
    expect(saveConflictText(res.conflict, true)).toBe('لم يُحفظ السجل: ليست لديك صلاحية لهذا الإجراء.');
  });

  it("carries another user's edit as a version conflict", async () => {
    const edited: SaveResult = { status: 'conflict', kind: 'version_mismatch', message: 'version_mismatch' };
    const res = await complete(edited);
    expect(res).toEqual({ ok: false, reason: 'conflict', conflict: edited });
  });

  it('completes when the save goes through', async () => {
    expect(await complete({ status: 'saved' })).toMatchObject({ ok: true, queued: false });
  });
});
