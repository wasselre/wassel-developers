import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ table: string; op: string; payload?: unknown; filter?: [string, unknown] }> = [];
let reply: { data: unknown; error: unknown } = { data: null, error: null };

vi.mock('@/lib/supabase', () => {
  const builder = (table: string) => {
    const chain = {
      update(payload: unknown) { calls.push({ table, op: 'update', payload }); return chain; },
      eq(column: string, value: unknown) { calls[calls.length - 1]!.filter = [column, value]; return chain; },
      select() { return chain; },
      single: async () => reply,
    };
    return chain;
  };
  return { supabase: { from: builder } };
});
vi.mock('@/stores/appStore', () => ({
  useAppStore: { getState: () => ({ currentUserId: 'user-test-1', language: 'en', addToast: () => undefined }) },
}));

import { renameDocument } from './client';

describe('renameDocument (DS4-DOC-TITLE-1)', () => {
  beforeEach(() => { calls.length = 0; reply = { data: null, error: null }; });

  it('writes the name and the Library title together, in one update of that one file', async () => {
    reply = { data: { id: 'file-test-1', original_name: 'TEST عقد تجريبي', title: 'TEST عقد تجريبي' }, error: null };
    const row = await renameDocument('file-test-1', '  TEST عقد تجريبي  ');
    expect(calls).toEqual([{
      table: 'files',
      op: 'update',
      payload: { original_name: 'TEST عقد تجريبي', title: 'TEST عقد تجريبي' },
      filter: ['id', 'file-test-1'],
    }]);
    expect(row.title).toBe('TEST عقد تجريبي');
  });

  it('refuses an empty name without writing anything', async () => {
    await expect(renameDocument('file-test-1', '   ')).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it('reports a refused update instead of claiming the rename worked', async () => {
    reply = { data: null, error: { message: 'TEST: refused', code: '42501' } };
    await expect(renameDocument('file-test-1', 'TEST new name')).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });
});
