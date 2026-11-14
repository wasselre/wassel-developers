import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({
  deleted: [] as Array<{ id: string }> | null,
  deleteError: null as { code?: string; message?: string } | null,
  rpcError: null as { code?: string; message?: string } | null,
  readRow: null as { id: string } | null,
  readError: null as { code?: string; message?: string } | null,
  calls: [] as string[],
}));

vi.mock('@/lib/supabase', () => {
  const builder = (table: string) => ({
    delete: () => ({
      eq: (_c1: string, id: string) => ({
        eq: (_c2: string, modelId: string) => ({
          select: async () => { server.calls.push(`delete ${table} ${id} ${modelId}`); return { data: server.deleted, error: server.deleteError }; },
        }),
      }),
    }),
    select: () => ({
      eq: (_c: string, id: string) => ({
        maybeSingle: async () => { server.calls.push(`read ${table} ${id}`); return { data: server.readRow, error: server.readError }; },
      }),
    }),
  });
  return {
    supabase: {
      from: builder,
      rpc: async (name: string, args: { p_model_id: string; p_id: string }) => {
        server.calls.push(`rpc ${name} ${args.p_model_id} ${args.p_id}`);
        return { data: null, error: server.rpcError };
      },
    },
  };
});

import { deleteFailureText, deleteOnServer } from './salesRouted';

beforeEach(() => {
  Object.assign(server, { deleted: [{ id: 'r1' }], deleteError: null, rpcError: null, readRow: null, readError: null, calls: [] });
});

describe('a delete is what the server answers (DG-RV-3, DG-RV-4, DG-BW-6)', () => {
  const ordinary = { id: 'm1', is_hardcoded: false };
  const builtIn = { id: 'm2', is_hardcoded: true };

  it('an ordinary record is deleted only when the server returns the deleted row', async () => {
    expect(await deleteOnServer(ordinary, 'r1')).toEqual({ kind: 'deleted' });
    expect(server.calls).toEqual(['delete records r1 m1']);
    server.deleted = [];
    expect(await deleteOnServer(ordinary, 'r1')).toEqual({ kind: 'refused', code: null });
  });

  it('a coded refusal is refused; a failed request is no answer, never deleted', async () => {
    server.deleteError = { code: '23503', message: 'violates foreign key constraint' };
    expect(await deleteOnServer(ordinary, 'r1')).toEqual({ kind: 'refused', code: '23503' });
    server.deleteError = { code: '', message: 'TypeError: Failed to fetch' };
    expect(await deleteOnServer(ordinary, 'r1')).toEqual({ kind: 'offline' });
  });

  it('a built-in record goes through record_delete, then the row is read back right away', async () => {
    expect(await deleteOnServer(builtIn, 'r9')).toEqual({ kind: 'deleted' });
    expect(server.calls).toEqual(['rpc record_delete m2 r9', 'read unified_records r9']);
    server.readRow = { id: 'r9' };
    expect(await deleteOnServer(builtIn, 'r9')).toEqual({ kind: 'refused', code: null });
    server.rpcError = { code: '42501', message: 'Permission required to delete this record' };
    expect(await deleteOnServer(builtIn, 'r9')).toEqual({ kind: 'refused', code: '42501' });
    server.rpcError = null;
    server.readRow = null;
    server.readError = { code: '', message: 'Failed to fetch' };
    expect(await deleteOnServer(builtIn, 'r9')).toEqual({ kind: 'offline' });
  });

  it('the words name the record and never claim a delete', () => {
    expect(deleteFailureText({ kind: 'refused', code: '23503' }, 'عقار تجريبي 1', true)).toBe('لم يُحذف «عقار تجريبي 1»: سجلات أخرى مرتبطة به، فيبقى.');
    expect(deleteFailureText({ kind: 'refused', code: '42501' }, 'عقار تجريبي 1', true)).toBe('لم يُحذف «عقار تجريبي 1»: لا تملك صلاحية حذفه.');
    expect(deleteFailureText({ kind: 'offline' }, 'x', true)).toBe('لم يُحذف السجل: تعذّر الاتصال. حاول مرة أخرى.');
  });
});
