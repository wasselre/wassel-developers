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

import { DELETE_TEXT, deleteFailureText, deleteOnServer, firstLinkedRecordName } from './salesRouted';
import type { AppModel, AppRecord } from '@/types';

const plain = (text: string) => text.replace(/[\u2068\u2069]/g, '');

beforeEach(() => {
  Object.assign(server, { deleted: [{ id: 'r1' }], deleteError: null, rpcError: null, readRow: null, readError: null, calls: [] });
});

describe('a delete is what the server answers (DG-RV-3, DG-RV-4, DG-BW-6)', () => {
  const ordinary = { id: 'm1', is_hardcoded: false };
  const builtIn = { id: 'm2', is_hardcoded: true };

  it('DHIF-RV-1: an ordinary record goes through record_delete too (its grants and scopes), never the records table', async () => {
    expect(await deleteOnServer(ordinary, 'r1')).toEqual({ kind: 'deleted' });
    expect(server.calls).toEqual(['rpc record_delete m1 r1', 'read unified_records r1']);
    expect(server.calls.some((call) => call.startsWith('delete '))).toBe(false);
    // The row is still there after the call: nothing was deleted.
    server.readRow = { id: 'r1' };
    expect(await deleteOnServer(ordinary, 'r1')).toEqual({ kind: 'refused', code: null });
  });

  it('a coded refusal is refused; a failed request is no answer, never deleted', async () => {
    server.rpcError = { code: '42501', message: 'Permission required to delete this record' };
    expect(await deleteOnServer(ordinary, 'r1')).toEqual({ kind: 'refused', code: '42501' });
    server.rpcError = { code: '23503', message: 'violates foreign key constraint' };
    expect(await deleteOnServer(ordinary, 'r1')).toEqual({ kind: 'refused', code: '23503' });
    server.rpcError = { code: '', message: 'TypeError: Failed to fetch' };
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
    // Names are isolated (FSI … PDI, BW4-UI-3); the server's linked refusal never says «احذفها» (BW4-BW-3).
    expect(plain(deleteFailureText({ kind: 'refused', code: '23503' }, 'عقار تجريبي 1', true))).toBe('لم يُحذف «عقار تجريبي 1»: سجلات أخرى مرتبطة به، فيبقى. أزل ارتباطها به أولاً.');
    expect(plain(deleteFailureText({ kind: 'refused', code: '42501' }, 'عقار تجريبي 1', true))).toBe('لم يُحذف «عقار تجريبي 1»: لا تملك صلاحية حذفه. اطلب حذفه ممن يملك الصلاحية، كمدير النظام.');
    expect(deleteFailureText({ kind: 'offline' }, 'x', true)).toBe('لم يُحذف السجل: تعذّر الاتصال. حاول مرة أخرى.');
  });

  it('DHI-BW-3: no permission and linked records are two different reasons, each saying what to do', () => {
    // A delete the row rules turned into nothing (no rows, no code) is a permission refusal.
    const noRows = deleteFailureText({ kind: 'refused', code: null }, 'س', true);
    expect(noRows).toBe(deleteFailureText({ kind: 'refused', code: '42501' }, 'س', true));
    expect(noRows).toContain('لا تملك صلاحية حذفه');
    expect(noRows).not.toContain('مرتبط');
    const linked = plain(deleteFailureText({ kind: 'refused', code: '23503' }, 'س', true, { noun: 'متابعة', feminine: true, name: 'نورة' }));
    expect(linked).toContain('منها متابعة («نورة»)');
    expect(linked).not.toContain('صلاحية');
    expect(plain(deleteFailureText({ kind: 'refused', code: 'P0001' }, 'x', false))).toBe('“x” was not deleted: the server refused the delete, and nothing was deleted.');
    // The question before deleting never says linked fields are left empty, and is asked only when nothing links to
    // the record (DHI-BW-4), so it never hedges about a link.
    for (const text of [DELETE_TEXT.ar, DELETE_TEXT.en]) {
      expect(text.consequence).not.toMatch(/بلا قيمة|left empty|مرتبط|depends/);
    }
  });

  it('DHI-BW-3, BW4-UI-6: the first record in the browser that links to this one is named by its type, never by the held record\'s name', () => {
    const clients = { id: 'mc', name: 'clients', label_ar: 'العملاء', label_en: 'Clients', schema: { sections: [{ id: 's', fields: [{ id: 'cn', name: 'client_name', type: 'text' }] }] }, card_config: {} } as unknown as AppModel;
    const followups = {
      id: 'mf', name: 'followups', label_ar: 'المتابعات', label_en: 'Follow-ups', card_config: { title_field_id: 'fc' },
      schema: { sections: [{ id: 's', fields: [{ id: 'fc', name: 'client_id', type: 'lookup', lookup_model_id: 'mc', lookup_display_field: 'client_name' }] }] },
    } as unknown as AppModel;
    const records = {
      mc: [{ id: 'c1', model_id: 'mc', data: { client_name: 'نورة' } }, { id: 'c2', model_id: 'mc', data: { client_name: 'سارة' } }],
      mf: [{ id: 'f1', model_id: 'mf', data: { client_id: 'c2' } }],
    } as unknown as Record<string, AppRecord[]>;
    // «متابعة · سارة» is only the type and Sara's own name: the type alone is given.
    expect(firstLinkedRecordName(clients, 'c2', [clients, followups], records, true)).toEqual({ noun: 'متابعة', feminine: true, name: null });
    expect(firstLinkedRecordName(clients, 'c1', [clients, followups], records, true)).toBeNull();
  });
});
