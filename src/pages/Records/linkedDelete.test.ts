/**
 * DHI-BW-4: record_delete checks only the delete grant, and a follow-up points at its client through a lookup value in
 * its data (no foreign key), so the server deletes a client with follow-ups and leaves them pointing at nothing. The
 * app therefore never sends a delete for a record another record links to, and holds it when it cannot check.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({
  calls: [] as string[],
  rpcError: null as { code?: string; message?: string } | null,
  readRow: null as { id: string } | null,
  /** The server's answer to "a record of this type whose field holds this id". */
  linked: {} as Record<string, unknown>,
  findError: null as { code?: string; message?: string } | null,
  findThrows: false,
  deleted: [] as string[],
}));

vi.mock('@/lib/supabase', () => {
  const from = (table: string) => ({
    select: () => {
      const q: { eq: Record<string, unknown>; neq: Record<string, unknown>; contains: Record<string, unknown> } = { eq: {}, neq: {}, contains: {} };
      const chain = {
        eq: (column: string, value: unknown) => { q.eq[column] = value; return chain; },
        neq: (column: string, value: unknown) => { q.neq[column] = value; return chain; },
        contains: (column: string, value: Record<string, unknown>) => { q.contains = { ...q.contains, ...value }; void column; return chain; },
        limit: async () => {
          const [field, value] = Object.entries(q.contains)[0] ?? [];
          server.calls.push(`find ${table} ${String(q.eq.model_id)} ${String(field)} ${JSON.stringify(value)}`);
          if (server.findThrows) throw new Error('Failed to fetch');
          if (server.findError) return { data: null, error: server.findError };
          const id = Array.isArray(value) ? value[0] : value;
          const row = server.linked[`${String(q.eq.model_id)}:${String(field)}:${String(id)}`];
          return { data: row ? [row] : [], error: null };
        },
        maybeSingle: async () => {
          server.calls.push(`read ${table} ${String(q.eq.id)}`);
          return { data: server.readRow, error: null };
        },
      };
      return chain;
    },
  });
  return {
    supabase: {
      from,
      rpc: async (name: string, args: { p_model_id: string; p_id: string }) => {
        server.calls.push(`rpc ${name} ${args.p_model_id} ${args.p_id}`);
        return { data: null, error: server.rpcError };
      },
    },
  };
});

vi.mock('@/stores/appStore', () => ({
  useAppStore: { getState: () => ({ deleteRecord: (_modelId: string, id: string) => { server.deleted.push(id); } }) },
}));

import * as deletes from './salesRouted';
import { deleteRecordConfirmed, DELETE_TEXT } from './salesRouted';
import type { AppModel, AppRecord } from '@/types';

const clients = {
  id: 'mc', name: 'clients', label_ar: 'العملاء', label_en: 'Clients', is_hardcoded: true, card_config: {},
  schema: { sections: [{ id: 's', fields: [{ id: 'cn', name: 'client_name', type: 'text' }] }] },
} as unknown as AppModel;
const followups = {
  id: 'mf', name: 'followups', label_ar: 'المتابعات', label_en: 'Follow-ups', is_hardcoded: true, card_config: { title_field_id: 'fc' },
  schema: { sections: [{ id: 's', fields: [{ id: 'fc', name: 'client_id', type: 'lookup', lookup_model_id: 'mc', lookup_display_field: 'client_name' }] }] },
} as unknown as AppModel;
const models = [clients, followups];
const nora = { id: 'c1', model_id: 'mc', data: { client_name: 'نورة' } } as unknown as AppRecord;
const sara = { id: 'c2', model_id: 'mc', data: { client_name: 'سارة' } } as unknown as AppRecord;
const huda = { id: 'c3', model_id: 'mc', data: { client_name: 'هدى' } } as unknown as AppRecord;
const records = {
  mc: [nora, sara, huda],
  // Sara's follow-up is in the browser; Huda's only on the server (not loaded here).
  mf: [{ id: 'f1', model_id: 'mf', data: { client_id: 'c2' } }],
} as unknown as Record<string, AppRecord[]>;
const context = { models, records, isAr: true };

beforeEach(() => {
  Object.assign(server, { calls: [], rpcError: null, readRow: null, linked: {}, findError: null, findThrows: false, deleted: [] });
  server.linked['mf:client_id:c3'] = { id: 'f9', model_id: 'mf', data: { client_id: 'c3' } };
});

const deleteAsked = () => server.calls.some((call) => call.startsWith('rpc record_delete'));

describe('DHI-BW-4: a record other records link to is never deleted', () => {
  it('a client with a follow-up in the browser is held, naming it, and record_delete is never called', async () => {
    const outcome = await deleteRecordConfirmed(clients, sara, context);
    expect(outcome).toEqual({ kind: 'linked', first: 'متابعة · سارة' });
    expect(deleteAsked()).toBe(false);
    expect(server.deleted).toEqual([]);
  });

  it('a client whose follow-up only the server holds is held too', async () => {
    const outcome = await deleteRecordConfirmed(clients, huda, context);
    expect(outcome).toEqual({ kind: 'linked', first: 'متابعة · هدى' });
    expect(server.calls).toEqual(['find unified_records mf client_id "c3"']);
    expect(deleteAsked()).toBe(false);
  });

  it('a client nothing links to is deleted as before', async () => {
    expect(await deleteRecordConfirmed(clients, nora, context)).toEqual({ kind: 'deleted' });
    expect(server.calls).toEqual(['find unified_records mf client_id "c1"', 'rpc record_delete mc c1', 'read unified_records c1']);
    expect(server.deleted).toEqual(['c1']);
  });

  it('a lookup that fails holds the delete («can\'t confirm»), never allows it', async () => {
    server.findError = { code: '57014', message: 'canceling statement due to statement timeout' };
    expect(await deleteRecordConfirmed(clients, nora, context)).toEqual({ kind: 'unchecked' });
    server.findError = null;
    server.findThrows = true;
    expect(await deleteRecordConfirmed(clients, nora, context)).toEqual({ kind: 'unchecked' });
    expect(deleteAsked()).toBe(false);
    expect(server.deleted).toEqual([]);
  });

  it('a multi lookup is asked as a list holding the id', async () => {
    const multi = { ...followups, schema: { sections: [{ id: 's', fields: [{ ...followups.schema.sections[0]!.fields[0]!, is_multi: true }] }] } } as AppModel;
    server.linked['mf:client_id:c1'] = { id: 'f8', model_id: 'mf', data: { client_id: ['c1'] } };
    expect((await deleteRecordConfirmed(clients, nora, { ...context, models: [clients, multi] })).kind).toBe('linked');
    expect(server.calls).toEqual(['find unified_records mf client_id ["c1"]']);
  });

  it('a record type nothing points at deletes without a lookup', async () => {
    const lone = { ...clients, id: 'mx', name: 'notes' } as AppModel;
    expect(await deleteRecordConfirmed(lone, { ...nora, model_id: 'mx' }, context)).toEqual({ kind: 'deleted' });
    expect(server.calls.some((call) => call.startsWith('find'))).toBe(false);
  });

  it('bulk: a selection with linked clients deletes only the others and counts what stayed, and why', async () => {
    const outcomes = await deletes.deleteSelectionConfirmed(clients, [nora, sara, huda], context);
    expect(outcomes.map((x) => x.outcome.kind)).toEqual(['deleted', 'linked', 'linked']);
    expect(server.calls.filter((call) => call.startsWith('rpc'))).toEqual(['rpc record_delete mc c1']);
    expect(server.deleted).toEqual(['c1']);
    const name = (r: AppRecord) => String(r.data.client_name);
    expect(deletes.bulkDeleteResultText(outcomes, name, true, true)).toBe('حُذف 1 من 3. بقي 2 لأن سجلات أخرى مرتبطة بها؛ تقاعدها بدلاً من حذفها.');
    expect(deletes.bulkDeleteResultText(outcomes, name, false, true)).toBe('1 of 3 were deleted. 2 stayed because other records link to them; retire them instead.');
  });

  it('bulk: a failed lookup holds every record in the selection it could not check', async () => {
    server.findError = { code: '', message: 'Failed to fetch' };
    const outcomes = await deletes.deleteSelectionConfirmed(clients, [nora, huda], context);
    expect(outcomes.map((x) => x.outcome.kind)).toEqual(['unchecked', 'unchecked']);
    expect(deleteAsked()).toBe(false);
    expect(deletes.bulkDeleteResultText(outcomes, (r) => String(r.data.client_name), true, true)).toBe('لم يُحذف شيء. بقي 2 لأنه تعذّر التأكد من السجلات المرتبطة بها؛ حاول مرة أخرى.');
  });

  it('the words say what happens: held, naming the linked record, and retire for a client; no hedging', () => {
    expect(deletes.deleteFailureText({ kind: 'linked', first: 'متابعة · سارة' }, 'سارة', true, null, true))
      .toBe('لم يُحذف «سارة»: مرتبط به «متابعة · سارة». تقاعد العميل بدلاً من حذفه.');
    expect(deletes.deleteFailureText({ kind: 'linked', first: 'Follow-up · Sara' }, 'Sara', false, null, true))
      .toBe('“Sara” was not deleted: “Follow-up · Sara” is linked to it. Retire the client instead of deleting it.');
    expect(deletes.deleteFailureText({ kind: 'unchecked' }, 'سارة', true)).toBe('لم يُحذف «سارة»: تعذّر التأكد من السجلات المرتبطة به، فلا يُحذف الآن. حاول مرة أخرى.');
    const every = JSON.stringify(Object.values(DELETE_TEXT).map((t) => Object.values(t).map((v) => (typeof v === 'function' ? (v as (...a: unknown[]) => string)('X', true) : v))));
    expect(every).not.toMatch(/إن منع|if that stops|يبقى كما هو|stay as they are/);
  });
});
