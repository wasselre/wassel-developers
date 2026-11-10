import { describe, expect, it, vi } from 'vitest';
import type { AppRecord, SaveResult } from '@/types';
import { saveClientPreferences } from './preferences';

const client: AppRecord = { id: 'c1', model_id: 'clients', version: 4, created_at: '', updated_at: '', data: { budget_max: 1 } };
const save = (result: SaveResult, isAr = false) => saveClientPreferences({
  client, draft: { budget_max: 2 }, slugs: ['budget_max'], saveRecord: vi.fn(async () => result), isAr,
});

describe('a preference save that did not go through', () => {
  it('says why when the database refused it, and keeps the loaded version', async () => {
    const res = await save({ status: 'conflict', kind: 'hard_stop', message: 'Permission required: clients.edit' });
    expect(res).toMatchObject({ ok: false, status: 'conflict', tone: 'error', nextVersion: 4 });
    expect(res.message).toBe('The record was not saved: You do not have permission for this.');
    expect((await save({ status: 'conflict', kind: 'hard_stop', message: 'Active account required' }, true)).message).toMatch(/حسابك غير مفعّل/);
  });

  it("speaks of another user's edit only for a version conflict", async () => {
    const res = await save({ status: 'conflict', kind: 'version_mismatch', message: 'version_mismatch' });
    expect(res.message).toMatch(/edited by another user/);
  });

  it('saves and bumps the version when it goes through', async () => {
    expect(await save({ status: 'saved' })).toMatchObject({ ok: true, status: 'saved', nextVersion: 5 });
  });
});
