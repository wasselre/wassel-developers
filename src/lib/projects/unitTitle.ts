/**
 * The one name of a unit, on every screen (Sales review, point 20; Saad, 13 Dec 2026): "Unit 105 · Building A", with the
 * developer's code under it. The building shows only when the project has more than one, because 105 can stand in two. Two
 * units that still share number and building are told apart by a code in the name, so a name is never two units' name.
 * Without a number the developer's code is the name, then our internal code. Otherwise the internal code (U-0200) shows
 * only in the unit's details, and search finds all three. The name is worked out when it is shown, never stored.
 * PURE: no I/O, no React.
 */
import type { AppRecord } from '@/types';
import { rowById } from '../records/largeCollections.js';

export interface UnitNames { number: string | null; building: string | null; developerCode: string | null; code: string | null }

const text = (value: unknown): string | null =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() || null : null;
const linked = (value: unknown): string | null => text(Array.isArray(value) ? value[0] : value);

export function unitNames(data: Record<string, unknown> | null | undefined): UnitNames {
  return { number: text(data?.unit_number), building: text(data?.building_number), developerCode: text(data?.developer_unit_code), code: text(data?.unit_code) };
}

const UNIT_WORD = /^(?:unit|وحدة|الوحدة)\s+/i;
const BUILDING_WORD = /^(?:building|مبنى|المبنى|عمارة|العمارة)\s+/i;
/** A building that carries its own kind of name ("Tower 2", «برج ب») keeps it. */
const OWN_WORD = /^(?:tower|block|villa|برج|البرج|بلوك|فيلا)(?:\s|$)/i;
/** "12-A" after an Arabic word would read "A-12": keep such a code in one piece. */
const whole = (value: string, isAr: boolean) => (isAr && /^\d.*[^\dA-Za-z]/.test(value) && !/[\u0600-\u06ff]/.test(value) ? `\u2068${value}\u2069` : value);

/** "105", without the word "Unit" somebody typed into the field. */
const main = (names: UnitNames): string | null => (names.number ?? names.developerCode ?? names.code)?.replace(UNIT_WORD, '') ?? null;
const bare = (building: string) => building.replace(BUILDING_WORD, '');

/** The number alone, for a column that already says "Unit number" in its head. */
export const unitNumberText = (names: UnitNames, isAr: boolean): string => { const id = main(names); return id ? whole(id, isAr) : '—'; };

const buildingName = (building: string, isAr: boolean) => (OWN_WORD.test(building) ? building : `${isAr ? 'مبنى' : 'Building'} ${whole(bare(building), isAr)}`);

/**
 * What a unit's number needs beside it to be told apart inside its project: the building where there are several, and a code
 * where number and building are still the same on another unit (the developer's, or ours when that is missing or the same too).
 */
export interface UnitTells { building: boolean; code: 'developer' | 'internal' | null }
const NOTHING: UnitTells = { building: false, code: null };

const tellsParts = (names: UnitNames, isAr: boolean, tells: UnitTells): string[] => [
  tells.building && names.building ? buildingName(names.building, isAr) : null,
  tells.code === 'developer' ? names.developerCode : tells.code === 'internal' ? names.code : null,
].flatMap((part, index) => (part && part !== main(names) ? [index ? whole(part, isAr) : part] : [])); // never the name's own code twice

export function unitTitle(names: UnitNames, isAr: boolean, tells: UnitTells = NOTHING): string {
  const id = main(names);
  return [id ? `${isAr ? 'وحدة' : 'Unit'} ${whole(id, isAr)}` : isAr ? 'وحدة بلا رقم' : 'Unit without a number', ...tellsParts(names, isAr, tells)].join(' · ');
}

/** The small line under the name, "Developer's code: JAW2-A05": null when there is none or the name already says it. */
export function unitDeveloperLine(names: UnitNames, isAr: boolean, tells: UnitTells = NOTHING): string | null {
  const code = names.number && names.developerCode !== names.number && tells.code !== 'developer' ? names.developerCode : null;
  return code && `${isAr ? 'رمز المطور' : 'Developer’s code'}: ${whole(code, isAr)}`;
}

/**
 * The small line under the number alone, in a column headed "Unit number" (unitNumberText): what tells the unit apart,
 * "Building A · JAW2-A05", so two units "105" are never the same in a list; else the developer's code as everywhere.
 */
export function unitListLine(names: UnitNames, isAr: boolean, tells: UnitTells): string | null {
  const parts = tellsParts(names, isAr, tells), developer = unitDeveloperLine(names, isAr, tells);
  if (!parts.length) return developer;
  return [...parts, ...(developer ? [whole(names.developerCode!, isAr)] : [])].join(' · ');
}

/** Number, developer's code and internal code: a client may quote any of the three. */
export const unitSearchText = (names: UnitNames): string =>
  [...new Set([names.number, names.developerCode, names.code].filter(Boolean))].join(' ');

const known = new WeakMap<readonly AppRecord[], Map<string, UnitTells>>();
/** What each unit needs, for every unit whose number alone is not enough. Worked out once per loaded list. */
function unitsToTellApart(units: readonly AppRecord[]): Map<string, UnitTells> {
  let found = known.get(units);
  if (found) return found;
  found = new Map();
  const projects = new Map<string, Array<{ id: string; names: UnitNames }>>();
  for (const { id, data } of units) {
    const project = linked(data.project_id);
    if (!project) continue;
    const rows = projects.get(project);
    if (rows) rows.push({ id, names: unitNames(data) }); else projects.set(project, [{ id, names: unitNames(data) }]);
  }
  for (const rows of projects.values()) {
    const building = (names: UnitNames) => bare(names.building ?? '').toLowerCase();
    const many = new Set(rows.map((row) => building(row.names)).filter(Boolean)).size > 1;
    const key = (names: UnitNames, withCode: boolean) => [main(names)?.toLowerCase() ?? '', many ? building(names) : '', withCode ? names.developerCode?.toLowerCase() ?? '' : ''].join('|');
    const count = (withCode: boolean) => { const n = new Map<string, number>(); for (const { names } of rows) n.set(key(names, withCode), (n.get(key(names, withCode)) ?? 0) + 1); return n; };
    const same = count(false), sameCode = count(true);
    for (const { id, names } of rows) {
      const twice = main(names) !== null && same.get(key(names, false))! > 1;
      const byDeveloper = names.number !== null && names.developerCode !== null && names.developerCode !== names.number && sameCode.get(key(names, true)) === 1;
      const tells: UnitTells = { building: many && names.building !== null, code: !twice ? null : byDeveloper ? 'developer' : 'internal' };
      if (tells.building || tells.code) found.set(id, tells);
    }
  }
  known.set(units, found);
  return found;
}

/**
 * `units` is the store's whole list of units, never a filtered one: everybody who may see units sees all of them
 * (app_model_grants: no own / team scope), and they land in the store in one piece (bootReadiness.ts). So a unit has the
 * same name on every screen and for every person, and no list has to think of two units with one number.
 */
export const unitTells = (units: readonly AppRecord[] | undefined, id: string): UnitTells => (units && unitsToTellApart(units).get(id)) || NOTHING;

/** What stands in a name's place while the units are still landing after sign-in. */
export const UNIT_NAME_LATER = '…';
let landing = (): boolean => false;
/** The store says when its units list is not complete yet (stores/unitsLanding.ts); elsewhere a given list is complete. */
export const sayWhenUnitsLand = (check: () => boolean): void => { landing = check; };
export const unitsAreLanding = (): boolean => landing();

/** The name of a unit record. Never "105" first and "105 · Building A" a moment later: it waits for the whole list. */
export const unitRecordTitle = (units: readonly AppRecord[] | undefined, unit: Pick<AppRecord, 'id' | 'data'>, isAr: boolean): string =>
  landing() ? UNIT_NAME_LATER : unitTitle(unitNames(unit.data), isAr, unitTells(units, unit.id));

/**
 * The same, for a unit known only by its id. Null when no units came at all (no right to see them, or the load failed);
 * a list without this one says it was deleted.
 */
export function unitTitleById(units: readonly AppRecord[] | undefined, id: unknown, isAr: boolean): string | null {
  if (landing()) return UNIT_NAME_LATER;
  const unit = rowById(units, id);
  return unit ? unitRecordTitle(units, unit, isAr) : units?.length ? (isAr ? 'وحدة محذوفة' : 'Deleted unit') : null;
}

/** A unit as a deal, an instalment or a commission names it: its id and, from the server, its number. */
export interface UnitRef { id?: string | null; number?: string | null }
const sent = (unit: UnitRef): UnitNames => ({ number: text(unit.number), building: null, developerCode: null, code: null });
/**
 * Its name. A unit this person's list does not hold keeps the number the server sent («وحدة 105»), so a deal never says
 * "Deleted unit" over a number that is known. Null without either.
 */
export const unitRefTitle = (units: readonly AppRecord[] | undefined, unit: UnitRef, isAr: boolean): string | null =>
  (unit.id && (landing() || rowById(units, unit.id)) ? unitTitleById(units, unit.id, isAr) : text(unit.number) && unitTitle(sent(unit), isAr));
export const unitRefSearch = (units: readonly AppRecord[] | undefined, unit: UnitRef): string => {
  const row = rowById(units, unit.id);
  return unitSearchText(row ? unitNames(row.data) : sent(unit));
};
