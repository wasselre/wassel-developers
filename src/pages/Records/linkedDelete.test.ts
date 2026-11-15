/**
 * DHI-BW-4: record_delete checks only the delete grant, and a follow-up points at its client through a lookup value in
 * its data (no foreign key), so the server deletes a client with follow-ups and leaves them pointing at nothing. The
 * app therefore never sends a delete for a record another record links to, and holds it when it cannot check.
 * Round 1 (fix-bw4): the held words follow what retire can do (BW4-UI-1), bulk results are counted in proper forms
 * (BW4-UI-2), names are isolated (BW4-UI-3), reads are one per linking type and a few at a time (BW4-RV-1), the
 * held words name the types and counts with advice that can be followed (BW4-BW-3), and retire always says open
 * follow-ups are cancelled (BW4-BW-4).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({
  calls: [] as string[],
  rpcError: null as { code?: string; message?: string } | null,
  readRow: null as { id: string } | null,
  /** The server's records linking to an id, by `${modelId}:${recordId}`. */
  linked: {} as Record<string, unknown[]>,
  findError: null as { code?: string; message?: string } | null,
  orError: null as { code?: string; message?: string } | null,
  findThrows: false,
  deleted: [] as string[],
  /** When set, every lookup waits for release() (to see how many are in flight at once). */
  hold: null as null | Promise<void>,
  inFlight: 0,
  most: 0,
}));

vi.mock('@/lib/supabase', () => {
  const from = (table: string) => ({
    select: () => {
      const q: { eq: Record<string, unknown>; contains: Record<string, unknown> | null; or: string | null } = { eq: {}, contains: null, or: null };
      const chain = {
        eq: (column: string, value: unknown) => { q.eq[column] = value; return chain; },
        neq: () => chain,
        contains: (_column: string, value: Record<string, unknown>) => { q.contains = value; return chain; },
        or: (filter: string) => { q.or = filter; return chain; },
        limit: async () => {
          const modelId = String(q.eq.model_id);
          const [field, value] = Object.entries(q.contains ?? {})[0] ?? [];
          server.calls.push(q.or ? `find ${table} ${modelId} or(${q.or})` : `find ${table} ${modelId} ${String(field)} ${JSON.stringify(value)}`);
          server.inFlight += 1;
          server.most = Math.max(server.most, server.inFlight);
          try {
            if (server.hold) await server.hold;
            if (server.findThrows) throw new Error('Failed to fetch');
            if (q.or && server.orError) return { data: null, count: null, error: server.orError };
            if (server.findError) return { data: null, count: null, error: server.findError };
            const id = q.or ? /\\"[^\\"]+\\":\\"([^\\"]+)\\"/.exec(q.or)?.[1] : Array.isArray(value) ? value[0] : value;
            const rows = server.linked[`${modelId}:${String(id)}`] ?? [];
            return { data: rows.slice(0, 1), count: rows.length, error: null };
          } finally {
            server.inFlight -= 1;
          }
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
import { RETIRE_TEXT } from '@/pages/Clients/lib/retire';
import type { AppModel, AppRecord } from '@/types';

const FSI = '⁨';
const PDI = '⁩';
const plain = (text: string) => text.replace(/[⁨⁩]/g, '');

const clients = {
  id: 'mc', name: 'clients', label_ar: 'العملاء', label_en: 'Clients', is_hardcoded: true, card_config: {},
  schema: { sections: [{ id: 's', fields: [{ id: 'cn', name: 'client_name', type: 'text' }] }] },
} as unknown as AppModel;
const followups = {
  id: 'mf', name: 'followups', label_ar: 'المتابعات', label_en: 'Follow-ups', is_hardcoded: true, card_config: { title_field_id: 'fc' },
  schema: { sections: [{ id: 's', fields: [
    { id: 'fc', name: 'client_id', type: 'lookup', lookup_model_id: 'mc', lookup_display_field: 'client_name' },
    { id: 'fu', name: 'post_visit_unit', type: 'lookup', lookup_model_id: 'mu', lookup_display_field: 'unit_name' },
  ] }] },
} as unknown as AppModel;
const units = {
  id: 'mu', name: 'units', label_ar: 'الوحدات', label_en: 'Units', is_hardcoded: false, card_config: {},
  schema: { sections: [{ id: 's', fields: [{ id: 'un', name: 'unit_name', type: 'text' }] }] },
} as unknown as AppModel;
/** Chats link to a client through two lookup fields: one read, its fields joined by or(). */
const chats = {
  id: 'mh', name: 'chats', label_ar: 'المحادثات', label_en: 'Chats', is_hardcoded: false, card_config: {},
  schema: { sections: [{ id: 's', fields: [
    { id: 'h1', name: 'client_link', type: 'lookup', lookup_model_id: 'mc' },
    { id: 'h2', name: 'other_client', type: 'lookup', lookup_model_id: 'mc' },
  ] }] },
} as unknown as AppModel;
const models = [clients, followups, units];
const nora = { id: 'c1', model_id: 'mc', data: { client_name: 'نورة' } } as unknown as AppRecord;
const sara = { id: 'c2', model_id: 'mc', data: { client_name: 'سارة' } } as unknown as AppRecord;
const huda = { id: 'c3', model_id: 'mc', data: { client_name: 'هدى' } } as unknown as AppRecord;
const unitA = { id: 'u1', model_id: 'mu', data: { unit_name: 'A-101' } } as unknown as AppRecord;
const unitB = { id: 'u2', model_id: 'mu', data: { unit_name: 'A-102' } } as unknown as AppRecord;
const records = {
  mc: [nora, sara, huda],
  mu: [unitA, unitB],
  // Sara's follow-up and unit A's visit are in the browser; Huda's follow-ups only on the server.
  mf: [{ id: 'f1', model_id: 'mf', data: { client_id: 'c2' } }, { id: 'f2', model_id: 'mf', data: { client_id: 'c1', post_visit_unit: 'u1' } }],
} as unknown as Record<string, AppRecord[]>;
const context = { models, records, isAr: true };

beforeEach(() => {
  Object.assign(server, { calls: [], rpcError: null, readRow: null, linked: {}, findError: null, orError: null, findThrows: false, deleted: [], hold: null, inFlight: 0, most: 0 });
  server.linked['mf:c3'] = [0, 1, 2].map((n) => ({ id: `f9${n}`, model_id: 'mf', data: { client_id: 'c3' } }));
});

const deleteAsked = () => server.calls.some((call) => call.startsWith('rpc record_delete'));
const noraUnlinked = { ...context, records: { ...records, mf: [records.mf![0]!] } };

describe('DHI-BW-4: a record other records link to is never deleted', () => {
  it('a client with a follow-up in the browser is held, naming it and counting it, and record_delete is never called', async () => {
    const outcome = await deleteRecordConfirmed(clients, sara, context);
    expect(outcome).toEqual({ kind: 'linked', first: 'متابعة · سارة', links: [{ modelId: 'mf', label: 'المتابعات', count: 1 }] });
    expect(deleteAsked()).toBe(false);
    expect(server.deleted).toEqual([]);
  });

  it('a client whose follow-ups only the server holds is held, with the server\'s count', async () => {
    const outcome = await deleteRecordConfirmed(clients, huda, context);
    expect(outcome).toEqual({ kind: 'linked', first: 'متابعة · هدى', links: [{ modelId: 'mf', label: 'المتابعات', count: 3 }] });
    expect(server.calls).toEqual(['find unified_records mf client_id "c3"']);
    expect(deleteAsked()).toBe(false);
  });

  it('a client nothing links to is deleted as before', async () => {
    expect(await deleteRecordConfirmed(clients, nora, noraUnlinked)).toEqual({ kind: 'deleted' });
    expect(server.calls).toEqual(['find unified_records mf client_id "c1"', 'rpc record_delete mc c1', 'read unified_records c1']);
    expect(server.deleted).toEqual(['c1']);
  });

  it('a lookup that fails holds the delete («can\'t confirm»), never allows it', async () => {
    server.findError = { code: '57014', message: 'canceling statement due to statement timeout' };
    expect(await deleteRecordConfirmed(clients, nora, noraUnlinked)).toEqual({ kind: 'unchecked' });
    server.findError = null;
    server.findThrows = true;
    expect(await deleteRecordConfirmed(clients, nora, noraUnlinked)).toEqual({ kind: 'unchecked' });
    expect(deleteAsked()).toBe(false);
    expect(server.deleted).toEqual([]);
  });

  it('a record type nothing points at deletes without a lookup', async () => {
    const lone = { ...clients, id: 'mx', name: 'notes' } as AppModel;
    expect(await deleteRecordConfirmed(lone, { ...nora, model_id: 'mx' }, context)).toEqual({ kind: 'deleted' });
    expect(server.calls.some((call) => call.startsWith('find'))).toBe(false);
  });

  it('BW4-BW-2: a unit a follow-up\'s post-visit unit points at is held; one nothing links to is deleted', async () => {
    expect(await deleteRecordConfirmed(units, unitA, context)).toMatchObject({ kind: 'linked', links: [{ modelId: 'mf', count: 1 }] });
    expect(await deleteRecordConfirmed(units, unitB, context)).toEqual({ kind: 'deleted' });
    expect(server.calls.filter((call) => call.startsWith('rpc'))).toEqual(['rpc record_delete mu u2']);
  });

  it('BW4-RV-1: one read per linking type (its fields joined by or()), and never more than four in flight', async () => {
    const withChats = { ...context, models: [...models, chats] };
    await deletes.findLinkedRecord(clients, 'c1', withChats.models, records, true);
    expect(server.calls).toEqual([
      'find unified_records mf client_id "c1"',
      'find unified_records mh or(data.cs."{\\"client_link\\":\\"c1\\"}",data.cs."{\\"other_client\\":\\"c1\\"}")',
    ]);
    server.calls = [];
    let release = () => undefined as void;
    server.hold = new Promise<void>((resolve) => { release = resolve; });
    const many = Array.from({ length: 30 }, (_, n) => ({ id: `cx${n}`, model_id: 'mc', data: { client_name: `x${n}` } }) as unknown as AppRecord);
    const run = deletes.deleteSelectionConfirmed(clients, many, withChats);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(server.inFlight).toBe(deletes.LINK_READS_AT_ONCE);
    release();
    await run;
    expect(server.most).toBeLessThanOrEqual(4);
    expect(server.calls.filter((call) => call.startsWith('find'))).toHaveLength(60);
  });

  it('BW4-RV-1: should PostgREST refuse the joined filter, each field is read on its own and the counts added', async () => {
    server.orError = { code: 'PGRST100', message: 'failed to parse logic tree' };
    server.linked['mh:c1'] = [{ id: 'h1', model_id: 'mh', data: { client_link: 'c1' } }];
    const check = await deletes.findLinkedRecord(clients, 'c1', [clients, chats], {}, true);
    expect(check).toMatchObject({ kind: 'linked', links: [{ modelId: 'mh', count: 2 }] });
    expect(server.calls).toHaveLength(3);
  });

  it('bulk: a selection with linked clients deletes only the others; the result is held, counted in proper forms', async () => {
    const outcomes = await deletes.deleteSelectionConfirmed(clients, [nora, sara, huda], noraUnlinked);
    expect(outcomes.map((x) => x.outcome.kind)).toEqual(['deleted', 'linked', 'linked']);
    expect(server.calls.filter((call) => call.startsWith('rpc'))).toEqual(['rpc record_delete mc c1']);
    const name = (r: AppRecord) => String(r.data.client_name);
    expect(deletes.bulkDeleteResult(outcomes, name, true, () => true)).toEqual({ kind: 'held', message: 'حُذف سجل واحد من 3. بقي سجلان لأن سجلات أخرى مرتبطة بها؛ تقاعدها بدلاً من حذفها.' });
    expect(deletes.bulkDeleteResult(outcomes, name, false, () => true)).toEqual({ kind: 'held', message: '1 of 3 records was deleted. 2 records stayed because other records link to them; retire them instead.' });
    // One held: singular forms; retire advice only where retire is open.
    const one = [outcomes[0]!, outcomes[1]!];
    expect(deletes.bulkDeleteResult(one, name, true, () => false)!.message).toBe('حُذف سجل واحد من 2. بقي سجل واحد لأن سجلات أخرى مرتبطة به.');
    expect(deletes.bulkDeleteResult(one, name, false, () => false)!.message).toBe('1 of 2 records was deleted. 1 record stayed because other records link to it.');
  });

  it('bulk: a refusal that is not a hold is a result to close, not a question', async () => {
    server.rpcError = { code: 'P0001', message: 'refused' };
    const outcomes = await deletes.deleteSelectionConfirmed(clients, [nora, sara], noraUnlinked);
    expect(deletes.bulkDeleteResult(outcomes, (r) => String(r.data.client_name), true)?.kind).toBe('failed');
    expect(deletes.bulkDeleteResult([{ record: nora, outcome: { kind: 'deleted' } }], () => 'x', true)).toBeNull();
  });

  it('bulk: a failed lookup holds every record in the selection it could not check', async () => {
    server.findError = { code: '', message: 'Failed to fetch' };
    const outcomes = await deletes.deleteSelectionConfirmed(clients, [nora, huda], noraUnlinked);
    expect(outcomes.map((x) => x.outcome.kind)).toEqual(['unchecked', 'unchecked']);
    expect(deleteAsked()).toBe(false);
    expect(deletes.bulkDeleteResult(outcomes, (r) => String(r.data.client_name), true)!.message).toBe('لم يُحذف شيء. بقي سجلان لأنه تعذّر التأكد من السجلات المرتبطة بها؛ حاول مرة أخرى.');
  });

  it('BW4-UI-2: counts read as Arabic and English count them', () => {
    expect([1, 2, 3, 10, 11, 99, 100, 103].map((n) => deletes.recordsAr(n))).toEqual(['سجل واحد', 'سجلان', '3 سجلات', '10 سجلات', '11 سجلًا', '99 سجلًا', '100 سجل', '103 سجلات']);
    expect(deletes.recordsAr(2, true)).toBe('سجلين');
    expect([1, 2].map(deletes.recordsEn)).toEqual(['1 record', '2 records']);
    expect(DELETE_TEXT.ar.bulkTitle(1)).toBe('حذف سجل واحد');
    expect(DELETE_TEXT.ar.bulkAction(2)).toBe('حذف سجلين نهائياً');
    expect(DELETE_TEXT.en.bulkAction(1)).toBe('Delete 1 record for good');
    expect(DELETE_TEXT.ar.bulkAllDeleted(3)).toBe('حُذف 3 سجلات');
  });
});

describe('the held words say what can be done (round 1)', () => {
  it('BW4-UI-1: retire is advised only where it is open; a retired client says so', () => {
    const t = DELETE_TEXT.ar;
    expect(plain(t.linkedHeld('متابعة · سارة', 'offer', 'clients'))).toBe('مرتبط به «متابعة · سارة». تقاعد العميل بدلاً من حذفه.');
    expect(plain(t.linkedHeld('متابعة · سارة', 'retired', 'clients'))).toBe('العميل متقاعد، ومرتبط به «متابعة · سارة»، فلا يُحذف.');
    expect(plain(DELETE_TEXT.en.linkedHeld('Follow-up · Sara', 'retired', 'clients'))).toBe('This client is retired and “Follow-up · Sara” is linked to it, so it is not deleted.');
    expect(t.linkedHeld('x', 'noedit', 'clients')).not.toContain('تقاعد العميل بدلاً');
    expect(DELETE_TEXT.en.linkedHeld('x', 'noedit', 'clients')).not.toMatch(/Retire the client instead/);
    expect(deletes.retireStateOf(clients, sara, true)).toBe('offer');
    expect(deletes.retireStateOf(clients, { ...sara, data: { ...sara.data, is_retired: true } }, true)).toBe('retired');
    expect(deletes.retireStateOf(clients, sara, false)).toBe('noedit');
    expect(deletes.retireStateOf(units, unitA, true)).toBe('none');
    expect(t.linkedLine('clients', false)).not.toContain('تقاعد');
    expect(t.linkedLine('clients', true)).toContain('تقاعدهم');
  });

  it('BW4-BW-3: the types and counts are named, with advice that can be followed; never «delete them»', () => {
    const links = [{ modelId: 'mu', label: 'الوحدات', count: 200 }, { modelId: 'mf', label: 'المتابعات', count: 3 }];
    expect(plain(DELETE_TEXT.ar.linkedHeld('وحدة A-101', 'none', 'all_projects', links)))
      .toBe('مرتبط به «وحدة A-101»، فلا يُحذف. أزل ارتباط تلك السجلات به أولاً. ترتبط به: الوحدات (200)، المتابعات (3).');
    expect(plain(DELETE_TEXT.en.linkedHeld('Unit A-101', 'none', 'all_projects', links.map((l) => ({ ...l, label: l.modelId === 'mu' ? 'Units' : 'Follow-ups' })))))
      .toBe('“Unit A-101” is linked to it, so it is not deleted. Remove those records’ link to it first. Linked to it: Units (200), Follow-ups (3).');
    expect(DELETE_TEXT.ar.linkedHeld('x', 'none', 'appointments')).toContain('غيّر حالته إلى «ملغي» بدلاً من حذفه');
    expect(DELETE_TEXT.en.linkedHeld('x', 'none', 'appointments')).toContain('Set its status to Cancelled instead');
    expect(DELETE_TEXT.ar.linkedHeld('x', 'none', 'followups')).toContain('«ملغاة»');
    const every = JSON.stringify([DELETE_TEXT.ar, DELETE_TEXT.en].map((t) => Object.values(t).map((v) => (typeof v === 'function' ? (v as (...a: unknown[]) => string)('X', 'none', 'followups') : v))));
    expect(every).not.toMatch(/احذفها|احذف ما يرتبط|Delete them|Delete what links/);
    expect(every).not.toMatch(/إن منع|if that stops|يبقى كما هو|stay as they are/);
  });

  it('BW4-UI-3: every inserted name is isolated (FSI … PDI) in both languages', () => {
    for (const t of [DELETE_TEXT.ar, DELETE_TEXT.en]) {
      for (const text of [t.refused('سارة', 'x'), t.linkedHeld('سارة', 'offer', 'clients'), t.heldTitle('سارة'), t.deleted('سارة'), t.linked('سارة')]) {
        expect(text).toContain(`${FSI}سارة${PDI}`);
      }
    }
    expect(DELETE_TEXT.en.deleted('عميل تجريبي 3')).toBe(`Deleted “${FSI}عميل تجريبي 3${PDI}”`);
  });

  it('the failure words name the record and the hold', () => {
    expect(plain(deletes.deleteFailureText({ kind: 'linked', first: 'متابعة · سارة', links: [] }, 'سارة', true, null, { state: 'offer', modelName: 'clients' })))
      .toBe('لم يُحذف «سارة»: مرتبط به «متابعة · سارة». تقاعد العميل بدلاً من حذفه.');
    expect(plain(deletes.deleteFailureText({ kind: 'unchecked' }, 'سارة', true))).toBe('لم يُحذف «سارة»: تعذّر التأكد من السجلات المرتبطة به، فلا يُحذف الآن. حاول مرة أخرى.');
  });

  it('BW4-BW-1: the browser\'s links make a held check at once, named and counted', () => {
    const index = deletes.linkedRecordIndex(clients, models, records);
    expect(deletes.knownLinkCheck(index.get('c2')!, models, records, true)).toEqual({ kind: 'linked', first: 'متابعة · سارة', links: [{ modelId: 'mf', label: 'المتابعات', count: 1 }] });
    expect(index.has('c3')).toBe(false);
  });

  it('BW4-BW-4: retire says open follow-ups are cancelled even when none are counted', () => {
    expect(RETIRE_TEXT.ar.retireConsequence(0)).toContain('وتُلغى متابعاته المفتوحة إن وُجدت');
    expect(RETIRE_TEXT.en.retireConsequence(0)).toContain('any open follow-ups they have will be cancelled');
    expect(RETIRE_TEXT.ar.retireConsequence(2)).toContain('متابعتان مفتوحتان');
  });
});
