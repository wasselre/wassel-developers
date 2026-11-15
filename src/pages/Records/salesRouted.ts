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
 */
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import type { AppModel, AppRecord } from '@/types';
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
    consequenceLinked: (first: string) => `يُحذف السجل نهائياً ولا يمكن التراجع. «${first}» مرتبط به؛ إن منع ذلك حذفه يبقى كما هو.`,
    bulkConsequence: (n: number) => `تُحذف ${n} سجلات نهائياً ولا يمكن التراجع. ما ترتبط به سجلات أخرى يبقى كما هو.`,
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
    consequenceLinked: (first: string) => `The record is deleted for good and cannot be undone. “${first}” depends on it; if that stops the delete, it stays as it is.`,
    bulkConsequence: (n: number) => `${n} records are deleted for good and cannot be undone. Any that other records depend on stay as they are.`,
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
  | { kind: 'offline' };

type ServerError = { code?: string | null; message?: string } | null;
/** The two server calls a delete makes, so a preview can answer them in the page. */
export interface DeleteServer {
  recordDelete: (args: { p_model_id: string; p_id: string }) => Promise<{ error: ServerError }>;
  readBack: (recordId: string) => Promise<{ data: { id: string } | null; error: ServerError }>;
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
export async function deleteOnServer(model: Pick<AppModel, 'id' | 'is_hardcoded'>, recordId: string): Promise<DeleteOutcome> {
  const client = supabase;
  const server: DeleteServer | null = previewServer ?? (client ? {
    recordDelete: async (args) => client.rpc('record_delete', args),
    readBack: async (id) => client.from('unified_records').select('id').eq('id', id).maybeSingle(),
  } : null);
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
export function deleteFailureText(outcome: DeleteOutcome, name: string, isAr: boolean, firstLinked: string | null = null): string {
  const text = DELETE_TEXT[isAr ? 'ar' : 'en'];
  if (outcome.kind === 'offline') return text.offline;
  const code = outcome.kind === 'refused' ? outcome.code : null;
  const why = code === null || code === '42501' ? text.noPermission
    : code === '23503' ? text.linked(firstLinked)
      : text.notDone;
  return text.refused(name, why);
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
  for (const other of models) {
    const links = other.schema.sections.flatMap((section) => section.fields)
      .filter((f) => f.type === 'lookup' && f.lookup_model_id === model.id);
    if (!links.length) continue;
    const linked = (records[other.id] ?? []).find((r) => r.id !== recordId && links.some((f) => {
      const value = r.data?.[f.name];
      return value === recordId || (Array.isArray(value) && value.includes(recordId));
    }));
    if (linked) return recordPageTitle(other, linked, isAr, { models, records });
  }
  return null;
}

/** What the delete question says before deleting: for good, and the linked record known here, if any (DHI-BW-3). */
export function deleteConsequenceText(firstLinked: string | null, isAr: boolean): string {
  const text = DELETE_TEXT[isAr ? 'ar' : 'en'];
  return firstLinked ? text.consequenceLinked(firstLinked) : text.consequence;
}

/**
 * Deletes a record: the server first; only a confirmed delete is then removed locally (the store's deleteRecord,
 * whose own server delete is then a harmless no-op). Anything else changes nothing here.
 */
export async function deleteRecordConfirmed(model: Pick<AppModel, 'id' | 'is_hardcoded'>, record: AppRecord): Promise<DeleteOutcome> {
  const outcome = await deleteOnServer(model, record.id);
  if (outcome.kind === 'deleted') useAppStore.getState().deleteRecord(model.id, record.id);
  return outcome;
}
