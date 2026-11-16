/**
 * Deleting records honestly (DG-RV-2, DG-BW-3, DG-RV-3, DG-RV-4), shared by the records list, the record page and a
 * project's Units tab.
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
 *   for linked records, among the records it holds and on the server (findLinkedRecord: one counted read per linking
 *   record type, a few at a time); a link found holds «حذف» with its reason, naming the first linked record by its type
 *   (BW4-UI-6: its own name only when it is not the held record's) and how many of each type link to it, and a lookup
 *   that fails holds it too («can't confirm»), never allowing the delete.
 *   A client is retired instead (lib/retire.ts), where the person may change it. The server lookup sees only the
 *   records this person may read.
 */
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import type { AppModel, AppRecord, ModelField as AppField } from '@/types';
import { latinDigits } from '@/components/ui/standard/format';
import { recordJobWord, recordPageTitle } from './recordTitles';

export function salesRouted(model: { name: string }, record: AppRecord): boolean {
  if (model.name !== 'followups') return false;
  const data = record.data ?? {};
  return Boolean(data.allocation_day) || Boolean(data.routing_reason);
}

/** A name inside a sentence, isolated (FSI … PDI) so an Arabic name reads in order in English and the reverse. */
const iso = (name: string) => `⁨${name}⁩`;

/** «سجل واحد», «سجلان» (or «سجلين» after a verb's object or a preposition), «3 سجلات», «11 سجلًا», «100 سجل». */
export function recordsAr(n: number, genitive = false): string {
  if (n === 1) return 'سجل واحد';
  if (n === 2) return genitive ? 'سجلين' : 'سجلان';
  const rest = n % 100;
  if (rest >= 3 && rest <= 10) return `${n} سجلات`;
  if (rest >= 11 && rest <= 99) return `${n} سجلًا`;
  return `${n} سجل`;
}
export const recordsEn = (n: number) => `${n} ${n === 1 ? 'record' : 'records'}`;

/**
 * What a held delete can offer instead (DHI-BW-4, BW4-UI-1): a client someone may change can be retired ('offer');
 * one already retired says so ('retired'); one this person may not change is retired by someone who may ('noedit');
 * every other record type has its own advice ('none').
 */
export type RetireState = 'offer' | 'retired' | 'noedit' | 'none';
export function retireStateOf(model: Pick<AppModel, 'name'>, record: AppRecord | null | undefined, canEdit: boolean): RetireState {
  if (!retireOffered(model)) return 'none';
  if (record?.data?.is_retired === true) return 'retired';
  return canEdit ? 'offer' : 'noedit';
}

/** How many records of each type link to this one (BW4-BW-3), e.g. «المتابعات (3)». */
export interface LinkCount { modelId: string; label: string; count: number }

/** Advice for a linked record that is not a client, which the person can follow (never «delete the follow-up»). */
const ADVICE = {
  ar: {
    appointments: 'غيّر حالته إلى «ملغي» بدلاً من حذفه.',
    followups: 'غيّر حالتها إلى «ملغاة» بدلاً من حذفها.',
    other: 'أزل ارتباط تلك السجلات به أولاً.',
  },
  en: {
    appointments: 'Set its status to Cancelled instead.',
    followups: 'Set its status to Cancelled instead.',
    other: 'Remove those records’ link to it first.',
  },
} as const;
const adviceKey = (modelName: string) => (modelName === 'appointments' || modelName === 'followups' ? modelName : 'other');

const countListAr = (links: LinkCount[]) => links.map((l) => `${iso(l.label)} (${l.count})`).join('، ');
const countListEn = (links: LinkCount[]) => links.map((l) => `${iso(l.label)} (${l.count})`).join(', ');
const countsAr = (links: LinkCount[]) => (links.length ? ` ترتبط به: ${countListAr(links)}.` : '');
const countsEn = (links: LinkCount[]) => (links.length ? ` Linked to it: ${countListEn(links)}.` : '');

/**
 * A linked record as the held words name it (BW4-UI-6): by its record type in the singular («متابعة», "a follow-up"),
 * with its own name only when that name says something the held record's does not. `name` is null when the linked
 * record's title is the held record's own name (a follow-up titled by its client), empty, or only a phone number;
 * the words then lead with the counts per type instead.
 */
export interface LinkedRecord { noun: string; feminine: boolean; name: string | null }

/** Each record type's singular, where one is known; Arabic gender for the words that agree with it. */
const SINGULAR: Record<string, { ar: string; feminine: boolean; en: string }> = {
  followups: { ar: 'متابعة', feminine: true, en: 'a follow-up' },
  appointments: { ar: 'موعد', feminine: false, en: 'an appointment' },
  visits: { ar: 'زيارة', feminine: true, en: 'a visit' },
  units: { ar: 'وحدة', feminine: true, en: 'a unit' },
  all_projects: { ar: 'مشروع', feminine: false, en: 'a project' },
  our_projects: { ar: 'مشروع', feminine: false, en: 'a project' },
  targeted_projects: { ar: 'مشروع', feminine: false, en: 'a project' },
  phone_calls: { ar: 'مكالمة', feminine: true, en: 'a phone call' },
  chats: { ar: 'محادثة', feminine: true, en: 'a chat' },
  ai_chats: { ar: 'محادثة مع المساعد الذكي', feminine: true, en: 'an AI assistant chat' },
  client_property_options: { ar: 'خيار عقاري', feminine: false, en: 'a property option' },
};

/** The record type in the singular; a type with none is «سجل من <its label>», "a record of <its label>". */
export function linkedNoun(other: Pick<AppModel, 'name' | 'label_ar' | 'label_en'>, isAr: boolean): Omit<LinkedRecord, 'name'> {
  const known = SINGULAR[other.name];
  if (known) return { noun: isAr ? known.ar : known.en, feminine: isAr && known.feminine };
  const label = (isAr ? other.label_ar : other.label_en) || other.name;
  return { noun: isAr ? `سجل من ${iso(label)}` : `a record of ${iso(label)}`, feminine: false };
}

/** «مرتبطة به متابعة («…»)» / «مرتبط به موعد»: the predicate agrees with the type's gender. */
const linkedAr = (l: LinkedRecord) => `${l.feminine ? 'مرتبطة' : 'مرتبط'} به ${l.noun}${l.name ? ` («${iso(l.name)}»)` : ''}`;
/** "a follow-up (“…”)". */
const linkedEn = (l: LinkedRecord) => `${l.noun}${l.name ? ` (“${iso(l.name)}”)` : ''}`;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The counts that lead when the linked record has no name of its own to give. */
const leadAr = (links: LinkCount[]) => (links.length ? `ترتبط به: ${countListAr(links)}` : 'سجلات أخرى مرتبطة به');
const leadEn = (links: LinkCount[]) => (links.length ? `Linked to it: ${countListEn(links)}` : 'Other records are linked to it');

export const DELETE_TEXT = {
  ar: {
    routed: 'لا تُحذف: وزّعها نظام المبيعات. غيّر حالتها إلى «ملغاة» بدلاً من الحذف.',
    routedLine: 'متابعات التوزيع لا تُحذف؛ غيّر حالتها إلى «ملغاة».',
    bulkRouted: 'بين المحدد متابعات وزّعها نظام المبيعات ولا تُحذف؛ ألغِ تحديدها أو غيّر حالتها إلى «ملغاة».',
    refused: (name: string, why: string) => `لم يُحذف «${iso(name)}»: ${why}`,
    noPermission: 'لا تملك صلاحية حذفه. اطلب حذفه ممن يملك الصلاحية، كمدير النظام.',
    // The server's own refusal (23503). Never «احذفها»: a routed follow-up cannot be deleted (DG-RV-2a).
    linked: (first: LinkedRecord | null) => (first
      ? `سجلات أخرى مرتبطة به، منها ${first.noun}${first.name ? ` («${iso(first.name)}»)` : ''}، فيبقى. أزل ارتباطها به أولاً.`
      : 'سجلات أخرى مرتبطة به، فيبقى. أزل ارتباطها به أولاً.'),
    notDone: 'رفض الخادم الحذف، ولم يُحذف شيء.',
    noDeleteHere: 'لا تملك صلاحية الحذف هنا.',
    consequence: 'يُحذف السجل نهائياً ولا يمكن التراجع.',
    bulkTitle: (n: number) => `حذف ${recordsAr(n, true)}`,
    bulkAction: (n: number) => `حذف ${recordsAr(n, true)} نهائياً`,
    bulkConsequence: (n: number) => `المحدد: ${recordsAr(n)}. يُحذف نهائياً ولا يمكن التراجع، إلا ما ترتبط به سجلات أخرى فلا يُحذف.`,
    // DHI-BW-4: a record other records link to is held, and says so, naming the first by its type and counting each
    // type (BW4-UI-6); when the first has no name of its own to give, the counts lead.
    linkedHeld: (first: LinkedRecord, state: RetireState, modelName: string, links: LinkCount[] = []) => (first.name
      ? (state === 'retired' ? `العميل متقاعد، و${linkedAr(first)}، فلا يُحذف.`
        : state === 'offer' ? `${linkedAr(first)}. تقاعد العميل بدلاً من حذفه.`
          : state === 'noedit' ? `${linkedAr(first)}، فلا يُحذف. اطلب تقاعده ممن يملك تعديله.`
            : `${linkedAr(first)}، فلا يُحذف. ${ADVICE.ar[adviceKey(modelName)]}`) + countsAr(links)
      : state === 'retired' ? `${leadAr(links)}. العميل متقاعد، فلا يُحذف.`
        : state === 'offer' ? `${leadAr(links)}. تقاعد العميل بدلاً من حذفه.`
          : state === 'noedit' ? `${leadAr(links)}، فلا يُحذف. اطلب تقاعده ممن يملك تعديله.`
            : `${leadAr(links)}، فلا يُحذف. ${ADVICE.ar[adviceKey(modelName)]}`),
    linkedUnknown: 'تعذّر التأكد من السجلات المرتبطة به، فلا يُحذف الآن. حاول مرة أخرى.',
    linkedLine: (modelName: string, offerRetire: boolean) => (
      modelName === 'clients' ? (offerRetire ? 'العملاء المرتبطة بهم سجلات أخرى لا يُحذفون؛ تقاعدهم بدلاً من حذفهم.' : 'العملاء المرتبطة بهم سجلات أخرى لا يُحذفون.')
        : modelName === 'appointments' ? 'المواعيد المرتبطة بها سجلات أخرى لا تُحذف؛ غيّر حالتها إلى «ملغي» بدلاً من ذلك.'
          : modelName === 'followups' ? 'المتابعات المرتبطة بها سجلات أخرى لا تُحذف؛ غيّر حالتها إلى «ملغاة» بدلاً من ذلك.'
            : 'ما ترتبط به سجلات أخرى لا يُحذف؛ أزل ارتباطها به أولاً.'),
    heldTitle: (name: string) => `لا يُحذف «${iso(name)}»`,
    checking: 'جارٍ التحقق من السجلات المرتبطة…',
    close: 'إغلاق',
    resultTitle: 'نتيجة الحذف',
    bulkLinked: (n: number, offerRetire: boolean) => (n === 1
      ? `بقي سجل واحد لأن سجلات أخرى مرتبطة به${offerRetire ? '؛ تقاعده بدلاً من حذفه' : ''}.`
      : `بقي ${recordsAr(n)} لأن سجلات أخرى مرتبطة بها${offerRetire ? '؛ تقاعدها بدلاً من حذفها' : ''}.`),
    bulkUnknown: (n: number) => (n === 1
      ? 'بقي سجل واحد لأنه تعذّر التأكد من السجلات المرتبطة به؛ حاول مرة أخرى.'
      : `بقي ${recordsAr(n)} لأنه تعذّر التأكد من السجلات المرتبطة بها؛ حاول مرة أخرى.`),
    bulkDeleted: (n: number, total: number) => (n ? `حُذف ${recordsAr(n)} من ${total}.` : 'لم يُحذف شيء.'),
    bulkAllDeleted: (n: number) => `حُذف ${recordsAr(n)}`,
    deleted: (name: string) => `حُذف «${iso(name)}»`,
    offline: 'لم يُحذف السجل: تعذّر الاتصال. حاول مرة أخرى.',
    deleting: 'جارٍ الحذف…',
    // BW4-UI-4: the records the server refused (or did not answer for), named, with the reason; never «the rest».
    refusedGroup: (names: string, why: string) => `لم يُحذف ${names}: ${why}`,
    offlineWhy: 'تعذّر الاتصال. حاول مرة أخرى.',
    noPermissionMany: 'لا تملك صلاحية حذفها. اطلب حذفها ممن يملك الصلاحية، كمدير النظام.',
    linkedMany: 'سجلات أخرى مرتبطة بها، فتبقى. أزل ارتباطها بها أولاً.',
    andMore: (n: number) => ` و${recordsAr(n)} غيرها`,
  },
  en: {
    routed: 'Cannot be deleted: sales routing assigned it. Set its status to Cancelled instead.',
    routedLine: 'Follow-ups sales routing assigned cannot be deleted; set their status to Cancelled.',
    bulkRouted: 'The selection includes follow-ups sales routing assigned, which cannot be deleted; unselect them or set them to Cancelled.',
    refused: (name: string, why: string) => `“${iso(name)}” was not deleted: ${why}`,
    noPermission: 'you may not delete it. Ask someone who may, such as an administrator.',
    linked: (first: LinkedRecord | null) => (first
      ? `other records depend on it, including ${linkedEn(first)}, so it stays. Remove their link to it first.`
      : 'other records depend on it, so it stays. Remove their link to it first.'),
    notDone: 'the server refused the delete, and nothing was deleted.',
    noDeleteHere: 'You may not delete records here.',
    consequence: 'The record is deleted for good and cannot be undone.',
    bulkTitle: (n: number) => `Delete ${recordsEn(n)}`,
    bulkAction: (n: number) => `Delete ${recordsEn(n)} for good`,
    bulkConsequence: (n: number) => `Selected: ${recordsEn(n)}. They are deleted for good and cannot be undone, except any that other records link to, which are not deleted.`,
    linkedHeld: (first: LinkedRecord, state: RetireState, modelName: string, links: LinkCount[] = []) => (first.name
      ? (state === 'retired' ? `This client is retired and ${linkedEn(first)} is linked to it, so it is not deleted.`
        : state === 'offer' ? `${capital(linkedEn(first))} is linked to it. Retire the client instead of deleting it.`
          : state === 'noedit' ? `${capital(linkedEn(first))} is linked to it, so it is not deleted. Ask someone who may change it to retire it.`
            : `${capital(linkedEn(first))} is linked to it, so it is not deleted. ${ADVICE.en[adviceKey(modelName)]}`) + countsEn(links)
      : state === 'retired' ? `${leadEn(links)}. This client is retired, so it is not deleted.`
        : state === 'offer' ? `${leadEn(links)}. Retire the client instead of deleting it.`
          : state === 'noedit' ? `${leadEn(links)}, so it is not deleted. Ask someone who may change it to retire it.`
            : `${leadEn(links)}, so it is not deleted. ${ADVICE.en[adviceKey(modelName)]}`),
    linkedUnknown: 'Its linked records could not be checked, so it is not deleted now. Try again.',
    linkedLine: (modelName: string, offerRetire: boolean) => (
      modelName === 'clients' ? (offerRetire ? 'Clients that other records link to are not deleted; retire them instead.' : 'Clients that other records link to are not deleted.')
        : modelName === 'appointments' ? 'Appointments that other records link to are not deleted; set their status to Cancelled instead.'
          : modelName === 'followups' ? 'Follow-ups that other records link to are not deleted; set their status to Cancelled instead.'
            : 'Records that other records link to are not deleted; remove those links first.'),
    heldTitle: (name: string) => `“${iso(name)}” is not deleted`,
    checking: 'Checking linked records…',
    close: 'Close',
    resultTitle: 'Delete result',
    bulkLinked: (n: number, offerRetire: boolean) => (n === 1
      ? `1 record stayed because other records link to it${offerRetire ? '; retire it instead' : ''}.`
      : `${n} records stayed because other records link to them${offerRetire ? '; retire them instead' : ''}.`),
    bulkUnknown: (n: number) => (n === 1
      ? '1 record stayed because its linked records could not be checked; try again.'
      : `${n} records stayed because their linked records could not be checked; try again.`),
    bulkDeleted: (n: number, total: number) => (n ? `${n} of ${recordsEn(total)} ${n === 1 ? 'was' : 'were'} deleted.` : 'Nothing was deleted.'),
    bulkAllDeleted: (n: number) => `Deleted ${recordsEn(n)}`,
    deleted: (name: string) => `Deleted “${iso(name)}”`,
    offline: 'The record was not deleted: the connection failed. Try again.',
    deleting: 'Deleting…',
    refusedGroup: (names: string, why: string, n = 1) => `${names} ${n === 1 ? 'was' : 'were'} not deleted: ${why}`,
    offlineWhy: 'the connection failed. Try again.',
    noPermissionMany: 'you may not delete them. Ask someone who may, such as an administrator.',
    linkedMany: 'other records depend on them, so they stay. Remove their link to them first.',
    andMore: (n: number) => ` and ${recordsEn(n)} more`,
  },
} as const;

/** What the server said about a delete. */
export type DeleteOutcome =
  | { kind: 'deleted' }
  /** Nothing was deleted: the row rules left it (no rows), or a coded refusal (42501 permission, 23503 linked). */
  | { kind: 'refused'; code: string | null }
  /** No answer: the connection failed. Nothing is claimed. */
  | { kind: 'offline' }
  /**
   * Not asked (DHI-BW-4): other records link to it, the first named by its type (with its own name when it has one,
   * BW4-UI-6), and counted by type.
   */
  | { kind: 'linked'; first: LinkedRecord; links: LinkCount[] }
  /** Not asked (DHI-BW-4): whether another record links to it could not be checked. */
  | { kind: 'unchecked' };

type ServerError = { code?: string | null; message?: string } | null;
/** One linking record type's lookup fields that point at the record being deleted. */
export interface LinkAsk { modelId: string; fields: Array<{ name: string; multi: boolean }>; recordId: string }
/** The server calls a delete makes, so a preview can answer them in the page. */
export interface DeleteServer {
  recordDelete: (args: { p_model_id: string; p_id: string }) => Promise<{ error: ServerError }>;
  readBack: (recordId: string) => Promise<{ data: { id: string } | null; error: ServerError }>;
  /**
   * DHI-BW-4, BW4-RV-1: for one linking record type, the first record (other than `recordId`) whose lookup fields
   * hold `recordId`, and how many do; null and 0 when none.
   */
  findLinked?: (ask: LinkAsk) => Promise<{ data: AppRecord | null; count: number | null; error: ServerError }>;
  /**
   * BW4-RV-4: for one linking record type and a whole selection, the records whose lookup fields hold any of
   * `recordIds` (up to `limit`), and how many there are in all (to tell a full answer from a cut one).
   */
  findLinkedMany?: (ask: LinkManyAsk) => Promise<{ data: AppRecord[] | null; count: number | null; error: ServerError }>;
}
/** One linking record type's lookup fields, asked about several records at once. */
export interface LinkManyAsk { modelId: string; fields: Array<{ name: string; multi: boolean }>; recordIds: string[]; limit: number }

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

/** A JSON value as a quoted PostgREST filter value (reserved characters inside double quotes, `"` and `\` escaped). */
const quoted = (value: unknown) => `"${JSON.stringify(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * The linking type's lookup fields as jsonb containment ({"client_id": id}, or {"x": [id]} for a multi lookup), which
 * the records table's GIN index (idx_records_data_gin) answers. One read per type, its fields joined by or(); should
 * PostgREST refuse that filter (a PGRST1xx parse error), each field is read on its own instead and the counts added.
 */
async function findLinkedOnSupabase(client: NonNullable<typeof supabase>, ask: LinkAsk): ReturnType<NonNullable<DeleteServer['findLinked']>> {
  const containment = (field: { name: string; multi: boolean }) => ({ [field.name]: field.multi ? [ask.recordId] : ask.recordId });
  const base = () => client.from('unified_records').select('*', { count: 'exact' }).eq('model_id', ask.modelId).neq('id', ask.recordId);
  const first = (data: unknown) => ((data ?? []) as AppRecord[])[0] ?? null;
  if (ask.fields.length === 1) {
    const { data, count, error } = await base().contains('data', containment(ask.fields[0]!)).limit(1);
    return { data: first(data), count: count ?? null, error };
  }
  const joined = ask.fields.map((field) => `data.cs.${quoted(containment(field))}`).join(',');
  const { data, count, error } = await base().or(joined).limit(1);
  if (!error || !/^PGRST1/.test(error.code ?? '')) return { data: first(data), count: count ?? null, error };
  let found: AppRecord | null = null;
  let total = 0;
  for (const field of ask.fields) {
    const one = await base().contains('data', containment(field)).limit(1);
    if (one.error) return { data: null, count: null, error: one.error };
    found ??= first(one.data);
    total += one.count ?? 0;
  }
  return { data: found, count: total, error: null };
}

/** BW4-RV-4: one read per linking type for a chunk of a selection: every (field, id) a containment term in one or(). */
async function findLinkedManyOnSupabase(client: NonNullable<typeof supabase>, ask: LinkManyAsk): ReturnType<NonNullable<DeleteServer['findLinkedMany']>> {
  const terms = ask.recordIds.flatMap((id) => ask.fields.map((field) => `data.cs.${quoted({ [field.name]: field.multi ? [id] : id })}`));
  const { data, count, error } = await client.from('unified_records').select('*', { count: 'exact' })
    .eq('model_id', ask.modelId)
    .or(terms.join(','))
    .limit(ask.limit);
  return { data: (data ?? null) as AppRecord[] | null, count: count ?? null, error };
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
    findLinked: async (ask) => findLinkedOnSupabase(client, ask),
    findLinkedMany: async (ask) => findLinkedManyOnSupabase(client, ask),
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

/** How a held delete is worded: what retire can do here, and the record type (for its own advice). */
export interface HoldWording { state?: RetireState; modelName?: string }

/**
 * The words for a delete that did not happen, naming the record (DHI-BW-3): the reasons are told apart.
 * No permission: a coded 42501, or a delete the row rules turned into nothing (no rows, no code). Linked: 23503, naming
 * the first linked record when it is known. Held here (DHI-BW-4): linked, or not checked. Any other code: the server
 * refused it and nothing was deleted.
 */
export function deleteFailureText(outcome: DeleteOutcome, name: string, isAr: boolean, firstLinked: LinkedRecord | null = null, hold: HoldWording = {}): string {
  const text = DELETE_TEXT[isAr ? 'ar' : 'en'];
  if (outcome.kind === 'offline') return text.offline;
  if (outcome.kind === 'linked') return text.refused(name, text.linkedHeld(outcome.first, hold.state ?? 'none', hold.modelName ?? '', outcome.links));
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

/** A name compared as a person reads it: no isolates or marks, Latin digits, one space, any case. */
const comparable = (value: string) => latinDigits(value).replace(/[\u200e\u200f\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
/** Only a phone number («+966 55 …», "(202) 555-0111"): no name to give. */
const onlyPhone = (value: string) => /^[+\d\s().-]+$/.test(latinDigits(value)) && latinDigits(value).replace(/\D/g, '').length >= 6;

/** The held record's own name as its page names it, when the browser holds it; null when it does not. */
function heldTitle(model: Pick<AppModel, 'id'>, recordId: string, models: AppModel[], records: Record<string, AppRecord[]>, isAr: boolean): string | null {
  const heldModel = models.find((m) => m.id === model.id);
  const held = records[model.id]?.find((r) => r.id === recordId);
  if (!heldModel || !held) return null;
  try {
    return recordPageTitle(heldModel, held, isAr, { models, records });
  } catch {
    return null;
  }
}

/**
 * A linked record as the held words name it (BW4-UI-6): by its type in the singular, with the name its page gives it
 * (less a leading «متابعة · », which the type already says). That name is dropped when it is empty, only the type,
 * only a phone number, or the held record's own name (a follow-up titled by its client): the client is not linked to
 * itself, so the words then lead with the counts per type.
 */
function linkedName(other: AppModel, linked: AppRecord, models: AppModel[], records: Record<string, AppRecord[]>, isAr: boolean, held: string | null): LinkedRecord {
  const noun = linkedNoun(other, isAr);
  let title = '';
  try {
    title = recordPageTitle(other, linked, isAr, { models, records }).trim();
  } catch {
    title = '';
  }
  const job = recordJobWord(other, isAr);
  const prefix = `${job} · `;
  const own = title.startsWith(prefix) ? title.slice(prefix.length).trim() : title;
  const typeWords = [job, other.label_ar, other.label_en, other.name].filter(Boolean).map(comparable);
  const dropped = !own || typeWords.includes(comparable(own)) || onlyPhone(own)
    || (held !== null && (comparable(own) === comparable(held) || comparable(title) === comparable(held)));
  return { ...noun, name: dropped ? null : own };
}
const typeLabel = (other: AppModel, isAr: boolean) => (isAr ? other.label_ar : other.label_en) || other.name;

/** What the browser holds about the records linking to one record (its model and id): the first, and how many of each type. */
export interface KnownLinks { target: { modelId: string; recordId: string }; first: { other: AppModel; record: AppRecord }; counts: Map<string, number> }

/**
 * Every record of this type that a record in the browser links to (DHI-BW-4), with the first such record and how
 * many of each type, built once per list (or page) rather than searched per row. Names are worked out only when asked.
 */
export function linkedRecordIndex(
  model: Pick<AppModel, 'id'>,
  models: AppModel[],
  records: Record<string, AppRecord[]>,
): Map<string, KnownLinks> {
  const index = new Map<string, KnownLinks>();
  for (const { other, fields } of linkFieldsTo(model.id, models)) {
    for (const record of records[other.id] ?? []) {
      const targets = new Set<string>();
      for (const field of fields) {
        const value = record.data?.[field.name];
        for (const id of Array.isArray(value) ? value : [value]) {
          if (typeof id === 'string' && id && id !== record.id) targets.add(id);
        }
      }
      for (const id of targets) {
        const known = index.get(id);
        if (!known) index.set(id, { target: { modelId: model.id, recordId: id }, first: { other, record }, counts: new Map([[other.id, 1]]) });
        else known.counts.set(other.id, (known.counts.get(other.id) ?? 0) + 1);
      }
    }
  }
  return index;
}

/** The first linked record an index holds for this record, named (BW4-UI-6); null when it holds none. */
export function linkedNameFromIndex(
  index: Map<string, KnownLinks>,
  recordId: string,
  models: AppModel[],
  records: Record<string, AppRecord[]>,
  isAr: boolean,
): LinkedRecord | null {
  const hit = index.get(recordId);
  return hit ? linkedName(hit.first.other, hit.first.record, models, records, isAr, heldTitle({ id: hit.target.modelId }, recordId, models, records, isAr)) : null;
}

/** The linked records the browser holds for this one, as a held check (BW4-BW-1: the held «حذف» opens with this). */
export function knownLinkCheck(known: KnownLinks, models: AppModel[], records: Record<string, AppRecord[]>, isAr: boolean): Extract<LinkCheck, { kind: 'linked' }> {
  return {
    kind: 'linked',
    first: linkedName(known.first.other, known.first.record, models, records, isAr, heldTitle({ id: known.target.modelId }, known.target.recordId, models, records, isAr)),
    links: models.filter((m) => known.counts.has(m.id)).map((m) => ({ modelId: m.id, label: typeLabel(m, isAr), count: known.counts.get(m.id)! })),
  };
}

/**
 * The first record this one has in the browser that links to it (a follow-up's client field pointing at a client),
 * named by its type (BW4-UI-6); null when none is loaded. Used to say which linked record holds a delete (DHI-BW-3).
 */
export function firstLinkedRecordName(
  model: Pick<AppModel, 'id'>,
  recordId: string,
  models: AppModel[],
  records: Record<string, AppRecord[]>,
  isAr: boolean,
): LinkedRecord | null {
  return linkedNameFromIndex(linkedRecordIndex(model, models, records), recordId, models, records, isAr);
}

/** Whether other records link to this one: named and counted, none, or not known (the lookup failed). */
export type LinkCheck = { kind: 'none' } | { kind: 'linked'; first: LinkedRecord; links: LinkCount[] } | { kind: 'unknown' };

/**
 * BW4-RV-1: at most this many linked-record reads are in flight at once, across every check (a bulk delete of 50
 * clients asks one type at a time per client, four at a time in all, never hundreds together).
 */
export const LINK_READS_AT_ONCE = 4;
let inFlight = 0;
const waiting: Array<() => void> = [];
async function limited<T>(read: () => Promise<T>): Promise<T> {
  // A finished read hands its place straight to the next waiting one, so no fifth read slips in between.
  if (inFlight >= LINK_READS_AT_ONCE) await new Promise<void>((resolve) => { waiting.push(resolve); });
  else inFlight += 1;
  try {
    return await read();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else inFlight -= 1;
  }
}

/**
 * DHI-BW-4: looks for records that link to this one, among the records the browser holds and on the server (one
 * counted read per linking record type). The first is named and each type counted (the larger of what the browser and
 * the server know). A failed read holds the delete when nothing else was found: the app never deletes what it could
 * not check.
 */
export async function findLinkedRecord(
  model: Pick<AppModel, 'id'>,
  recordId: string,
  models: AppModel[],
  records: Record<string, AppRecord[]>,
  isAr: boolean,
  index?: Map<string, KnownLinks>,
): Promise<LinkCheck> {
  const linkTypes = linkFieldsTo(model.id, models);
  if (!linkTypes.length) return { kind: 'none' };
  const known = (index ?? linkedRecordIndex(model, models, records)).get(recordId);
  const find = activeServer()?.findLinked;
  const answers = find ? await Promise.all(linkTypes.map(({ other, fields }) => limited(async () => {
    try {
      const { data, count, error } = await find({ modelId: other.id, fields: fields.map((f) => ({ name: f.name, multi: !!f.is_multi })), recordId });
      return error ? 'failed' as const : { other, record: data, count: count ?? (data ? 1 : 0) };
    } catch {
      return 'failed' as const;
    }
  }))) : linkTypes.map(() => 'failed' as const);
  const links: LinkCount[] = [];
  const held = heldTitle(model, recordId, models, records, isAr);
  let first: LinkedRecord | null = known ? linkedName(known.first.other, known.first.record, models, records, isAr, held) : null;
  linkTypes.forEach(({ other }, i) => {
    const answer = answers[i]!;
    const server = answer === 'failed' ? 0 : answer.count;
    const count = Math.max(server, known?.counts.get(other.id) ?? 0);
    if (count > 0) links.push({ modelId: other.id, label: typeLabel(other, isAr), count });
    if (!first && answer !== 'failed' && answer.record) first = linkedName(other, answer.record, models, records, isAr, held);
  });
  // A count with no row to name (an answer cut short) is still a link: named by its record type alone.
  const firstType = links[0] ? models.find((m) => m.id === links[0]!.modelId) : undefined;
  if (!first && firstType) first = { ...linkedNoun(firstType, isAr), name: null };
  if (first) return { kind: 'linked', first, links };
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
  context: { models: AppModel[]; records: Record<string, AppRecord[]>; isAr: boolean; index?: Map<string, KnownLinks> },
): Promise<DeleteOutcome> {
  const link = await findLinkedRecord(model, record.id, context.models, context.records, context.isAr, context.index);
  if (link.kind === 'linked') return { kind: 'linked', first: link.first, links: link.links };
  if (link.kind === 'unknown') return { kind: 'unchecked' };
  const outcome = await deleteOnServer(model, record.id);
  if (outcome.kind === 'deleted') useAppStore.getState().deleteRecord(model.id, record.id);
  return outcome;
}

/** BW4-RV-4: how many ids one bulk read asks about (each id × each lookup field is one term of its or()). */
export const BULK_LINK_IDS_PER_READ = 20;
/** The most linked records one bulk read brings back; a cut answer is checked again record by record. */
export const BULK_LINK_ROWS_PER_READ = 1000;

/**
 * BW4-RV-4: whether other records link to each record of a selection, with one read per linking record type for a
 * chunk of ids (not one per record and type), the answers mapped back to each id and merged with what the browser
 * holds. Where a read was refused as a filter it could not parse (PGRST1xx), or its answer was cut, those ids are
 * checked one by one (findLinkedRecord, with its own per-field fallback); any other failure holds those ids.
 */
export async function findLinkedForSelection(
  model: Pick<AppModel, 'id'>,
  recordIds: string[],
  models: AppModel[],
  records: Record<string, AppRecord[]>,
  isAr: boolean,
  index: Map<string, KnownLinks> = linkedRecordIndex(model, models, records),
): Promise<Map<string, LinkCheck>> {
  const result = new Map<string, LinkCheck>();
  const linkTypes = linkFieldsTo(model.id, models);
  if (!linkTypes.length) {
    for (const id of recordIds) result.set(id, { kind: 'none' });
    return result;
  }
  const many = activeServer()?.findLinkedMany;
  const failed = new Set<string>();
  const recheck = new Set<string>();
  // Per id: the first linked record found on the server, and the server's count per linking type.
  const found = new Map<string, { other: AppModel; record: AppRecord }>();
  const serverCounts = new Map<string, Map<string, number>>();
  const chunks: string[][] = [];
  for (let i = 0; i < recordIds.length; i += BULK_LINK_IDS_PER_READ) chunks.push(recordIds.slice(i, i + BULK_LINK_IDS_PER_READ));
  if (!many) {
    for (const id of recordIds) recheck.add(id);
  } else {
    await Promise.all(linkTypes.flatMap(({ other, fields }) => chunks.map((chunk) => limited(async () => {
      try {
        const asked = fields.map((f) => ({ name: f.name, multi: !!f.is_multi }));
        const { data, count, error } = await many({ modelId: other.id, fields: asked, recordIds: chunk, limit: BULK_LINK_ROWS_PER_READ });
        if (error) {
          for (const id of chunk) (/^PGRST1/.test(error.code ?? '') ? recheck : failed).add(id);
          return;
        }
        const rows = data ?? [];
        const inChunk = new Set(chunk);
        const hit = new Set<string>();
        for (const row of rows) {
          const targets = new Set<string>();
          for (const field of fields) {
            const value = row.data?.[field.name];
            for (const id of Array.isArray(value) ? value : [value]) {
              if (typeof id === 'string' && inChunk.has(id) && id !== row.id) targets.add(id);
            }
          }
          for (const id of targets) {
            hit.add(id);
            if (!found.has(id)) found.set(id, { other, record: row });
            const counts = serverCounts.get(id) ?? new Map<string, number>();
            counts.set(other.id, (counts.get(other.id) ?? 0) + 1);
            serverCounts.set(id, counts);
          }
        }
        // A cut answer: an id with no match here may have one beyond the cut, so it is checked on its own.
        if ((count ?? rows.length) > rows.length) for (const id of chunk) if (!hit.has(id)) recheck.add(id);
      } catch {
        for (const id of chunk) failed.add(id);
      }
    }))));
  }
  await Promise.all(recordIds.map(async (id) => {
    if (recheck.has(id) && !failed.has(id)) {
      result.set(id, await findLinkedRecord(model, id, models, records, isAr, index));
      return;
    }
    const known = index.get(id);
    const first = known ? known.first : found.get(id);
    const links: LinkCount[] = [];
    for (const { other } of linkTypes) {
      const count = Math.max(serverCounts.get(id)?.get(other.id) ?? 0, known?.counts.get(other.id) ?? 0);
      if (count > 0) links.push({ modelId: other.id, label: typeLabel(other, isAr), count });
    }
    if (first) result.set(id, { kind: 'linked', first: linkedName(first.other, first.record, models, records, isAr, heldTitle(model, id, models, records, isAr)), links });
    else result.set(id, failed.has(id) ? { kind: 'unknown' } : { kind: 'none' });
  }));
  return result;
}

/**
 * Deletes a selection (bulk). The linked-record check covers every id right before record_delete (BW4-RV-4: one read
 * per linking type for each chunk of the selection): what others link to (or could not be checked) is held and never
 * sent to the server (DHI-BW-4); only the rest are deleted, each confirmed by the server.
 */
export async function deleteSelectionConfirmed(
  model: Pick<AppModel, 'id' | 'is_hardcoded'>,
  chosen: AppRecord[],
  context: { models: AppModel[]; records: Record<string, AppRecord[]>; isAr: boolean },
): Promise<Array<{ record: AppRecord; outcome: DeleteOutcome }>> {
  const checks = await findLinkedForSelection(model, chosen.map((r) => r.id), context.models, context.records, context.isAr);
  return Promise.all(chosen.map(async (record) => {
    const link = checks.get(record.id) ?? { kind: 'unknown' as const };
    if (link.kind === 'linked') return { record, outcome: { kind: 'linked', first: link.first, links: link.links } as DeleteOutcome };
    if (link.kind === 'unknown') return { record, outcome: { kind: 'unchecked' } as DeleteOutcome };
    const outcome = await deleteOnServer(model, record.id);
    if (outcome.kind === 'deleted') useAppStore.getState().deleteRecord(model.id, record.id);
    return { record, outcome };
  }));
}

/** Why the server did not delete a record, as the end of a sentence (for a bulk result's refusal groups). */
function refusalReason(outcome: DeleteOutcome): 'offline' | 'permission' | 'linked' | 'refused' {
  if (outcome.kind === 'offline') return 'offline';
  const code = outcome.kind === 'refused' ? outcome.code : null;
  return code === null || code === '42501' ? 'permission' : code === '23503' ? 'linked' : 'refused';
}
function refusalWhy(reason: ReturnType<typeof refusalReason>, many: boolean, isAr: boolean): string {
  const text = DELETE_TEXT[isAr ? 'ar' : 'en'];
  return reason === 'offline' ? text.offlineWhy
    : reason === 'permission' ? (many ? text.noPermissionMany : text.noPermission)
      : reason === 'linked' ? (many ? text.linkedMany : text.linked(null))
        : text.notDone;
}

/**
 * What a bulk delete says once it is done (BW4-UI-2, BW4-UI-4): null when everything was deleted. Otherwise how many
 * were deleted («لم يُحذف شيء.» when none: never «the rest were deleted»), then the held records counted with why
 * (linked, or not checked), then the records the server refused, named («…» in Arabic, “…” in English: BW4-UI-5) and
 * grouped by their reason. 'held' when nothing was refused (the question closes and this is said on the page);
 * 'failed' otherwise (a result with only «إغلاق»). A one-record selection names itself. `offerRetire`: whether retire
 * is open for a held record (a client someone may change).
 */
export function bulkDeleteResult(
  outcomes: Array<{ record: AppRecord; outcome: DeleteOutcome }>,
  nameOf: (record: AppRecord) => string,
  isAr: boolean,
  offerRetire: (record: AppRecord) => boolean = () => false,
  hold: (record: AppRecord) => HoldWording = () => ({}),
): { kind: 'held' | 'failed'; message: string } | null {
  const text = DELETE_TEXT[isAr ? 'ar' : 'en'];
  const failed = outcomes.filter((x) => x.outcome.kind !== 'deleted');
  if (failed.length === 0) return null;
  const linked = failed.filter((x) => x.outcome.kind === 'linked');
  const unchecked = failed.filter((x) => x.outcome.kind === 'unchecked');
  const refused = failed.filter((x) => x.outcome.kind !== 'linked' && x.outcome.kind !== 'unchecked');
  const kind = refused.length ? 'failed' : 'held';
  if (outcomes.length === 1) {
    const only = failed[0]!;
    return { kind, message: deleteFailureText(only.outcome, nameOf(only.record), isAr, null, hold(only.record)) };
  }
  const parts = [text.bulkDeleted(outcomes.length - failed.length, outcomes.length)];
  if (linked.length) parts.push(text.bulkLinked(linked.length, linked.some((x) => offerRetire(x.record))));
  if (unchecked.length) parts.push(text.bulkUnknown(unchecked.length));
  const groups = new Map<ReturnType<typeof refusalReason>, AppRecord[]>();
  for (const x of refused) {
    const reason = refusalReason(x.outcome);
    groups.set(reason, [...(groups.get(reason) ?? []), x.record]);
  }
  const quote = (name: string) => (isAr ? `«${iso(name)}»` : `“${iso(name)}”`);
  for (const [reason, group] of groups) {
    const names = group.slice(0, 3).map((r) => quote(nameOf(r))).join(isAr ? '، ' : ', ') + (group.length > 3 ? text.andMore(group.length - 3) : '');
    parts.push(text.refusedGroup(names, refusalWhy(reason, group.length > 1, isAr), group.length));
  }
  return { kind, message: parts.join(' ') };
}
