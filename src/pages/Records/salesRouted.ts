/**
 * Deleting records honestly (DG-RV-2, DG-BW-3, DG-RV-3, DG-RV-4), shared by the records list and the record page.
 *
 * - A follow-up that sales routing assigned has a row in the allocation record (app_sales_allocations), which refuses
 *   its delete (ON DELETE RESTRICT). That record is not readable in the browser; routing writes allocation_day and
 *   routing_reason on the follow-up itself, so those mark it, and «حذف» is held with its reason.
 * - The store's delete (appStore deleteRecord) removes the row at once and treats a delete the row rules turned into
 *   nothing as done. So the screens delete on the server first, through record_delete for every record type, and
 *   wait for its answer (deleteOnServer); only a confirmed delete is then removed locally, through the store (its own
 *   server delete is then a 0-row no-op).
 * - A record other records link to through a lookup field (a follow-up's client) is never deleted here (DHI-BW-4):
 *   record_delete checks only the delete grant, and a lookup is a value in the record's data, not a foreign key, so
 *   the server would delete the client and leave its follow-ups pointing at nothing. Before any delete the app looks
 *   for a linked record, first among the records it holds and then on the server (findLinkedRecord); a link found
 *   holds «حذف» with its reason, and a lookup that fails holds it too («can't confirm»), never allowing the delete.
 *   A client is retired instead (lib/retire.ts). The server lookup sees only the records this person may read.
 */
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import type { AppModel, AppRecord, ModelField as AppField } from '@/types';
import { recordPageTitle } from './recordTitles';

export function salesRouted(model: { name: string }, record: AppRecord): boolean {
  if (model.name !== 'followups') return false;
  const data = record.data ?? {};
  return Boolean(data.allocation_day) || Boolean(data.routing_reason);
}

export const DELETE_TEXT = {
  ar: {
    routed: 'لا تُحذف: وزّعها نظام المبيعات. غيّر حالتها إلى «ملغاة» بدلاً من الحذف.',
    routedLine: 'متابعات التوزيع لا تُحذف؛ غيّر حالتها إلى «ملغاة».',
    bulkRouted: 'بين المحدد متابعات وزّعها نظام المبيعات ولا تُحذف؛ ألغِ تحديدها أو غيّر حالتها إلى «ملغاة».',
    refused: (name: string, why: string) => `لم يُحذف «${name}»: ${why}`,
    noPermission: 'لا تملك صلاحية حذفه. اطلب حذفه ممن يملك الصلاحية، كمدير النظام.',
    linked: (first: string | null) => (first
      ? `سجلات أخرى مرتبطة به، منها «${first}»، فيبقى. احذفها أو أزل ارتباطها به أولاً.`
      : 'سجلات أخرى مرتبطة به، فيبقى. احذفها أو أزل ارتباطها به أولاً.'),
    notDone: 'رفض الخادم الحذف، ولم يُحذف شيء.',
    noDeleteHere: 'لا تملك صلاحية الحذف هنا.',
    consequence: 'يُحذف السجل نهائياً ولا يمكن التراجع.',
    bulkConsequence: (n: number) => `تُحذف ${n} سجلات نهائياً ولا يمكن التراجع، إلا ما ترتبط به سجلات أخرى فلا يُحذف.`,
    // DHI-BW-4: a record other records link to is held, and says so; a client is retired instead.
    linkedHeld: (first: string, retire: boolean) => (retire
      ? `مرتبط به «${first}». تقاعد العميل بدلاً من حذفه.`
      : `مرتبط به «${first}»، فلا يُحذف. احذف ما يرتبط به أو أزل ارتباطه به أولاً.`),
    linkedUnknown: 'تعذّر التأكد من السجلات المرتبطة به، فلا يُحذف الآن. حاول مرة أخرى.',
    linkedLine: (retire: boolean) => (retire
      ? 'العملاء المرتبطة بهم سجلات أخرى لا يُحذفون؛ تقاعدهم بدلاً من حذفهم.'
      : 'ما ترتبط به سجلات أخرى لا يُحذف؛ احذف ما يرتبط به أو أزل ارتباطه أولاً.'),
    heldTitle: (name: string) => `لا يُحذف «${name}»`,
    checking: 'جارٍ التحقق من السجلات المرتبطة…',
    close: 'إغلاق',
    bulkLinked: (n: number, retire: boolean) => `بقي ${n} لأن سجلات أخرى مرتبطة بها${retire ? '؛ تقاعدها بدلاً من حذفها' : ''}.`,
    bulkUnknown: (n: number) => `بقي ${n} لأنه تعذّر التأكد من السجلات المرتبطة بها؛ حاول مرة أخرى.`,
    bulkDeleted: (n: number, total: number) => (n ? `حُذف ${n} من ${total}.` : 'لم يُحذف شيء.'),
    deleted: (name: string) => `حُذف «${name}»`,
    offline: 'لم يُحذف السجل: تعذّر الاتصال. حاول مرة أخرى.',
    deleting: 'جارٍ الحذف…',
    some: (failed: number, total: number, names: string) => `لم يُحذف ${failed} من ${total}: ${names}. البقية حُذفت.`,
  },
  en: {
    routed: 'Cannot be deleted: sales routing assigned it. Set its status to Cancelled instead.',
    routedLine: 'Follow-ups sales routing assigned cannot be deleted; set their status to Cancelled.',
    bulkRouted: 'The selection includes follow-ups sales routing assigned, which cannot be deleted; unselect them or set them to Cancelled.',
    refused: (name: string, why: string) => `“${name}” was not deleted: ${why}`,
    noPermission: 'you may not delete it. Ask someone who may, such as an administrator.',
    linked: (first: string | null) => (first
      ? `other records depend on it, including “${first}”, so it stays. Delete them or remove their link to it first.`
      : 'other records depend on it, so it stays. Delete them or remove their link to it first.'),
    notDone: 'the server refused the delete, and nothing was deleted.',
    noDeleteHere: 'You may not delete records here.',
    consequence: 'The record is deleted for good and cannot be undone.',
    bulkConsequence: (n: number) => `${n} records are deleted for good and cannot be undone, except any that other records link to, which are not deleted.`,
    linkedHeld: (first: string, retire: boolean) => (retire
      ? `“${first}” is linked to it. Retire the client instead of deleting it.`
      : `“${first}” is linked to it, so it is not deleted. Delete what links to it or remove that link first.`),
    linkedUnknown: 'Its linked records could not be checked, so it is not deleted now. Try again.',
    linkedLine: (retire: boolean) => (retire
      ? 'Clients that other records link to are not deleted; retire them instead.'
      : 'Records that other records link to are not deleted; delete what links to them or remove that link first.'),
    heldTitle: (name: string) => `“${name}” is not deleted`,
    checking: 'Checking linked records…',
    close: 'Close',
    bulkLinked: (n: number, retire: boolean) => `${n} stayed because other records link to them${retire ? '; retire them instead' : ''}.`,
    bulkUnknown: (n: number) => `${n} stayed because their linked records could not be checked; try again.`,
    bulkDeleted: (n: number, total: number) => (n ? `${n} of ${total} were deleted.` : 'Nothing was deleted.'),
    deleted: (name: string) => `Deleted “${name}”`,
    offline: 'The record was not deleted: the connection failed. Try again.',
    deleting: 'Deleting…',
    some: (failed: number, total: number, names: string) => `${failed} of ${total} were not deleted: ${names}. The rest were deleted.`,
  },
} as const;

/** What the server said about a delete. */
export type DeleteOutcome =
  | { kind: 'deleted' }
  /** Nothing was deleted: the row rules left it (no rows), or a coded refusal (42501 permission, 23503 linked). */
  | { kind: 'refused'; code: string | null }
  /** No answer: the connection failed. Nothing is claimed. */
  | { kind: 'offline' }
  /** Not asked (DHI-BW-4): another record links to it, named as its page names it. */
  | { kind: 'linked'; first: string }
  /** Not asked (DHI-BW-4): whether another record links to it could not be checked. */
  | { kind: 'unchecked' };

type ServerError = { code?: string | null; message?: string } | null;
/** The two server calls a delete makes, so a preview can answer them in the page. */
export interface DeleteServer {
  recordDelete: (args: { p_model_id: string; p_id: string }) => Promise<{ error: ServerError }>;
  readBack: (recordId: string) => Promise<{ data: { id: string } | null; error: ServerError }>;
  /** One record of `modelId` (other than `recordId`) whose lookup `field` holds `recordId`, or null (DHI-BW-4). */
  findLinked?: (args: { modelId: string; field: string; recordId: string; multi: boolean }) => Promise<{ data: AppRecord | null; error: ServerError }>;
}

let previewServer: DeleteServer | null = null;
/** Previews answer the server's record_delete and read-back in the page (never the network). */
export function installServerDeletePreview(server: DeleteServer) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') throw new Error('Preview fixtures are development-only');
  previewServer = server;
}

/** A PostgREST error carries a code; a failed request (no answer) does not. */
function outcomeOf(error: { code?: string | null; message?: string } | null): DeleteOutcome | null {
  if (!error) return null;
  const code = error.code?.trim() || null;
  if (!code && /fetch|network|timeout|abort/i.test(error.message ?? '')) return { kind: 'offline' };
  return code ? { kind: 'refused', code } : { kind: 'offline' };
}

/**
 * Deletes on the server and waits for its answer (DHIF-RV-1): every record type goes through record_delete, which
 * applies the role's delete grant and its own/team scope (app_private.record_allowed) and refuses with 42501; a
 * direct delete on the records table is open only to the service role, so it left every other person's delete at
 * 0 rows. Then unified_records is read to see the row is gone (record_delete says nothing when it left the row).
 */
function activeServer(): DeleteServer | null {
  const client = supabase;
  return previewServer ?? (client ? {
    recordDelete: async (args) => client.rpc('record_delete', args),
    readBack: async (id) => client.from('unified_records').select('id').eq('id', id).maybeSingle(),
    // The lookup's value is the linked record's id (a list of ids for a multi lookup): jsonb containment matches
    // either, so {"client_id": id} or {"client_id": [id]}.
    findLinked: async ({ modelId, field, recordId, multi }) => {
      const { data, error } = await client.from('unified_records').select('*')
        .eq('model_id', modelId)
        .neq('id', recordId)
        .contains('data', { [field]: multi ? [recordId] : recordId })
        .limit(1);
      return { data: ((data ?? []) as AppRecord[])[0] ?? null, error };
    },
  } : null);
}

export async function deleteOnServer(model: Pick<AppModel, 'id' | 'is_hardcoded'>, recordId: string): Promise<DeleteOutcome> {
  const server = activeServer();
  if (!server) return { kind: 'offline' };
  try {
    const { error } = await server.recordDelete({ p_model_id: model.id, p_id: recordId });
    const failed = outcomeOf(error);
    if (failed) return failed;
    const read = await server.readBack(recordId);
    const unread = outcomeOf(read.error);
    if (unread) return unread;
    return read.data ? { kind: 'refused', code: null } : { kind: 'deleted' };
  } catch {
    return { kind: 'offline' };
  }
}

/**
 * The words for a delete that did not happen, naming the record (DHI-BW-3): the two reasons are told apart.
 * No permission: a coded 42501, or a delete the row rules turned into nothing (no rows, no code). Linked: 23503, naming
 * the first linked record when it is known. Any other code: the server refused it and nothing was deleted.
 */
export function deleteFailureText(outcome: DeleteOutcome, name: string, isAr: boolean, firstLinked: string | null = null, retire = false): string {
  const text = DELETE_TEXT[isAr ? 'ar' : 'en'];
  if (outcome.kind === 'offline') return text.offline;
  if (outcome.kind === 'linked') return text.refused(name, text.linkedHeld(outcome.first, retire));
  if (outcome.kind === 'unchecked') return text.refused(name, text.linkedUnknown);
  const code = outcome.kind === 'refused' ? outcome.code : null;
  const why = code === null || code === '42501' ? text.noPermission
    : code === '23503' ? text.linked(firstLinked)
      : text.notDone;
  return text.refused(name, why);
}

/** The lookup fields of other record types that point at this record type, in model order. */
function linkFieldsTo(modelId: string, models: AppModel[]): Array<{ other: AppModel; fields: AppField[] }> {
  return models.flatMap((other) => {
    const fields = (other.schema?.sections ?? []).flatMap((section) => section.fields)
      .filter((f) => f.type === 'lookup' && f.lookup_model_id === modelId);
    return fields.length ? [{ other, fields }] : [];
  });
}

const linksTo = (record: AppRecord, field: AppField, recordId: string) => {
  const value = record.data?.[field.name];
  return value === recordId || (Array.isArray(value) && value.includes(recordId));
};

/** A linked record named as its page names it; the record type's name when that cannot be worked out. */
function linkedName(other: AppModel, linked: AppRecord, models: AppModel[], records: Record<string, AppRecord[]>, isAr: boolean): string {
  try {
    return recordPageTitle(other, linked, isAr, { models, records });
  } catch {
    return (isAr ? other.label_ar : other.label_en) || other.name;
  }
}

/**
 * The first record this one has in the browser that links to it (a follow-up's client field pointing at a client),
 * named as its page names it; null when none is loaded. Used to say which linked record holds a delete (DHI-BW-3).
 */
export function firstLinkedRecordName(
  model: Pick<AppModel, 'id'>,
  recordId: string,
  models: AppModel[],
  records: Record<string, AppRecord[]>,
  isAr: boolean,
): string | null {
  for (const { other, fields } of linkFieldsTo(model.id, models)) {
    const linked = (records[other.id] ?? []).find((r) => r.id !== recordId && fields.some((f) => linksTo(r, f, recordId)));
    if (linked) return linkedName(other, linked, models, records, isAr);
  }
  return null;
}

/**
 * For a list (DHI-BW-4): every record of this type that a record in the browser links to, with the first such record,
 * built once per list rather than searched per row. Names are worked out only when asked.
 */
export function linkedRecordIndex(
  model: Pick<AppModel, 'id'>,
  models: AppModel[],
  records: Record<string, AppRecord[]>,
): Map<string, { other: AppModel; record: AppRecord }> {
  const index = new Map<string, { other: AppModel; record: AppRecord }>();
  for (const { other, fields } of linkFieldsTo(model.id, models)) {
    for (const record of records[other.id] ?? []) {
      for (const field of fields) {
        const value = record.data?.[field.name];
        for (const id of Array.isArray(value) ? value : [value]) {
          if (typeof id === 'string' && id && id !== record.id && !index.has(id)) index.set(id, { other, record });
        }
      }
    }
  }
  return index;
}

/** Names the first linked record an index holds for this record, or null. */
export function linkedNameFromIndex(
  index: Map<string, { other: AppModel; record: AppRecord }>,
  recordId: string,
  models: AppModel[],
  records: Record<string, AppRecord[]>,
  isAr: boolean,
): string | null {
  const hit = index.get(recordId);
  return hit ? linkedName(hit.other, hit.record, models, records, isAr) : null;
}

/** Whether another record links to this one: named, none, or not known (the lookup failed). */
export type LinkCheck = { kind: 'none' } | { kind: 'linked'; first: string } | { kind: 'unknown' };

/**
 * DHI-BW-4: looks for a record that links to this one: first among the records the browser holds, then on the server
 * (one read per lookup field that points at this record type). A failed or missing lookup is «unknown», which holds
 * the delete as a link does: the app never deletes what it could not check.
 */
export async function findLinkedRecord(
  model: Pick<AppModel, 'id'>,
  recordId: string,
  models: AppModel[],
  records: Record<string, AppRecord[]>,
  isAr: boolean,
): Promise<LinkCheck> {
  const known = firstLinkedRecordName(model, recordId, models, records, isAr);
  if (known) return { kind: 'linked', first: known };
  const links = linkFieldsTo(model.id, models);
  if (!links.length) return { kind: 'none' };
  const find = activeServer()?.findLinked;
  if (!find) return { kind: 'unknown' };
  const asks = links.flatMap(({ other, fields }) => fields.map((field) => ({ other, field })));
  const answers = await Promise.all(asks.map(async ({ other, field }) => {
    try {
      const { data, error } = await find({ modelId: other.id, field: field.name, recordId, multi: !!field.is_multi });
      return error ? 'failed' as const : data ? { other, record: data } : null;
    } catch {
      return 'failed' as const;
    }
  }));
  const found = answers.find((a): a is { other: AppModel; record: AppRecord } => !!a && a !== 'failed');
  if (found) return { kind: 'linked', first: linkedName(found.other, found.record, models, records, isAr) };
  return answers.includes('failed') ? { kind: 'unknown' } : { kind: 'none' };
}

/** Whether a held delete can offer retire instead: clients only (the store's retireClient). */
export function retireOffered(model: Pick<AppModel, 'name'>): boolean {
  return model.name === 'clients';
}

/**
 * Deletes a record: first the linked-record check (DHI-BW-4: a linked or unchecked record is never sent to the
 * server), then the server; only a confirmed delete is then removed locally (the store's deleteRecord, whose own
 * server delete is then a harmless no-op). Anything else changes nothing here.
 */
export async function deleteRecordConfirmed(
  model: Pick<AppModel, 'id' | 'is_hardcoded'>,
  record: AppRecord,
  context: { models: AppModel[]; records: Record<string, AppRecord[]>; isAr: boolean },
): Promise<DeleteOutcome> {
  const link = await findLinkedRecord(model, record.id, context.models, context.records, context.isAr);
  if (link.kind === 'linked') return { kind: 'linked', first: link.first };
  if (link.kind === 'unknown') return { kind: 'unchecked' };
  const outcome = await deleteOnServer(model, record.id);
  if (outcome.kind === 'deleted') useAppStore.getState().deleteRecord(model.id, record.id);
  return outcome;
}

/**
 * Deletes a selection (bulk), each record through deleteRecordConfirmed: what others link to (or could not be
 * checked) is held and never sent to the server (DHI-BW-4).
 */
export async function deleteSelectionConfirmed(
  model: Pick<AppModel, 'id' | 'is_hardcoded'>,
  chosen: AppRecord[],
  context: { models: AppModel[]; records: Record<string, AppRecord[]>; isAr: boolean },
): Promise<Array<{ record: AppRecord; outcome: DeleteOutcome }>> {
  return Promise.all(chosen.map(async (record) => ({ record, outcome: await deleteRecordConfirmed(model, record, context) })));
}

/**
 * What a bulk delete says when not everything was deleted, or null when it all was. One record names itself; held
 * records are counted with why (linked, or not checked); other failures name up to three records.
 */
export function bulkDeleteResultText(
  outcomes: Array<{ record: AppRecord; outcome: DeleteOutcome }>,
  nameOf: (record: AppRecord) => string,
  isAr: boolean,
  retire: boolean,
  firstLinkedOf: (record: AppRecord) => string | null = () => null,
): string | null {
  const text = DELETE_TEXT[isAr ? 'ar' : 'en'];
  const failed = outcomes.filter((x) => x.outcome.kind !== 'deleted');
  if (failed.length === 0) return null;
  if (failed.length === 1 && outcomes.length === 1) {
    return deleteFailureText(failed[0]!.outcome, nameOf(failed[0]!.record), isAr, firstLinkedOf(failed[0]!.record), retire);
  }
  const linked = failed.filter((x) => x.outcome.kind === 'linked').length;
  const unchecked = failed.filter((x) => x.outcome.kind === 'unchecked').length;
  if (linked + unchecked === failed.length) {
    return [
      text.bulkDeleted(outcomes.length - failed.length, outcomes.length),
      linked ? text.bulkLinked(linked, retire) : '',
      unchecked ? text.bulkUnknown(unchecked) : '',
    ].filter(Boolean).join(' ');
  }
  if (failed.length === 1) {
    return deleteFailureText(failed[0]!.outcome, nameOf(failed[0]!.record), isAr, firstLinkedOf(failed[0]!.record), retire);
  }
  if (failed.every((x) => x.outcome.kind === 'offline')) return text.offline;
  const names = failed.slice(0, 3).map((x) => `«${nameOf(x.record)}»`).join(isAr ? '، ' : ', ') + (failed.length > 3 ? '…' : '');
  return text.some(failed.length, outcomes.length, names);
}
