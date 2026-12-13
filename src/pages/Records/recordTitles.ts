/**
 * How a record page and a record pop-up name a record (DB-BW-3, D1-BW-2, DF-BW-2): by the job and the record, never
 * «سجل جديد / تعديل السجل — <the model>» and never an id.
 */
import { resolveLookupLabel } from '@/lib/mirrorResolver';
import { unitNames, unitRecordTitle, unitSearchText } from '@/lib/projects/unitTitle';
import { latinDigits, phone as formatPhone } from '@/components/ui/standard/format';
import type { AppModel, AppRecord } from '@/types';

/** A new record's title names the job (DB-BW-3): «زيارة جديدة» for the models people add every day. */
const NEW_RECORD_TITLES: Record<string, { ar: string; en: string }> = {
  visits: { ar: 'زيارة جديدة', en: 'New visit' },
  followups: { ar: 'متابعة جديدة', en: 'New follow-up' },
  appointments: { ar: 'موعد جديد', en: 'New appointment' },
  units: { ar: 'وحدة جديدة', en: 'New unit' },
  all_projects: { ar: 'مشروع جديد', en: 'New project' },
  our_projects: { ar: 'مشروع جديد', en: 'New project' },
};

/** The job word that names a record by the person it is about (D1-BW-2): «زيارة · سارة». */
const RECORD_JOB_WORDS: Record<string, { ar: string; en: string }> = {
  visits: { ar: 'زيارة', en: 'Visit' },
  followups: { ar: 'متابعة', en: 'Follow-up' },
  appointments: { ar: 'موعد', en: 'Appointment' },
  units: { ar: 'وحدة', en: 'Unit' },
  all_projects: { ar: 'مشروع', en: 'Project' },
  our_projects: { ar: 'مشروع', en: 'Project' },
};

/**
 * The slugs that hold a record's own name, in order (as lib/documents/links recordTitle). Shared with the list rows'
 * names (TableView recordRowName, DHI-UI-2), so a row and its page read the same.
 */
export const OWN_NAME_SLUGS: readonly string[] = ['client_name', 'project_name', 'full_name', 'name', 'title', 'label', 'unit_number', 'unit_name'];

/**
 * The word a record page puts before the person a record is about («متابعة» in «متابعة · سارة»): the job word, else
 * the record type's label. The held-delete words (BW4-UI-6) take it off a linked record's name.
 */
export function recordJobWord(model: Pick<AppModel, 'name' | 'label_ar' | 'label_en'>, isAr: boolean): string {
  return RECORD_JOB_WORDS[model.name]?.[isAr ? 'ar' : 'en'] ?? (isAr ? model.label_ar : model.label_en);
}

function text(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * The record page's one h1 (DB-UI-2, DB-BW-3, D1-BW-2), never «تعديل السجل — <the model>» and never an id:
 *  1. the model's title field (its cards' and list's title, card_config.title_field_id), unless it is a date or time;
 *  2. the record's own name (client_name, title, name …);
 *  3. the job and the person it is about, from its first lookup with a name: «زيارة · سارة»;
 *  4. its first text field; else the job alone.
 * A new record names the job: «زيارة جديدة», else «إضافة إلى <the model>».
 */
export function recordPageTitle(
  model: AppModel,
  record: AppRecord | null,
  isAr: boolean,
  context: { models?: AppModel[]; records?: Record<string, AppRecord[]> } = {},
): string {
  const modelLabel = isAr ? model.label_ar : model.label_en;
  if (!record) {
    const known = NEW_RECORD_TITLES[model.name];
    return known ? known[isAr ? 'ar' : 'en'] : (isAr ? `إضافة إلى ${modelLabel}` : `Add to ${modelLabel}`);
  }
  const data = record.data ?? {};
  // A unit has one name on every screen (Sales review, point 20).
  if (model.name === 'units' && unitSearchText(unitNames(data))) return unitRecordTitle(context.records?.[model.id], record, isAr);
  const fields = model.schema.sections.flatMap((section) => section.fields);
  const titleField = model.card_config?.title_field_id ? fields.find((f) => f.id === model.card_config.title_field_id) : undefined;
  // A choice is named by its option's label (D1-UI-3 optional), not its stored value.
  const titleOption = titleField?.options?.find((option) => option.value === data[titleField.name]);
  // A date or time is no name (DF-RV-2: an appointment's «2026-11-08T18:00:00+03:00»): the job and the person name it
  // instead (step 3). A phone is shown as the list shows it.
  const titleText = titleField && !['lookup', 'date', 'datetime', 'time'].includes(titleField.type) ? text(data[titleField.name]) : null;
  const fromTitle = titleOption ? text(isAr ? titleOption.label_ar : titleOption.label_en) ?? text(titleOption.value)
    : titleText && titleField?.type === 'phone' ? formatPhone(latinDigits(titleText)) : titleText;
  if (fromTitle) return fromTitle;
  for (const slug of OWN_NAME_SLUGS) {
    const own = text(data[slug]);
    if (own) return own;
  }
  const job = RECORD_JOB_WORDS[model.name]?.[isAr ? 'ar' : 'en'] ?? modelLabel;
  const lookups = [...(titleField?.type === 'lookup' ? [titleField] : []), ...fields.filter((f) => f.type === 'lookup')];
  for (const field of lookups) {
    const raw = data[field.name];
    const id = typeof raw === 'string' ? raw : Array.isArray(raw) && typeof raw[0] === 'string' ? raw[0] : null;
    if (!id || !field.lookup_model_id) continue;
    const linkedModel = context.models?.find((m) => m.id === field.lookup_model_id);
    const linked = context.records?.[field.lookup_model_id]?.find((r) => r.id === id);
    if (!linked) continue;
    const name = resolveLookupLabel(linked, field.lookup_display_field ?? 'name', { targetModel: linkedModel, allModels: context.models, allRecords: context.records });
    if (name) return `${job} · ${name}`;
  }
  const firstText = fields.find((f) => f.type === 'text' && text(data[f.name]));
  return firstText ? text(data[firstText.name])! : job;
}


/**
 * A record pop-up's title (DF-BW-2): a new one names the job («مشروع جديد», «زيارة جديدة», else «إضافة إلى <the model>»),
 * an existing one says it is being edited and which («تعديل · <its name>»).
 */
export function recordModalTitle(
  model: AppModel,
  record: AppRecord | null,
  isAr: boolean,
  context: { models?: AppModel[]; records?: Record<string, AppRecord[]> } = {},
): string {
  const name = recordPageTitle(model, record, isAr, context);
  return record ? (isAr ? `تعديل · ${name}` : `Edit · ${name}`) : name;
}
