/**
 * DHI-BW-4: record_delete checks only the delete grant, and a follow-up points at its client through a lookup value in
 * its data (no foreign key), so the server deletes a client with follow-ups and leaves them pointing at nothing. The
 * app therefore never sends a delete for a record another record links to, and holds it when it cannot check.
 * Round 1 (fix-bw4): the held words follow what retire can do (BW4-UI-1), bulk results are counted in proper forms
 * (BW4-UI-2), names are isolated (BW4-UI-3), reads are one per linking type and a few at a time (BW4-RV-1), the
 * held words name the types and counts with advice that can be followed (BW4-BW-3), and retire always says open
 * follow-ups are cancelled (BW4-BW-4). fix-bw6 (BW4-UI-6): a linked record is named by its type, and its own name is
 * dropped when it is the held record's (a follow-up titled by its client), empty or only a phone; the counts lead then.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({
  calls: [] as string[],
  rpcError: null as { code?: string; message?: string } | null,
  /** A refusal for one record id only (BW4-UI-4 mixes). */
  rpcErrors: {} as Record<string, { code?: string; message?: string }>,
  /** When set, every lookup answer is cut to this many rows (its count stays the full number). */
  cut: null as number | null,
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
        limit: async (n: number) => {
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
            // Every id the filter asks about (one per or() term), each term's id as the server would match it.
            const ids = q.or
              ? [...q.or.matchAll(/\\":\\?\[?\\"([^\\"]+)\\"/g)].map((m) => m[1]!)
              : [Array.isArray(value) ? value[0] : value].map(String);
            const seen = new Set<string>();
            const rows = [...new Set(ids)].flatMap((id) => (server.linked[`${modelId}:${id}`] ?? []) as Array<{ id: string }>)
              .filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)));
            const limit = server.cut ?? n;
            return { data: rows.slice(0, limit), count: rows.length, error: null };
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
        return { data: null, error: server.rpcErrors[args.p_id] ?? server.rpcError };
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
/** A follow-up as the held words name it: by its type; null when its name is the held record's own. */
const followup = (name: string | null = null) => ({ noun: 'متابعة', feminine: true, name });
const followupEn = (name: string | null = null) => ({ noun: 'a follow-up', feminine: false, name });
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
  Object.assign(server, { calls: [], rpcError: null, rpcErrors: {}, cut: null, readRow: null, linked: {}, findError: null, orError: null, findThrows: false, deleted: [], hold: null, inFlight: 0, most: 0 });
  server.linked['mf:c3'] = [0, 1, 2].map((n) => ({ id: `f9${n}`, model_id: 'mf', data: { client_id: 'c3' } }));
});

const deleteAsked = () => server.calls.some((call) => call.startsWith('rpc record_delete'));
const noraUnlinked = { ...context, records: { ...records, mf: [records.mf![0]!] } };

describe('DHI-BW-4: a record other records link to is never deleted', () => {
  it('a client with a follow-up in the browser is held, naming it and counting it, and record_delete is never called', async () => {
    const outcome = await deleteRecordConfirmed(clients, sara, context);
    // «متابعة · سارة» is the type and Sara's own name: no name of its own to give (BW4-UI-6).
    expect(outcome).toEqual({ kind: 'linked', first: followup(), links: [{ modelId: 'mf', label: 'المتابعات', count: 1 }] });
    expect(deleteAsked()).toBe(false);
    expect(server.deleted).toEqual([]);
  });

  it('a client whose follow-ups only the server holds is held, with the server\'s count', async () => {
    const outcome = await deleteRecordConfirmed(clients, huda, context);
    expect(outcome).toEqual({ kind: 'linked', first: followup(), links: [{ modelId: 'mf', label: 'المتابعات', count: 3 }] });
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
    // Twenty single checks at once (record pages, lists): four in flight, never more.
    const singles = Promise.all(Array.from({ length: 20 }, (_, n) => deletes.findLinkedRecord(clients, `cy${n}`, withChats.models, {}, true)));
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(server.inFlight).toBe(deletes.LINK_READS_AT_ONCE);
    release();
    await singles;
    expect(server.most).toBeLessThanOrEqual(4);
    expect(server.calls.filter((call) => call.startsWith('find'))).toHaveLength(40);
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
    expect(plain(t.linkedHeld(followup('زيارة المعرض'), 'offer', 'clients'))).toBe('مرتبطة به متابعة («زيارة المعرض»). تقاعد العميل بدلاً من حذفه.');
    expect(plain(t.linkedHeld(followup('زيارة المعرض'), 'retired', 'clients'))).toBe('العميل متقاعد، ومرتبطة به متابعة («زيارة المعرض»)، فلا يُحذف.');
    expect(plain(DELETE_TEXT.en.linkedHeld(followupEn('Show visit'), 'retired', 'clients'))).toBe('This client is retired and a follow-up (“Show visit”) is linked to it, so it is not deleted.');
    expect(t.linkedHeld(followup('x'), 'noedit', 'clients')).not.toContain('تقاعد العميل بدلاً');
    expect(DELETE_TEXT.en.linkedHeld(followupEn('x'), 'noedit', 'clients')).not.toMatch(/Retire the client instead/);
    expect(t.linkedHeld(followup(), 'noedit', 'clients')).not.toContain('تقاعد العميل بدلاً');
    expect(deletes.retireStateOf(clients, sara, true)).toBe('offer');
    expect(deletes.retireStateOf(clients, { ...sara, data: { ...sara.data, is_retired: true } }, true)).toBe('retired');
    expect(deletes.retireStateOf(clients, sara, false)).toBe('noedit');
    expect(deletes.retireStateOf(units, unitA, true)).toBe('none');
    expect(t.linkedLine('clients', false)).not.toContain('تقاعد');
    expect(t.linkedLine('clients', true)).toContain('تقاعدهم');
  });

  it('BW4-BW-3: the types and counts are named, with advice that can be followed; never «delete them»', () => {
    const links = [{ modelId: 'mu', label: 'الوحدات', count: 200 }, { modelId: 'mf', label: 'المتابعات', count: 3 }];
    const unit = { noun: 'وحدة', feminine: true, name: 'A-101' };
    expect(plain(DELETE_TEXT.ar.linkedHeld(unit, 'none', 'all_projects', links)))
      .toBe('مرتبطة به وحدة («A-101»)، فلا يُحذف. أزل ارتباط تلك السجلات به أولاً. ترتبط به: الوحدات (200)، المتابعات (3).');
    expect(plain(DELETE_TEXT.en.linkedHeld({ noun: 'a unit', feminine: false, name: 'A-101' }, 'none', 'all_projects', links.map((l) => ({ ...l, label: l.modelId === 'mu' ? 'Units' : 'Follow-ups' })))))
      .toBe('A unit (“A-101”) is linked to it, so it is not deleted. Remove those records’ link to it first. Linked to it: Units (200), Follow-ups (3).');
    expect(DELETE_TEXT.ar.linkedHeld(followup('x'), 'none', 'appointments')).toContain('غيّر حالته إلى «ملغي» بدلاً من حذفه');
    expect(DELETE_TEXT.en.linkedHeld(followupEn('x'), 'none', 'appointments')).toContain('Set its status to Cancelled instead');
    expect(DELETE_TEXT.ar.linkedHeld(followup('x'), 'none', 'followups')).toContain('«ملغاة»');
    const every = JSON.stringify([DELETE_TEXT.ar, DELETE_TEXT.en].map((t) => Object.values(t).map((v) => (typeof v === 'function' ? (v as (...a: unknown[]) => string)('X', 'none', 'followups') : v))));
    expect(every).not.toMatch(/احذفها|احذف ما يرتبط|Delete them|Delete what links/);
    expect(every).not.toMatch(/إن منع|if that stops|يبقى كما هو|stay as they are/);
  });

  it('BW4-UI-3: every inserted name is isolated (FSI … PDI) in both languages', () => {
    for (const t of [DELETE_TEXT.ar, DELETE_TEXT.en]) {
      for (const text of [t.refused('سارة', 'x'), t.linkedHeld(followup('سارة'), 'offer', 'clients'), t.heldTitle('سارة'), t.deleted('سارة'), t.linked(followup('سارة'))]) {
        expect(text).toContain(`${FSI}سارة${PDI}`);
      }
    }
    expect(DELETE_TEXT.en.deleted('عميل تجريبي 3')).toBe(`Deleted “${FSI}عميل تجريبي 3${PDI}”`);
  });

  it('the failure words name the record and the hold', () => {
    expect(plain(deletes.deleteFailureText({ kind: 'linked', first: followup('زيارة المعرض'), links: [] }, 'سارة', true, null, { state: 'offer', modelName: 'clients' })))
      .toBe('لم يُحذف «سارة»: مرتبطة به متابعة («زيارة المعرض»). تقاعد العميل بدلاً من حذفه.');
    expect(plain(deletes.deleteFailureText({ kind: 'unchecked' }, 'سارة', true))).toBe('لم يُحذف «سارة»: تعذّر التأكد من السجلات المرتبطة به، فلا يُحذف الآن. حاول مرة أخرى.');
  });

  it('BW4-BW-1: the browser\'s links make a held check at once, named and counted', () => {
    const index = deletes.linkedRecordIndex(clients, models, records);
    expect(deletes.knownLinkCheck(index.get('c2')!, models, records, true)).toEqual({ kind: 'linked', first: followup(), links: [{ modelId: 'mf', label: 'المتابعات', count: 1 }] });
    expect(index.has('c3')).toBe(false);
  });

  it('BW4-BW-4: retire says open follow-ups are cancelled even when none are counted', () => {
    expect(RETIRE_TEXT.ar.retireConsequence(0)).toContain('وتُلغى متابعاته المفتوحة إن وُجدت');
    expect(RETIRE_TEXT.en.retireConsequence(0)).toContain('any open follow-ups they have will be cancelled');
    expect(RETIRE_TEXT.ar.retireConsequence(2)).toContain('(اثنتان على الأقل)');
  });
});

describe('bulk results and reads (recheck 1)', () => {
  const name = (r: AppRecord) => String(r.data.client_name);
  const lina = { id: 'c4', model_id: 'mc', data: { client_name: 'لينا' } } as unknown as AppRecord;
  const reem = { id: 'c5', model_id: 'mc', data: { client_name: 'ريم' } } as unknown as AppRecord;
  const five = { ...noraUnlinked, records: { ...noraUnlinked.records, mc: [nora, sara, huda, lina, reem] } };
  const run = async (chosen: AppRecord[], isAr = true) => {
    const outcomes = await deletes.deleteSelectionConfirmed(clients, chosen, five);
    return { outcomes, result: deletes.bulkDeleteResult(outcomes, name, isAr, () => true) };
  };

  it('BW4-UI-4: nothing deleted, refused and linked: never «the rest were deleted»; held counted, refused named with why', async () => {
    server.rpcError = { code: '42501', message: 'Permission required' };
    const { result } = await run([sara, lina, reem]);
    expect(result!.kind).toBe('failed');
    expect(plain(result!.message)).toBe('لم يُحذف شيء. بقي سجل واحد لأن سجلات أخرى مرتبطة به؛ تقاعده بدلاً من حذفه. لم يُحذف «لينا»، «ريم»: لا تملك صلاحية حذفها. اطلب حذفها ممن يملك الصلاحية، كمدير النظام.');
    const en = deletes.bulkDeleteResult((await deletes.deleteSelectionConfirmed(clients, [sara, lina, reem], five)), name, false, () => true)!;
    expect(plain(en.message)).toBe('Nothing was deleted. 1 record stayed because other records link to it; retire it instead. “لينا”, “ريم” were not deleted: you may not delete them. Ask someone who may, such as an administrator.');
    expect(en.message + result!.message).not.toMatch(/البقية|The rest/);
  });

  it('BW4-UI-4: some deleted, one refused: the deleted count, then the refused record named with its reason', async () => {
    server.rpcErrors.c5 = { code: 'P0001', message: 'refused' };
    const { outcomes, result } = await run([nora, lina, reem]);
    expect(outcomes.map((x) => x.outcome.kind)).toEqual(['deleted', 'deleted', 'refused']);
    expect(plain(result!.message)).toBe('حُذف سجلان من 3. لم يُحذف «ريم»: رفض الخادم الحذف، ولم يُحذف شيء.');
    expect(result!.message).not.toContain('البقية');
  });

  it('BW4-UI-4: all refused: nothing deleted, every one named under its reason (offline and permission apart)', async () => {
    server.rpcErrors.c1 = { code: '42501', message: 'Permission required' };
    server.rpcErrors.c4 = { code: '', message: 'TypeError: Failed to fetch' };
    server.rpcErrors.c5 = { code: '42501', message: 'Permission required' };
    const { result } = await run([nora, lina, reem]);
    expect(result!.kind).toBe('failed');
    expect(plain(result!.message)).toBe('لم يُحذف شيء. لم يُحذف «نورة»، «ريم»: لا تملك صلاحية حذفها. اطلب حذفها ممن يملك الصلاحية، كمدير النظام. لم يُحذف «لينا»: تعذّر الاتصال. حاول مرة أخرى.');
  });

  it('BW4-UI-4: all held: nothing deleted, held counted with why, nothing named as refused', async () => {
    const { result } = await run([sara, huda]);
    expect(result).toEqual({ kind: 'held', message: 'لم يُحذف شيء. بقي سجلان لأن سجلات أخرى مرتبطة بها؛ تقاعدها بدلاً من حذفها.' });
  });

  it('BW4-UI-4: more than three refused are named three and counted', async () => {
    server.rpcError = { code: '42501', message: 'Permission required' };
    const many = Array.from({ length: 5 }, (_, n) => ({ id: `cz${n}`, model_id: 'mc', data: { client_name: `ع${n}` } }) as unknown as AppRecord);
    const outcomes = await deletes.deleteSelectionConfirmed(clients, many, five);
    expect(plain(deletes.bulkDeleteResult(outcomes, name, true)!.message)).toBe('لم يُحذف شيء. لم يُحذف «ع0»، «ع1»، «ع2» وسجلان غيرها: لا تملك صلاحية حذفها. اطلب حذفها ممن يملك الصلاحية، كمدير النظام.');
  });

  it('BW4-UI-5: English bulk names are in “…”, isolated', async () => {
    server.rpcError = { code: 'P0001', message: 'refused' };
    const outcomes = await deletes.deleteSelectionConfirmed(clients, [lina, reem], five);
    const message = deletes.bulkDeleteResult(outcomes, name, false)!.message;
    expect(message).toContain(`“${FSI}لينا${PDI}”, “${FSI}ريم${PDI}” were not deleted`);
    expect(message).not.toMatch(/[«»]/);
  });

  it('BW4-RV-4: a bulk delete reads once per linking type for each chunk of 20, and maps the answers back to each id', async () => {
    const withChats = { ...five, models: [...models, chats] };
    server.linked['mh:cb7'] = [{ id: 'h7', model_id: 'mh', data: { other_client: 'cb7' } }];
    server.linked['mf:cb33'] = [{ id: 'f33', model_id: 'mf', data: { client_id: 'cb33' } }, { id: 'f34', model_id: 'mf', data: { client_id: 'cb33' } }];
    const many = Array.from({ length: 45 }, (_, n) => ({ id: `cb${n}`, model_id: 'mc', data: { client_name: `b${n}` } }) as unknown as AppRecord);
    const outcomes = await deletes.deleteSelectionConfirmed(clients, many, withChats);
    const finds = server.calls.filter((call) => call.startsWith('find'));
    expect(finds).toHaveLength(6);
    expect(finds.every((call) => call.includes(' or('))).toBe(true);
    // The chats type's first read asks every (field, id) pair of its 20 ids: 40 terms.
    expect((finds.find((call) => call.includes(' mh '))!.match(/data\.cs\./g) ?? []).length).toBe(40);
    const kinds = Object.fromEntries(outcomes.map((x) => [x.record.id, x.outcome.kind]));
    expect(kinds.cb7).toBe('linked');
    expect(kinds.cb33).toBe('linked');
    expect(outcomes.find((x) => x.record.id === 'cb33')!.outcome).toMatchObject({ links: [{ modelId: 'mf', count: 2 }] });
    expect(outcomes.filter((x) => x.outcome.kind === 'deleted')).toHaveLength(43);
    // Every id was covered right before record_delete, and no linked one was sent.
    expect(server.calls.filter((call) => call.startsWith('rpc'))).toHaveLength(43);
    expect(server.calls.some((call) => / cb7$| cb33$/.test(call) && call.startsWith('rpc'))).toBe(false);
  });

  it('BW4-RV-4: a cut answer checks the unmatched ids one by one; a parse refusal falls back per id; any other error holds', async () => {
    server.linked['mf:c4'] = [{ id: 'f40', model_id: 'mf', data: { client_id: 'c4' } }];
    server.cut = 0;
    const cut = await deletes.findLinkedForSelection(clients, ['c4', 'c5'], models, five.records, true);
    expect(cut.get('c4')!.kind).toBe('linked');
    expect(cut.get('c5')!.kind).toBe('none');
    server.cut = null;
    server.calls = [];
    server.orError = { code: 'PGRST100', message: 'failed to parse logic tree' };
    const parsed = await deletes.findLinkedForSelection(clients, ['c4', 'c5'], models, five.records, true);
    expect(parsed.get('c4')!.kind).toBe('linked');
    expect(server.calls.filter((call) => !call.includes(' or('))).toHaveLength(2);
    server.orError = { code: '22P02', message: 'invalid input syntax for type json' };
    const other = await deletes.findLinkedForSelection(clients, ['c4', 'c5'], models, five.records, true);
    expect([other.get('c4')!.kind, other.get('c5')!.kind]).toEqual(['unknown', 'unknown']);
    // What the browser holds still names a link when the read fails.
    expect((await deletes.findLinkedForSelection(clients, ['c2'], models, five.records, true)).get('c2')!.kind).toBe('linked');
  });

  it('retire: a count shown is a floor («على الأقل», "at least")', () => {
    expect(RETIRE_TEXT.ar.retireConsequence(1)).toContain('وتُلغى متابعاته المفتوحة (واحدة على الأقل)');
    expect(RETIRE_TEXT.ar.retireConsequence(3)).toContain('(3 على الأقل)');
    expect(RETIRE_TEXT.en.retireConsequence(2)).toContain('their open follow-ups (at least 2) will be cancelled');
  });
});

describe('BW4-UI-6: a linked record is named by its type, never by the held record\'s own name', () => {
  /** Phone calls, titled by the customer's phone (as on TEST and the sample clients). */
  const calls = {
    id: 'mp', name: 'phone_calls', label_ar: 'المكالمات', label_en: 'Phone Calls', is_hardcoded: true, card_config: { title_field_id: 'pp' },
    schema: { sections: [{ id: 's', fields: [
      { id: 'pp', name: 'customer_phone', type: 'phone' },
      { id: 'pl', name: 'client_link', type: 'lookup', lookup_model_id: 'mc', lookup_display_field: 'client_name' },
    ] }] },
  } as unknown as AppModel;
  const withCalls = [clients, followups, units, calls];
  // Lina's follow-up carries her name (the workflow copies client_name onto it: its title is only her name) and her
  // phone call only a phone number; nothing else links to her.
  const lina = { id: 'c4', model_id: 'mc', data: { client_name: 'BW4 review · linked' } } as unknown as AppRecord;
  const selfRecords = {
    ...records,
    mc: [...records.mc!, lina],
    mf: [...records.mf!, { id: 'f4', model_id: 'mf', data: { client_id: 'c4', client_name: 'BW4 review · linked' } }],
    mp: [{ id: 'p4', model_id: 'mp', data: { client_link: 'c4', customer_phone: '+12025550111' } }],
  } as unknown as Record<string, AppRecord[]>;
  const both = (isAr: boolean) => [
    { modelId: 'mf', label: isAr ? 'المتابعات' : 'Follow-ups', count: 1 },
    { modelId: 'mp', label: isAr ? 'المكالمات' : 'Phone Calls', count: 1 },
  ];

  it('a follow-up titled only by its client gives no name; the words lead with the counts (AR and EN)', async () => {
    const ar = await deletes.findLinkedRecord(clients, 'c4', withCalls, selfRecords, true);
    expect(ar).toEqual({ kind: 'linked', first: followup(), links: both(true) });
    const en = await deletes.findLinkedRecord(clients, 'c4', withCalls, selfRecords, false);
    expect(en).toEqual({ kind: 'linked', first: followupEn(), links: both(false) });
    if (ar.kind !== 'linked' || en.kind !== 'linked') throw new Error('not linked');
    expect(plain(DELETE_TEXT.ar.linkedHeld(ar.first, 'offer', 'clients', ar.links))).toBe('ترتبط به: المتابعات (1)، المكالمات (1). تقاعد العميل بدلاً من حذفه.');
    expect(plain(DELETE_TEXT.en.linkedHeld(en.first, 'offer', 'clients', en.links))).toBe('Linked to it: Follow-ups (1), Phone Calls (1). Retire the client instead of deleting it.');
    for (const text of [DELETE_TEXT.ar.linkedHeld(ar.first, 'offer', 'clients', ar.links), DELETE_TEXT.en.linkedHeld(en.first, 'offer', 'clients', en.links)]) {
      expect(plain(text)).not.toContain('BW4 review · linked');
    }
  });

  it('every state leads with the counts when there is no name: retired, no edit, other types', () => {
    const links = both(true);
    expect(plain(DELETE_TEXT.ar.linkedHeld(followup(), 'retired', 'clients', links))).toBe('ترتبط به: المتابعات (1)، المكالمات (1). العميل متقاعد، فلا يُحذف.');
    expect(plain(DELETE_TEXT.ar.linkedHeld(followup(), 'noedit', 'clients', links))).toBe('ترتبط به: المتابعات (1)، المكالمات (1)، فلا يُحذف. اطلب تقاعده ممن يملك تعديله.');
    expect(plain(DELETE_TEXT.ar.linkedHeld(followup(), 'none', 'units', links))).toBe('ترتبط به: المتابعات (1)، المكالمات (1)، فلا يُحذف. أزل ارتباط تلك السجلات به أولاً.');
    const en = both(false);
    expect(plain(DELETE_TEXT.en.linkedHeld(followupEn(), 'retired', 'clients', en))).toBe('Linked to it: Follow-ups (1), Phone Calls (1). This client is retired, so it is not deleted.');
    expect(plain(DELETE_TEXT.en.linkedHeld(followupEn(), 'noedit', 'clients', en))).toBe('Linked to it: Follow-ups (1), Phone Calls (1), so it is not deleted. Ask someone who may change it to retire it.');
    expect(plain(DELETE_TEXT.en.linkedHeld(followupEn(), 'none', 'appointments', en))).toBe('Linked to it: Follow-ups (1), Phone Calls (1), so it is not deleted. Set its status to Cancelled instead.');
    // No counts known (a refusal with no lookup): still no self-name.
    expect(plain(DELETE_TEXT.ar.linkedHeld(followup(), 'offer', 'clients'))).toBe('سجلات أخرى مرتبطة به. تقاعد العميل بدلاً من حذفه.');
    expect(plain(DELETE_TEXT.en.linkedHeld(followupEn(), 'offer', 'clients'))).toBe('Other records are linked to it. Retire the client instead of deleting it.');
  });

  it('a phone call titled only by a phone number gives no name, in Latin or Arabic digits', async () => {
    const onlyCall = { ...selfRecords, mf: records.mf! };
    const check = await deletes.findLinkedRecord(clients, 'c4', withCalls, onlyCall, false);
    expect(check).toEqual({ kind: 'linked', first: { noun: 'a phone call', feminine: false, name: null }, links: [{ modelId: 'mp', label: 'Phone Calls', count: 1 }] });
    const arabicDigits = { ...onlyCall, mp: [{ id: 'p5', model_id: 'mp', data: { client_link: 'c4', customer_phone: '+٩٦٦٥٠٠٠٠٠٠٠١' } }] } as unknown as Record<string, AppRecord[]>;
    expect(await deletes.findLinkedRecord(clients, 'c4', withCalls, arabicDigits, true)).toMatchObject({ kind: 'linked', first: { noun: 'مكالمة', feminine: true, name: null } });
    expect(plain(DELETE_TEXT.en.linkedHeld({ noun: 'a phone call', feminine: false, name: null }, 'offer', 'clients', [{ modelId: 'mp', label: 'Phone Calls', count: 1 }])))
      .not.toMatch(/\+1202|“\+/);
  });

  it('a linked record with a name of its own is named after its type: «مرتبطة به متابعة («…»)» / "A follow-up (“…”) is linked to it"', async () => {
    // A follow-up's post-visit unit: titled «متابعة · نورة», which is not the unit's own name.
    const ar = await deletes.findLinkedRecord(units, 'u1', models, records, true);
    expect(ar).toEqual({ kind: 'linked', first: followup('نورة'), links: [{ modelId: 'mf', label: 'المتابعات', count: 1 }] });
    if (ar.kind !== 'linked') throw new Error('not linked');
    expect(DELETE_TEXT.ar.linkedHeld(ar.first, 'none', 'units', ar.links))
      .toBe(`مرتبطة به متابعة («${FSI}نورة${PDI}»)، فلا يُحذف. أزل ارتباط تلك السجلات به أولاً. ترتبط به: ${FSI}المتابعات${PDI} (1).`);
    const en = await deletes.findLinkedRecord(units, 'u1', models, records, false);
    if (en.kind !== 'linked') throw new Error('not linked');
    expect(en.first).toEqual(followupEn('نورة'));
    expect(DELETE_TEXT.en.linkedHeld(en.first, 'none', 'units', en.links))
      .toBe(`A follow-up (“${FSI}نورة${PDI}”) is linked to it, so it is not deleted. Remove those records’ link to it first. Linked to it: ${FSI}Follow-ups${PDI} (1).`);
    expect(DELETE_TEXT.en.linkedHeld(en.first, 'none', 'units', en.links)).not.toMatch(/[«»]/);
  });

  it('the type agrees in Arabic (masculine «مرتبط به موعد», feminine «مرتبطة به متابعة»); a type with no singular is «سجل من …»', () => {
    const appointments = { id: 'ma', name: 'appointments', label_ar: 'المواعيد', label_en: 'Appointments' } as AppModel;
    expect(deletes.linkedNoun(appointments, true)).toEqual({ noun: 'موعد', feminine: false });
    expect(deletes.linkedNoun(appointments, false)).toEqual({ noun: 'an appointment', feminine: false });
    expect(plain(DELETE_TEXT.ar.linkedHeld({ ...deletes.linkedNoun(appointments, true), name: 'زيارة المعرض' }, 'offer', 'clients'))).toBe('مرتبط به موعد («زيارة المعرض»). تقاعد العميل بدلاً من حذفه.');
    expect(plain(DELETE_TEXT.en.linkedHeld({ ...deletes.linkedNoun(appointments, false), name: 'Show visit' }, 'offer', 'clients'))).toBe('An appointment (“Show visit”) is linked to it. Retire the client instead of deleting it.');
    const custom = { id: 'mz', name: 'site_notes', label_ar: 'ملاحظات الموقع', label_en: 'Site notes' } as AppModel;
    expect(deletes.linkedNoun(custom, true)).toEqual({ noun: `سجل من ${FSI}ملاحظات الموقع${PDI}`, feminine: false });
    expect(plain(DELETE_TEXT.en.linkedHeld({ ...deletes.linkedNoun(custom, false), name: 'Gate code' }, 'offer', 'clients'))).toBe('A record of Site notes (“Gate code”) is linked to it. Retire the client instead of deleting it.');
  });

  it('the server\'s 23503 refusal names the type too, and drops a self-name', () => {
    expect(plain(DELETE_TEXT.ar.linked(followup('نورة')))).toBe('سجلات أخرى مرتبطة به، منها متابعة («نورة»)، فيبقى. أزل ارتباطها به أولاً.');
    expect(plain(DELETE_TEXT.ar.linked(followup()))).toBe('سجلات أخرى مرتبطة به، منها متابعة، فيبقى. أزل ارتباطها به أولاً.');
    expect(plain(DELETE_TEXT.en.linked(followupEn('Nora')))).toBe('other records depend on it, including a follow-up (“Nora”), so it stays. Remove their link to it first.');
    expect(plain(DELETE_TEXT.en.linked(followupEn()))).toBe('other records depend on it, including a follow-up, so it stays. Remove their link to it first.');
    expect(plain(deletes.deleteFailureText({ kind: 'refused', code: '23503' }, 'سارة', true, followup()))).toBe('لم يُحذف «سارة»: سجلات أخرى مرتبطة به، منها متابعة، فيبقى. أزل ارتباطها به أولاً.');
  });

  it('the row\'s words (the browser\'s index) and the bulk result give no self-name either', async () => {
    const index = deletes.linkedRecordIndex(clients, withCalls, selfRecords);
    const known = deletes.knownLinkCheck(index.get('c4')!, withCalls, selfRecords, true);
    expect(known).toEqual({ kind: 'linked', first: followup(), links: both(true) });
    expect(deletes.linkedNameFromIndex(index, 'c4', withCalls, selfRecords, false)).toEqual(followupEn());
    expect(deletes.firstLinkedRecordName(clients, 'c4', withCalls, selfRecords, true)).toEqual(followup());
    // One record selected: the bulk result is its own hold, named, then the counts.
    const ctx = { models: withCalls, records: selfRecords, isAr: true };
    const outcomes = await deletes.deleteSelectionConfirmed(clients, [lina], ctx);
    const name = (r: AppRecord) => String(r.data.client_name);
    const hold = () => ({ state: 'offer' as const, modelName: 'clients' });
    expect(plain(deletes.bulkDeleteResult(outcomes, name, true, () => true, hold)!.message))
      .toBe('لم يُحذف «BW4 review · linked»: ترتبط به: المتابعات (1)، المكالمات (1). تقاعد العميل بدلاً من حذفه.');
    const en = await deletes.deleteSelectionConfirmed(clients, [lina], { ...ctx, isAr: false });
    expect(plain(deletes.bulkDeleteResult(en, name, false, () => true, hold)!.message))
      .toBe('“BW4 review · linked” was not deleted: Linked to it: Follow-ups (1), Phone Calls (1). Retire the client instead of deleting it.');
    expect(deleteAsked()).toBe(false);
    // Found only on the server (the bulk read): no self-name.
    const huda3 = await deletes.findLinkedForSelection(clients, ['c3'], models, records, true);
    expect(huda3.get('c3')).toEqual({ kind: 'linked', first: followup(), links: [{ modelId: 'mf', label: 'المتابعات', count: 3 }] });
  });

  it('a count with no row to name is named by its type alone', async () => {
    server.cut = 0;
    const check = await deletes.findLinkedRecord(clients, 'c3', models, records, true);
    expect(check).toEqual({ kind: 'linked', first: followup(), links: [{ modelId: 'mf', label: 'المتابعات', count: 3 }] });
  });
});
