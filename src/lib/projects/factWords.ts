/**
 * One wording for a project's stored facts, for every screen that quotes them: Marketing's project page, the agent's
 * proposal and the project's Marketing tab, all through `factValue` with `useFactNames()` (src/pages/Marketing/workspace): an option value by the project field's own label first,
 * then these words, and a place by its name. A key or a record id is never shown.
 */
import type { AppModel, AppRecord } from '@/types';
import { pickLocalized } from '@/lib/geo/localizedName';
import { fieldBySlug, geoLocalized, geoName, modelByName } from './projectView';
import { optionForValue } from '@/lib/optionLabels';

type Pair = [string, string];

/** Project and construction status, used when the project's own field has no label for a value. */
export const FACT_STATUS_WORDS: Record<string, Pair> = {
  available: ['متاح للبيع', 'For sale'], available_on_map: ['متاح على الخارطة', 'For sale off-plan'], upcoming: ['يُطرح قريبًا', 'Coming soon'],
  off_plan: ['على الخارطة', 'Off-plan'], planned: ['مخطط', 'Planned'], completed: ['مكتمل', 'Completed'],
  under_construction: ['تحت الإنشاء', 'Under construction'], ready: ['جاهز', 'Ready'], sold_out: ['مباع بالكامل', 'Sold out'],
  excavation: ['أعمال الحفر', 'Excavation'], foundations: ['أعمال الأساسات', 'Foundations'], structure: ['الهيكل الإنشائي', 'Structure'],
  finishing: ['التشطيبات', 'Finishing'], facade_installation: ['تركيب الواجهات', 'Facade installation'],
};

/** Unit types, as a list of the kinds a project offers (so in the plural). Singular and plural keys read alike. */
export const FACT_UNIT_WORDS: Record<string, Pair> = {
  apartment: ['شقق', 'Apartments'], apartments: ['شقق', 'Apartments'], villa: ['فلل', 'Villas'], villas: ['فلل', 'Villas'],
  townhouse: ['تاون هاوس', 'Townhouses'], townhouses: ['تاون هاوس', 'Townhouses'], floor: ['أدوار', 'Full floors'], floors: ['أدوار', 'Full floors'],
  duplex: ['دبلكس', 'Duplexes'], penthouse: ['بنتهاوس', 'Penthouses'], studio: ['استوديوهات', 'Studios'],
};

/** A stored value nothing names: said plainly, never as its key, and never as «—» (which means not recorded). */
export const UNLISTED_VALUE: Pair = ['قيمة غير مدرجة', 'Unlisted value'];

export const RECORD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/;

/** The facts stored as option values. */
export const OPTION_FACT_KEYS = new Set(['project_status', 'construction_status', 'unit_types']);

/**
 * One stored option value in words: `label` (the project field's own), else the shared word, else a value typed
 * by hand as typed, else «قيمة غير مدرجة». Null only for nothing to say (empty, or a record id).
 */
export function optionValueWord(key: string, value: unknown, ar: boolean, label?: string | null): string | null {
  if (typeof value !== 'string' || !value.trim() || RECORD_ID.test(value.trim())) return null;
  if (label && label.trim()) return label.trim();
  const v = value.trim();
  const known = (key === 'unit_types' ? FACT_UNIT_WORDS : FACT_STATUS_WORDS)[v.toLowerCase()];
  if (known) return known[ar ? 0 : 1];
  return KEY.test(v) ? UNLISTED_VALUE[ar ? 0 : 1] : v;
}

/** The project field's own label for an option value, from the company's projects model. */
export function projectOptionLabel(models: AppModel[], key: string, value: string, ar: boolean): string | null {
  const field = fieldBySlug(modelByName(models, 'all_projects'), key);
  const opt = field ? optionForValue(field, value) : null;
  if (!opt) return null;
  return ((ar ? opt.label_ar : opt.label_en) || opt.label_ar || opt.label_en || '').trim() || null;
}

/** A city or district by name; one with no English name keeps its Arabic one on either screen. */
export function placeName(models: AppModel[], records: Record<string, AppRecord[]>, model: 'cities' | 'districts', id: unknown, ar: boolean): string | null {
  if (typeof id !== 'string' || !id) return null;
  const store = { models, records };
  const name = geoLocalized(store, model, id);
  const said = name ? pickLocalized(name, ar) || name.ar : geoName(store, model, id);
  return said?.trim() || null;
}
