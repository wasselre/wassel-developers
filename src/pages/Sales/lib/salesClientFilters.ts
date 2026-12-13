// Search + filters for the Sales workspace Clients section. Pure (no store, no
// React) so the matching rules are unit-testable.
//
//   search  → client NAME or PHONE NUMBER only. A query made of digits
//             (Arabic-Indic digits, "+", spaces and dashes allowed) is a phone
//             search; anything else is a name search. Always narrows the list.
//   filters → eight fields (stage, status, lost reason, next action, projects, units, tags,
//             client preferences). Each field holds a condition — any of (OR), all of
//             (AND, multi-value fields only), none of (NOT), is empty, is not
//             empty — and the active fields combine with AND (all) or OR (any).
//             Client preferences is a group of four sub-fields with its own
//             AND / OR.
//
// Field values per client:
//   lostReason → why the client was lost, plus the group "wants to buy, offer
//                didn't fit" for the reasons that mean it (salesProcess/lostReasons).
//   nextAction → the type of the client's next open follow-up (what the card
//                shows), falling back to the derived next_action_type.
//   projects   → active project Client Options + reservation/offer projects.
//   units      → active unit Client Options + reservation/offer units.

import type { AppModel, AppRecord } from '@/types';
import { normalizePhoneDigits } from '@/lib/haberchat/normalize';
import { activeOptionRefs, optionRecordsByClient } from '@/lib/matching/clientOptionIndex';
import { wantsToBuyReason } from '@/lib/salesProcess/lostReasons';
import type { SalesClient } from './salesClients';

export type FilterOp = 'any' | 'all' | 'none' | 'empty' | 'not_empty';
export type FilterMatch = 'and' | 'or';

export interface FieldCondition {
  op: FilterOp;
  values: string[];
}

export type MainFieldKey = 'stage' | 'status' | 'lostReason' | 'nextAction' | 'projects' | 'units' | 'tags';
export type PreferenceFieldKey = 'unitType' | 'readiness' | 'city' | 'district';
export type FieldKey = MainFieldKey | PreferenceFieldKey;

export const MAIN_FIELDS: MainFieldKey[] = ['stage', 'status', 'lostReason', 'nextAction', 'projects', 'units', 'tags'];
export const PREFERENCE_FIELDS: PreferenceFieldKey[] = ['unitType', 'readiness', 'city', 'district'];

/** Fields a client can hold several values of — the only ones where AND applies. */
const MULTI_VALUE = new Set<FieldKey>(['projects', 'units', 'tags', 'unitType', 'readiness', 'district']);

export function isMultiValueField(key: FieldKey): boolean {
  return MULTI_VALUE.has(key);
}

/** Operators offered for a field: "all of" only where a client can have several. */
export function opsFor(key: FieldKey): FilterOp[] {
  return isMultiValueField(key) ? ['any', 'all', 'none', 'empty', 'not_empty'] : ['any', 'none', 'empty', 'not_empty'];
}

export interface SalesClientFilters {
  search: string;
  /** How the active fields combine. */
  match: FilterMatch;
  fields: Record<MainFieldKey, FieldCondition>;
  preferences: { match: FilterMatch; fields: Record<PreferenceFieldKey, FieldCondition> };
}

export const EMPTY_CONDITION: FieldCondition = { op: 'any', values: [] };

export const EMPTY_SALES_FILTERS: SalesClientFilters = {
  search: '',
  match: 'and',
  fields: { stage: EMPTY_CONDITION, status: EMPTY_CONDITION, lostReason: EMPTY_CONDITION, nextAction: EMPTY_CONDITION, projects: EMPTY_CONDITION, units: EMPTY_CONDITION, tags: EMPTY_CONDITION },
  preferences: {
    match: 'and',
    fields: { unitType: EMPTY_CONDITION, readiness: EMPTY_CONDITION, city: EMPTY_CONDITION, district: EMPTY_CONDITION },
  },
};

/** A condition filters only once it has values, or is an empty / not-empty check. */
export function conditionIsActive(c: FieldCondition): boolean {
  return c.op === 'empty' || c.op === 'not_empty' || c.values.length > 0;
}

export function activePreferenceCount(f: SalesClientFilters): number {
  return PREFERENCE_FIELDS.filter((k) => conditionIsActive(f.preferences.fields[k])).length;
}

/** Active filter fields, counting client preferences as one. */
export function activeFilterCount(f: SalesClientFilters): number {
  return MAIN_FIELDS.filter((k) => conditionIsActive(f.fields[k])).length + (activePreferenceCount(f) > 0 ? 1 : 0);
}

export function salesFiltersAreEmpty(f: SalesClientFilters): boolean {
  return !f.search.trim() && activeFilterCount(f) === 0;
}

/** Evaluate one condition against the values a client holds for that field. */
export function evaluateCondition(c: FieldCondition, held: readonly string[]): boolean {
  switch (c.op) {
    case 'empty':
      return held.length === 0;
    case 'not_empty':
      return held.length > 0;
    case 'all':
      return c.values.every((v) => held.includes(v));
    case 'none':
      return !c.values.some((v) => held.includes(v));
    case 'any':
    default:
      return c.values.some((v) => held.includes(v));
  }
}

function combine(results: boolean[], match: FilterMatch): boolean {
  if (!results.length) return true;
  return match === 'or' ? results.some(Boolean) : results.every(Boolean);
}

// --- Search -------------------------------------------------------------------

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;

function toAsciiDigits(s: string): string {
  // U+0660–0669 and U+06F0–06F9: the low nibble is the digit value.
  return s.replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) & 0xf));
}

/** Fold the Arabic letter variants people type interchangeably, plus case. */
export function normalizeName(s: string | null | undefined): string {
  return (s ?? '')
    .toLowerCase()
    .replace(/[ً-ْـ]/g, '') // harakat + tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when the query reads as a phone number rather than a name. */
export function isPhoneQuery(q: string): boolean {
  const s = toAsciiDigits(q.trim());
  return /\d/.test(s) && /^[\d\s+()-]+$/.test(s);
}

export function matchesNameOrPhone(name: string | null, phone: string | null, search: string): boolean {
  const q = search.trim();
  if (!q) return true;
  if (isPhoneQuery(q)) {
    // Digits-only compare; drop a local leading zero so "0551…" finds "+966551…".
    const qDigits = normalizePhoneDigits(toAsciiDigits(q)).replace(/^0+/, '');
    if (!qDigits) return false;
    return normalizePhoneDigits(phone).includes(qDigits);
  }
  return normalizeName(name).includes(normalizeName(q));
}

// --- Per-client facts ---------------------------------------------------------

export interface SalesClientFacts {
  projectIds: Set<string>;
  unitIds: Set<string>;
  readiness: string[];
  tags: string[];
}

const EMPTY_FACTS: SalesClientFacts = { projectIds: new Set(), unitIds: new Set(), readiness: [], tags: [] };

function ids(v: unknown): string[] {
  const list = Array.isArray(v) ? v : [v];
  return list.filter((x): x is string => typeof x === 'string' && !!x);
}

/**
 * Index each client's projects, units, tags and ready/off-plan preference in one
 * pass over Client Options, reservations and offers. Clients without any are
 * simply absent (use `factsFor`).
 */
export function buildSalesClientFacts(
  models: AppModel[],
  records: Record<string, AppRecord[]>,
  clients: AppRecord[],
): Map<string, SalesClientFacts> {
  const out = new Map<string, SalesClientFacts>();
  const get = (clientId: string) => {
    let f = out.get(clientId);
    if (!f) {
      f = { projectIds: new Set(), unitIds: new Set(), readiness: [], tags: [] };
      out.set(clientId, f);
    }
    return f;
  };

  for (const [clientId, options] of optionRecordsByClient(models, records)) {
    const projects = activeOptionRefs(options, 'project');
    const units = activeOptionRefs(options, 'unit');
    if (!projects.length && !units.length) continue;
    const f = get(clientId);
    projects.forEach((p) => f.projectIds.add(p.sourceId));
    units.forEach((u) => f.unitIds.add(u.sourceId));
  }

  for (const modelName of ['reservations', 'offer_prices']) {
    const model = models.find((m) => m.name === modelName);
    if (!model) continue;
    for (const r of records[model.id] ?? []) {
      const d = r.data as Record<string, unknown>;
      const projectIds = ids(d.project_id);
      const unitIds = ids(d.unit_id);
      if (!projectIds.length && !unitIds.length) continue;
      for (const clientId of ids(d.client_id)) {
        const f = get(clientId);
        projectIds.forEach((id) => f.projectIds.add(id));
        unitIds.forEach((id) => f.unitIds.add(id));
      }
    }
  }

  for (const c of clients) {
    const d = c.data as Record<string, unknown>;
    const readiness = ids(d.preferred_readiness);
    const tags = ids(d.tags);
    if (readiness.length) get(c.id).readiness = readiness;
    if (tags.length) get(c.id).tags = tags;
  }
  return out;
}

export function factsFor(index: Map<string, SalesClientFacts>, clientId: string): SalesClientFacts {
  return index.get(clientId) ?? EMPTY_FACTS;
}

// --- Matching -----------------------------------------------------------------

/** The follow-up type the client card shows as "next", else the derived one. */
export function nextActionKey(sc: SalesClient): string | null {
  return sc.followup.next?.typeKey ?? sc.view.nextActionType ?? null;
}

/** District names are joined with an Arabic or a Latin comma by the resolver. */
export function splitDistricts(v: string | null): string[] {
  return v ? v.split(/،\s*|,\s*/).map((s) => s.trim()).filter(Boolean) : [];
}

/** The lost-reason filter's group: every client who still wants to buy. A reason's own key never has a hyphen. */
export const WANTS_TO_BUY = 'wants-to-buy';

const one = (v: string | null | undefined): string[] => (v ? [v] : []);

/** The values a client holds for one filter field. */
export function fieldValues(sc: SalesClient, facts: SalesClientFacts, key: FieldKey): string[] {
  const v = sc.view;
  switch (key) {
    case 'stage':
      return one(v.stage);
    case 'status':
      return one(v.status);
    case 'lostReason':
      return [...(wantsToBuyReason(v) ? [WANTS_TO_BUY] : []), ...one(v.lostReason)];
    case 'nextAction':
      return one(nextActionKey(sc));
    case 'projects':
      return [...facts.projectIds];
    case 'units':
      return [...facts.unitIds];
    case 'tags':
      return facts.tags;
    case 'unitType':
      return v.preferredUnitType;
    case 'readiness':
      return facts.readiness;
    case 'city':
      return one(v.preferredCity);
    case 'district':
      return splitDistricts(v.preferredDistrict);
  }
}

export function salesClientMatches(sc: SalesClient, facts: SalesClientFacts, f: SalesClientFilters): boolean {
  if (!matchesNameOrPhone(sc.view.name, sc.view.phone, f.search)) return false;
  const results = MAIN_FIELDS.filter((k) => conditionIsActive(f.fields[k])).map((k) =>
    evaluateCondition(f.fields[k], fieldValues(sc, facts, k)),
  );
  const prefKeys = PREFERENCE_FIELDS.filter((k) => conditionIsActive(f.preferences.fields[k]));
  if (prefKeys.length) {
    const prefResults = prefKeys.map((k) => evaluateCondition(f.preferences.fields[k], fieldValues(sc, facts, k)));
    results.push(combine(prefResults, f.preferences.match));
  }
  return combine(results, f.match);
}
