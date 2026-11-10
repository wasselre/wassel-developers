import { v4 as uuid } from 'uuid';
import { normalizePhone } from '@/lib/phone';
import type { AppModel, AppRecord, SaveRecordOpts, SaveResult } from '@/types';
import { saveRefusalReason } from '@/lib/parties/errors';
import { linkedCreateData, type LinkedCreateField } from './linkedCreate';

/** One record that was created (or matched) so the form can link + announce it. */
export interface CreatedLinkedRecord {
  /** id of the newly-created target record */
  id: string;
  /** human label for the confirmation popup (the copied name, else the matched value) */
  label: string;
  /** target model id the record was created in */
  modelId: string;
}

/** A linked create that did not go through: refused by the database, or stopped by the store. */
export type LinkedCreateFailure = Extract<SaveResult, { status: 'conflict' }>;

export interface CreateMissingResult {
  /** lookup-field slug → resolved record id. Merge into the saved record's data. */
  patch: Record<string, unknown>;
  /** records actually CREATED (not pre-existing matches) — drives the popup. */
  created: CreatedLinkedRecord[];
  /**
   * Set when a linked create did not go through. Nothing was created for it, so the caller
   * must not link it or save the record that would point at it: word it with
   * {@link linkedCreateFailureText} and stop the save. `patch` and `created` still hold what
   * was linked or created before it, so the form can keep those links for the next Save.
   */
  failed?: LinkedCreateFailure;
}

/**
 * What the form says when a linked create on Save did not go through: this record was not
 * saved, and why. A linked record created before it in the same Save is named, because it
 * exists and stays linked in the form for the next Save.
 */
export function linkedCreateFailureText(failed: LinkedCreateFailure, created: readonly CreatedLinkedRecord[], isAr: boolean): string {
  // Linked: a phone that belongs to a client not in this person's list is said as such.
  const reason = saveRefusalReason(failed, isAr, true);
  return isAr
    ? `لم يُحفظ السجل: تعذّر إنشاء السجل المرتبط — ${reason}${linkedCreatedClause(created, isAr)}`
    : `The record was not saved: its linked record could not be created — ${lowerFirst(reason)}${linkedCreatedClause(created, isAr)}`;
}

/** A sentence's first letter in lower case after a dash ("— you do not have …"). */
function lowerFirst(text: string): string {
  return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

/**
 * Names the linked records this Save created before it stopped (empty when none): they exist and
 * stay linked in the form, so the next Save uses them. Said after any message that stops the Save.
 */
export function linkedCreatedClause(created: readonly CreatedLinkedRecord[], isAr: boolean): string {
  if (created.length === 0) return '';
  const names = created.map((c) => `⁨${c.label}⁩`);
  if (isAr) {
    return created.length === 1
      ? ` أُنشئ ${names[0]} ويبقى مرتبطاً في النموذج للحفظ القادم.`
      : ` أُنشئت ${names.join('، ')} وتبقى مرتبطة في النموذج للحفظ القادم.`;
  }
  return ` ${names.join(', ')} ${created.length === 1 ? 'was created and stays' : 'were created and stay'} linked in the form for the next save.`;
}

type SaveRecordFn = (record: AppRecord, opts?: SaveRecordOpts) => Promise<SaveResult>;

interface CreateMissingArgs {
  model: AppModel;
  /** the final form values being saved */
  formData: Record<string, unknown>;
  /** in-memory store records keyed by model id (hydrated on init) */
  records: Record<string, AppRecord[]>;
  /** the store's saveRecord action */
  saveRecord: SaveRecordFn;
}

/** Normalize a value for comparison the same way the field's auto_link_normalize asks. */
function normalizeFor(value: unknown, normalize: 'phone' | undefined): string | null {
  if (value === undefined || value === null) return null;
  if (normalize === 'phone') return normalizePhone(String(value));
  const t = String(value).trim();
  return t || null;
}

/**
 * Slugs of the lookup fields that {@link createMissingLinkedRecords} WILL fill
 * at save time for the current form — i.e. `on_save` create-if-missing fields
 * that have a usable (long-enough) source value and a still-empty lookup.
 *
 * The record form's required-field validation treats these as already
 * satisfied, so a (required) `client_id` that's about to be created+linked from
 * a typed phone doesn't block the Save. When there's no usable source value the
 * lookup is NOT returned, so the normal required check still applies (you can't
 * save an appointment with neither a client nor a phone).
 *
 * Keep the gating in sync with the loop in createMissingLinkedRecords below.
 */
export function pendingOnSaveLookupNames(
  model: AppModel,
  formData: Record<string, unknown>,
): Set<string> {
  const out = new Set<string>();
  const allFields = model.schema.sections
    .filter((s) => !s.is_mirrored)
    .flatMap((s) => s.fields);
  const fieldsById = new Map(allFields.map((f) => [f.id, f]));

  for (const f of allFields) {
    if (!f.auto_link_create_if_missing || f.auto_link_create_timing !== 'on_save') continue;
    if (!f.auto_link_lookup_field_id || !f.auto_link_target_field_name) continue;
    const lookupField = fieldsById.get(f.auto_link_lookup_field_id);
    if (!lookupField || lookupField.type !== 'lookup' || !lookupField.lookup_model_id) continue;
    if (lookupField.is_multi) continue;
    // Already linked (user pick / while-typing match) → not pending; the normal
    // required check passes on its own.
    const currentLookup = formData[lookupField.name];
    if (typeof currentLookup === 'string' && currentLookup) continue;
    const needle = normalizeFor(formData[f.name], f.auto_link_normalize);
    if (!needle) continue;
    if (needle.length < (f.auto_link_create_min_length ?? 0)) continue;
    out.add(lookupField.name);
  }
  return out;
}

/**
 * Save-time companion to the `useAutoLink` hook. For every field on `model`
 * configured with `auto_link_create_if_missing` + `auto_link_create_timing:'on_save'`,
 * this resolves the sibling lookup at COMMIT time rather than while typing:
 *
 *   1. If the lookup field is already set (the user picked one, or useAutoLink
 *      matched an existing record while typing) → do nothing.
 *   2. Otherwise normalize the source value (e.g. phone) and search the target
 *      model's in-memory records for an exact normalized match. The store is
 *      fully hydrated on init, so this is the same record set the picker sees.
 *      - Match found → link it (no create).
 *      - No match AND the value clears `auto_link_create_min_length` → CREATE a
 *        new target record carrying the matched value PLUS any
 *        `auto_link_create_copy_fields` (e.g. visit `name` → client `client_name`),
 *        link it, and report it for the popup.
 *
 * Returns the lookup patch to merge into the record being saved and the list of
 * created records. Creating BEFORE the parent save means the link is attached in
 * a single write — and because creation only happens here (not on keystroke), a
 * half-typed phone never spawns a stray client.
 *
 * A create that does not go through (the database refused it, or the store stopped it) ends
 * the loop and comes back as `failed`, with no link to it. A record created earlier in the same
 * loop is in the store, so the next Save matches it instead of creating it again.
 */
export async function createMissingLinkedRecords({
  model,
  formData,
  records,
  saveRecord,
}: CreateMissingArgs): Promise<CreateMissingResult> {
  const patch: Record<string, unknown> = {};
  const created: CreatedLinkedRecord[] = [];

  const allFields = model.schema.sections
    .filter((s) => !s.is_mirrored)
    .flatMap((s) => s.fields);
  const fieldsById = new Map(allFields.map((f) => [f.id, f]));

  for (const f of allFields) {
    if (!f.auto_link_create_if_missing || f.auto_link_create_timing !== 'on_save') continue;
    if (!f.auto_link_lookup_field_id || !f.auto_link_target_field_name) continue;

    const lookupField = fieldsById.get(f.auto_link_lookup_field_id);
    if (!lookupField || lookupField.type !== 'lookup' || !lookupField.lookup_model_id) continue;
    if (lookupField.is_multi) continue; // single-link only (e.g. client_id)

    // Already linked (user pick or while-typing match) → nothing to create.
    const currentLookup = formData[lookupField.name];
    if (typeof currentLookup === 'string' && currentLookup) continue;

    const needle = normalizeFor(formData[f.name], f.auto_link_normalize);
    if (!needle) continue;
    const minLen = f.auto_link_create_min_length ?? 0;
    if (needle.length < minLen) continue;

    const targetModelId = lookupField.lookup_model_id;
    const targetField = f.auto_link_target_field_name;
    const targetRecords = records[targetModelId] ?? [];

    // Exact normalized match against the hydrated store — dup-safe.
    const match = targetRecords.find(
      (r) => normalizeFor(r.data[targetField], f.auto_link_normalize) === needle,
    );
    if (match) {
      patch[lookupField.name] = match.id;
      continue;
    }

    // No match → create a new minimal target record: the matched value, the field's own
    // constants (auto_link_create_set_fields, e.g. a new client's first action) and the copied
    // form values.
    const data = linkedCreateData(f as LinkedCreateField, targetField, needle, formData);
    const newId = uuid();
    const nowIso = new Date().toISOString();
    const newRecord: AppRecord = {
      id: newId,
      model_id: targetModelId,
      data,
      created_at: nowIso,
      updated_at: nowIso,
    };
    // saveRecord never throws, it returns a status. 'queued' (offline) keeps the new row in
    // the store and in the retry queue, so linking to it is correct. 'conflict' means it was
    // not created: the database refused it (a permission, a rule) and the store removed the
    // row, or the store stopped the save. Linking that id would point at nothing, so stop.
    const saved = await saveRecord(newRecord);
    if (saved.status === 'conflict') return { patch, created, failed: saved };
    patch[lookupField.name] = newId;

    // Prefer a copied human field (e.g. client_name) for the popup label.
    const labelTarget = (f.auto_link_create_copy_fields ?? [])[0]?.to;
    const labelVal = labelTarget ? data[labelTarget] : undefined;
    const label = typeof labelVal === 'string' && labelVal.trim() ? labelVal : needle;
    created.push({ id: newId, label, modelId: targetModelId });
  }

  return { patch, created };
}
