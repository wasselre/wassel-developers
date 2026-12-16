/**
 * From what the reader read to the review table: the fuser's proposals become rows, and the
 * project's rules are applied (floors in the app's spellings, codes matched or numbered,
 * bathrooms by the project's kinds, both prices). Applying again after a rule changes keeps
 * every value the person typed.
 */
import type { Evidence } from './core/types';
import type { Proposal } from './core/fuse';
import { openFlags, REVIEW_NOTES, QUIET_NOTES, type UnitData } from './core/shared/model';
import { bathroomsFrom, bothPrices, floorToken, matchUnit, numberUnits, type ExistingUnit, type ReaderRules, type WashroomCounts } from './rules';
import { ROW_FIELDS, type ReaderRow, type RowField, type RowSource, type RowStatus, type RowValues } from './rows';

/** The app's unit kinds; shops and offices are read but are not among them yet. */
export const APP_UNIT_TYPES = ['شقة', 'دور', 'فيلا', 'تاون هاوس', 'دبلكس', 'بنتهاوس'] as const;

/** The floor in the app's own spellings: «ارضي», a plain number, «الروف»; anything else is kept and flagged.
 *  «الأخير» / "top floor" is kept and marked `top`: applyRules turns it into the building's highest floor. */
export function appFloor(floor: string | null): { value: string | null; known: boolean; top?: boolean } {
  if (!floor) return { value: null, known: true };
  const token = floorToken(floor);
  if (token === 'T') return { value: floor, known: false, top: true };
  if (token === 'G') return { value: 'ارضي', known: true };
  if (token === 'R') return { value: 'الروف', known: true };
  if (/^\d+$/.test(token)) return { value: String(Number(token)), known: Number(token) >= 1 && Number(token) <= 23 };
  return { value: floor, known: false };
}

export interface FileRef { fileId: string; fileName: string }
export interface ReadContext {
  files: FileRef[];
  /** Washroom kinds the AI counted, by `fileId:page`. */
  washrooms: Map<string, WashroomCounts>;
  /** AI-read rows whose price says it includes tax, by `fileId:page:printed row`. */
  taxIncluded: Set<string>;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);

function sourceOf(e: Evidence | undefined, files: Map<string, string>): RowSource | undefined {
  if (!e) return undefined;
  const w = e.pageWidth ?? 0;
  const h = e.pageHeight ?? 0;
  const box = e.box && w > 0 && h > 0 ? { x0: e.box.x0 / w, y0: e.box.y0 / h, x1: e.box.x1 / w, y1: e.box.y1 / h } : null;
  const route = e.route === 'vision' ? 'ai' : e.route === 'vector' || e.measured ? 'drawing' : 'text';
  return { fileName: files.get(e.fileId ?? '') ?? '', page: e.page, box, approximate: route === 'ai', printed: e.printed, route };
}

const FIELD_OF: Partial<Record<RowField, (keyof UnitData)[]>> = {
  code: ['developer_unit_code', 'unit_number'], building: ['building_number'], floor: ['floor'], model: ['unit_model'], kind: ['unit_type'],
  bedrooms: ['bedrooms'], bathrooms: ['bathrooms'], area: ['unit_area'], priceBeforeTax: ['total_price'], status: ['unit_status'],
};

/** The fuser's proposals as review rows, before the project's rules. */
export function proposalsToRows(proposals: readonly Proposal[], ctx: ReadContext): ReaderRow[] {
  const names = new Map(ctx.files.map((f) => [f.fileId, f.fileName]));
  return proposals.map((p) => {
    const d = p.data;
    const sources: ReaderRow['sources'] = {};
    for (const field of ROW_FIELDS) {
      const keys = FIELD_OF[field] ?? [];
      const ev = keys.map((k) => p.evidence[k as string]?.[0]).find(Boolean);
      const s = sourceOf(ev, names);
      if (s) sources[field] = s;
    }
    // The row as a whole: its code's spot, else its area's, else anything read.
    sources.row = sources.code ?? sources.area ?? sources.priceBeforeTax ?? Object.values(sources)[0];
    const planRef = typeof d.unit_plan_ref === 'string' ? d.unit_plan_ref : null;
    const pageKey = planRef ?? (sources.row ? `${[...names].find(([, n]) => n === sources.row!.fileName)?.[0] ?? ''}:${sources.row.page}` : '');
    const washrooms = ctx.washrooms.get(pageKey) ?? null;
    const priceSource = p.evidence.total_price?.[0];
    const taxed = !!priceSource && priceSource.route === 'vision' && ctx.taxIncluded.has(`${priceSource.fileId}:${priceSource.page}:${priceSource.printed}`);
    const price = num(d.total_price);
    const status = d.unit_status === 'available' || d.unit_status === 'reserved' || d.unit_status === 'sold' ? d.unit_status : null;
    const values: RowValues = {
      code: str(d.developer_unit_code) ?? str(d.unit_number),
      building: str(d.building_number),
      floor: str(d.floor),
      model: str(d.unit_model),
      kind: str(d.unit_type),
      bedrooms: num(d.bedrooms),
      bathrooms: num(d.bathrooms),
      area: num(d.unit_area),
      priceBeforeTax: taxed ? null : price,
      priceWithTax: taxed ? price : null,
      status: status as RowStatus,
    };
    const measured = Object.entries(p.evidence).filter(([, ev]) => ev.some((e) => e.measured)).map(([k]) => k);
    const calculated: RowField[] = measured.includes('unit_area') ? ['area'] : [];
    const notes = p.conflicts.filter((c) => REVIEW_NOTES.has(c) && !QUIET_NOTES.has(c));
    const flags = openFlags(p.conflicts, d);
    // Each value two sources gave, the kept one first, so the person sees both and picks (business review B2).
    const alternatives: NonNullable<ReaderRow['alternatives']> = {};
    for (const field of ROW_FIELDS) {
      const k = (FIELD_OF[field] ?? [])[0];
      const list = k ? p.evidence[k as string] ?? [] : [];
      const others = list.slice(1).filter((e) => e.value !== undefined && e.value !== null);
      // A price the AI read as including tax sits in the with-tax field: its alternatives go there (r3, S3).
      const target: RowField = field === 'priceBeforeTax' && values.priceBeforeTax === null && values.priceWithTax !== null ? 'priceWithTax' : field;
      const kept = values[target];
      if (!others.length || kept === null || kept === undefined) continue;
      // Every value in the form the row will save (floors as the app writes them), so picking the kept one is no edit.
      const shown = (v: unknown): string | number => (field === 'floor' ? appFloor(str(v)).value ?? String(v) : typeof v === 'number' ? v : String(v));
      const seen = new Set<string>();
      alternatives[target] = [{ value: shown(kept), source: sourceOf(list[0], names) }, ...others.map((e) => ({ value: shown(e.value), source: sourceOf(e, names) }))]
        .filter((a) => { const k = `${a.value}|${a.source?.fileName}|${a.source?.page}`; if (seen.has(k)) return false; seen.add(k); return true; });
    }
    return { key: p.naturalKey, values, calculated, sources, washrooms, notes, flags, unitId: null, ambiguousMatch: false, changes: {}, include: true, edits: {}, ...(Object.keys(alternatives).length ? { alternatives } : {}) };
  });
}

export interface ExistingUnitFull extends ExistingUnit {
  data: Record<string, unknown>;
}

/** A unit's stored values in the review table's terms, to show what a row would change. */
export function storedValues(data: Record<string, unknown>): RowValues {
  return {
    code: str(data.developer_unit_code) ?? str(data.unit_number),
    building: str(data.building_number),
    floor: str(data.floor),
    model: str(data.unit_model),
    kind: str(data.unit_type),
    bedrooms: num(data.bedrooms),
    bathrooms: num(data.bathrooms),
    area: num(data.unit_area),
    priceBeforeTax: num(data.total_price),
    priceWithTax: num(data.price_with_tax),
    status: (typeof data.unit_status === 'string' && data.unit_status ? data.unit_status : null) as RowStatus,
  };
}

/** The fields a disagreement flag is about; the flag is settled once the person picked or typed each of them. */
export const DISAGREEMENT_FIELDS: Readonly<Record<string, readonly RowField[]>> = {
  listed_on_two_floors: ['floor'], listed_with_two_areas: ['area'], two_room_counts: ['bedrooms', 'bathrooms'], two_prices: ['priceBeforeTax', 'priceWithTax'],
  two_models: ['model'], two_kinds: ['kind'], two_statuses: ['status'], two_codes: ['code'], two_buildings: ['building'],
  // A price taken from the table's column that area × price per m² does not confirm: settled when the person confirms it.
  price_column_unchecked: ['priceBeforeTax', 'priceWithTax'],
  // «الأخير» worked out as the building's highest floor: settled when the person confirms or types the floor.
  top_floor_worked_out: ['floor'],
  // An area the AI read that the page's text does not print: settled when the person confirms or types the area.
  area_not_in_page_text: ['area'],
  // The page prints another area next to the unit's code than the AI read: the person picks one of the two.
  area_page_vs_ai: ['area'],
};
/** A disagreement is settled when every field it is about that two sources gave (or, without alternatives, any of its
 *  fields) was picked or typed by the person (business review B1: a flagged unit can be saved after a decision). */
export function disagreementSettled(row: ReaderRow, flag: string): boolean {
  const fields = DISAGREEMENT_FIELDS[flag];
  if (!fields) return false;
  const done = (f: RowField): boolean => (row.decided ?? []).includes(f) || (f in row.edits && !(row.reopened ?? []).includes(f));
  const disputed = fields.filter((f) => row.alternatives?.[f]);
  // Without a list, every field of the flag that holds a value is confirmed, not just one of them (r3, S4).
  // A price the reader worked out from the other one is not something a person confirms on its own (r4, 6).
  const held = fields.filter((f) => { const v = (row.edits as Record<string, unknown>)[f] ?? row.values[f]; return v !== null && v !== undefined && !row.calculated.includes(f); });
  return disputed.length ? disputed.every(done) : held.length ? held.every(done) : fields.some(done);
}

/** Flags a person must settle before a row can be saved. */
export function blockingFlags(row: ReaderRow): string[] {
  const out = row.flags.filter((f) => !disagreementSettled(row, f) && !(f === 'two_statuses' && row.unitId));
  const v = { ...row.values, ...row.edits };
  if (row.ambiguousMatch) out.push('code_matches_two_units');
  if (!row.unitId) {
    // The owner's rule from Studio: never a new unit without area, price, bedrooms and kind.
    if (v.area === null) out.push('missing_area');
    if (v.priceBeforeTax === null && v.priceWithTax === null) out.push('missing_price');
    if (v.bedrooms === null) out.push('missing_bedrooms');
    if (!v.kind) out.push('missing_kind');
  }
  if (v.kind && !(APP_UNIT_TYPES as readonly string[]).includes(v.kind)) out.push('kind_not_in_list');
  // A floor being typed is checked as the person types, not only after Apply (UI review of da2863634, 1).
  const typed = row.edits.floor;
  if (typed !== undefined && typed !== null && typed !== '') {
    const f = appFloor(typed);
    for (const k of ['floor_not_in_list', 'floor_needs_number']) { const i = out.indexOf(k); if (i >= 0) out.splice(i, 1); }
    if (f.top) out.push('floor_needs_number'); else if (!f.known) out.push('floor_not_in_list');
  }
  // A new row the file calls sold or reserved is added with that status by someone who may import inventory
  // (owner, 17 Nov). Without that permission it waits for a decision, so sold stock is never offered for sale
  // by mistake (business review J2-1); applyRules adds the flag then.
  return [...new Set(out)];
}

/** Applies the project's rules to every row; values the person typed stay. */
export function applyRules(rows: readonly ReaderRow[], rules: ReaderRules, existing: readonly ExistingUnitFull[], opts: { importStatus?: boolean } = {}): ReaderRow[] {
  const takenCodes = new Set<string>(existing.map((u) => u.code).filter((c): c is string => !!c));
  for (const r of rows) if (r.values.code) takenCodes.add(r.values.code);
  // A row with no code is matched to the existing units with the same building, floor, model, area and
  // bedrooms, paired in file order against their codes, so reading the same price list again updates
  // rather than duplicates. A row left over once those units are used could be a duplicate, and the
  // person decides (business review r1 and recheck 1, BW-5).
  const norm = (x: unknown): string => String(x ?? '').trim().toUpperCase();
  const factsKey = (building: unknown, floor: unknown, model: unknown, area: unknown, beds: unknown): string =>
    [norm(building), norm(floor), norm(model), area == null ? '' : String(Number(area)), beds == null ? '' : String(Number(beds))].join('|');
  // «الأخير» / "top floor" = the highest numbered floor read or saved for the same building; worked out first so
  // matching and numbering use it too (business review of ebc77875e, B2). Units with no building are not pooled (B3).
  const topFloor = new Map<string, number>();
  const noteFloor = (building: unknown, floor: unknown): void => {
    const b = norm(building);
    if (!b) return;
    const f = appFloor(typeof floor === 'string' ? floor : floor == null ? null : String(floor));
    if (!f.known || !f.value || !/^\d+$/.test(f.value)) return;
    topFloor.set(b, Math.max(topFloor.get(b) ?? 0, Number(f.value)));
  };
  for (const r of rows) noteFloor(r.edits.building ?? r.values.building, r.edits.floor ?? r.values.floor);
  for (const u of existing) noteFloor(u.data.building_number, u.data.floor);
  /** The row's floor in the app's spelling, with «الأخير» worked out when the building's top floor is known. */
  const floorOf = (building: unknown, floor: string | null): { value: string | null; known: boolean; worked: boolean } => {
    const f = appFloor(floor);
    const b = norm(building);
    const top = f.top && b ? topFloor.get(b) : undefined;
    return top !== undefined ? { value: String(top), known: true, worked: true } : { value: f.value, known: f.known, worked: false };
  };
  const pool = new Map<string, string[]>();
  for (const u of [...existing].sort((a, b) => String(a.code ?? '').localeCompare(String(b.code ?? ''), 'en', { numeric: true }))) {
    if (!u.code) continue;
    const key = factsKey(u.data.building_number, u.data.floor, u.data.unit_model, u.data.unit_area, u.data.bedrooms);
    pool.set(key, [...(pool.get(key) ?? []), u.code]);
  }
  const matchedCode = new Map<string, string>();
  const maybeDuplicate = new Set<string>();
  for (const r of rows) {
    if (r.values.code || r.edits.code) continue;
    const v = { ...r.values, ...r.edits };
    if (!v.building && !v.floor) continue;
    const key = factsKey(v.building, floorOf(v.building, v.floor).value, v.model, v.area, v.bedrooms);
    const left = pool.get(key);
    if (!left) continue;
    if (left.length) matchedCode.set(r.key, left.shift()!);
    else maybeDuplicate.add(r.key);
  }
  const needCode = rows.filter((r) => !r.values.code && !r.edits.code && !matchedCode.has(r.key));
  const generated = numberUnits(needCode.map((r) => { const building = r.edits.building ?? r.values.building; const floor = r.edits.floor ?? r.values.floor; return { building, floor: floorOf(building, floor).worked ? floorOf(building, floor).value : floor, model: r.edits.model ?? r.values.model }; }), rules, takenCodes);
  const generatedByKey = new Map(needCode.map((r, i) => [r.key, generated[i]!]));
  return rows.map((row) => {
    const values: RowValues = { ...row.values };
    const calculated = new Set<RowField>(row.calculated.filter((f) => f !== 'priceBeforeTax' && f !== 'priceWithTax' && f !== 'code' && f !== 'floor'));
    const flags = row.flags.filter((f) => f !== 'floor_not_in_list' && f !== 'floor_needs_number' && f !== 'top_floor_worked_out' && f !== 'sold_or_reserved_in_file');
    const floor = floorOf(row.edits.building ?? values.building, values.floor);
    values.floor = floor.value;
    // A floor the person typed is checked like a read one ("04", "Second Floor", a typo): one the app cannot place is
    // flagged, never saved as typed (business recheck of ea5dbdd0e, finding 3). A typed floor is the person's decision,
    // so the worked-out top floor is not asked again.
    const typed = row.edits.floor !== null && row.edits.floor !== undefined && row.edits.floor !== '' ? floorOf(row.edits.building ?? values.building, row.edits.floor) : null;
    if (typed) { if (typed.worked) flags.push('floor_needs_number'); else if (!typed.known) flags.push('floor_not_in_list'); }   // a typed «الأخير» needs the number
    // A worked-out top floor may sit on a real floor (ارضي، 1، 2، 3، الأخير): a person confirms it (business review B1).
    else if (floor.worked) { calculated.add('floor'); flags.push('top_floor_worked_out'); }
    else if (!floor.known) flags.push('floor_not_in_list');   // also «الأخير» when no other floor of that building is known
    const keptFlags = flags.filter((f) => f !== 'possible_duplicate');
    flags.length = 0;
    flags.push(...keptFlags);
    if (maybeDuplicate.has(row.key) && !('code' in row.edits)) flags.push('possible_duplicate');
    if (!values.code && matchedCode.has(row.key)) values.code = matchedCode.get(row.key)!;
    else if (!values.code && generatedByKey.has(row.key)) {
      values.code = generatedByKey.get(row.key)!;
      calculated.add('code');
    }
    if (row.washrooms && !(row.sources.bathrooms?.route === 'text' || row.sources.bathrooms?.route === 'sheet' || row.sources.row?.route === 'sheet')) {
      values.bathrooms = bathroomsFrom(row.washrooms, rules.bathroomKinds);
    }
    const prices = bothPrices(values.priceBeforeTax, values.priceWithTax, rules.taxRate);
    values.priceBeforeTax = prices.beforeTax;
    values.priceWithTax = prices.withTax;
    if (prices.calculated === 'before') calculated.add('priceBeforeTax');
    if (prices.calculated === 'with') calculated.add('priceWithTax');
    // When the person picks or types one price, a price the reader worked out from the old one follows the new one
    // (business re-review 4); a price the file printed stays as printed. The read values are kept as read.
    if ('priceBeforeTax' in row.edits && !('priceWithTax' in row.edits) && (prices.calculated === 'with' || row.calculated.includes('priceWithTax'))) {
      values.priceWithTax = bothPrices(row.edits.priceBeforeTax ?? null, null, rules.taxRate).withTax;
      calculated.add('priceWithTax');
    }
    if ('priceWithTax' in row.edits && !('priceBeforeTax' in row.edits) && (prices.calculated === 'before' || row.calculated.includes('priceBeforeTax'))) {
      values.priceBeforeTax = bothPrices(null, row.edits.priceWithTax ?? null, rules.taxRate).beforeTax;
      calculated.add('priceBeforeTax');
    }
    // the change preview shows the floor as it will be saved (review 3)
    const merged = { ...values, ...row.edits, ...(row.edits.floor ? { floor: appFloor(row.edits.floor).value } : {}) };
    const match = merged.code && !calculated.has('code') ? matchUnit(merged.code, merged.building, existing, rules) : { unit: null, ambiguous: false };
    const unit = match.unit ? existing.find((u) => u.id === match.unit!.id) ?? null : null;
    const changes: ReaderRow['changes'] = {};
    if (unit) {
      const before = storedValues(unit.data);
      for (const field of ROW_FIELDS) {
        if (field === 'code') continue;
        const to = merged[field];
        if (to !== null && to !== undefined && to !== before[field]) changes[field] = { from: before[field], to };
      }
    }
    const status = 'status' in row.edits ? row.edits.status : values.status;
    if (!unit && !opts.importStatus && (status === 'sold' || status === 'reserved')) flags.push('sold_or_reserved_in_file');
    return { ...row, values, calculated: [...calculated], flags, unitId: unit?.id ?? null, ambiguousMatch: match.ambiguous, changes };
  });
}

/** The unit data a confirmed row saves, merged over the unit it updates (if any). */
export function unitDataOf(row: ReaderRow, projectId: string, base: Record<string, unknown> = {}): Record<string, unknown> {
  const v = { ...row.values, ...row.edits };
  const data: Record<string, unknown> = { ...base, project_id: projectId };
  const set = (key: string, value: unknown): void => { if (value !== null && value !== undefined && value !== '') data[key] = value; };
  if (v.code && !row.unitId) {
    if (/^\d+$/.test(v.code)) data.unit_number = Number(v.code);
    else data.developer_unit_code = v.code;
  }
  set('building_number', v.building);
  set('floor', appFloor(v.floor).value);   // a typed "04" or "Second Floor" is saved in the app's spelling
  set('unit_model', v.model);
  set('unit_type', v.kind);
  set('bedrooms', v.bedrooms);
  set('bathrooms', v.bathrooms);
  set('unit_area', v.area);
  set('total_price', v.priceBeforeTax);
  set('price_with_tax', v.priceWithTax);
  // The status is never written by a save: an existing unit's changes only through reservations and sales,
  // and a new unit is created available (inventory_guard). What the file said is kept beside it.
  // The file's own word, not a person's later choice (release review RV-11).
  // The file's own word for the status, or the other file's word the person picked (business review of the gaps, S2).
  const picked = 'status' in row.edits && (row.alternatives?.status ?? []).some((a) => String(a.value) === String(row.edits.status));
  const statusWord = picked ? row.edits.status : row.values.status;
  if (statusWord) data.developer_status = statusWord;
  // What the reader worked out stays marked on the unit, never passing as printed (business review r1, BW-5, BW-6).
  if (row.calculated.includes('code') && !('code' in row.edits)) data.code_generated = true;
  if (row.calculated.includes('priceWithTax') && !('priceWithTax' in row.edits)) data.price_with_tax_calculated = true;
  else if ('price_with_tax' in data) data.price_with_tax_calculated = false;
  if (row.calculated.includes('priceBeforeTax') && !('priceBeforeTax' in row.edits)) data.total_price_calculated = true;
  else if ('total_price' in data) data.total_price_calculated = false;
  if (row.washrooms) {
    data.full_bathrooms = row.washrooms.full;
    data.guest_toilets = row.washrooms.guest;
    data.maid_bathrooms = row.washrooms.maid;
  }
  return data;
}
