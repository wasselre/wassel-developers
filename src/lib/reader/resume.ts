/**
 * Which files of a kept reading continue, and when (owner, 17 Nov): a file a refresh cut off continues at once;
 * a file the hourly limit left with pages pending continues by itself at the server's retry time; a file left
 * partly read or failed for any other reason (switch off, access, plan, a reading from before this change)
 * waits for the person's «Continue», so nothing retries on its own without a known time. Units saved from a file
 * do not take its Continue away: a unit read again matches the saved unit and is not added twice.
 */
import type { ReaderFileState, ReaderRow, RowField, RowSource } from './rows';
import { differs } from './core/shared/disagree';
import { appFloor } from './apply';

export interface ResumePlan { now: string[]; later: { name: string; at: number }[]; manual: string[] }

/** A little after the limit lifts, so the first step is not refused again by a clock a few seconds apart. */
export const RETRY_MARGIN_MS = 5_000;

export function resumePlan(files: ReaderFileState[], nowMs: number): ResumePlan {
  const plan: ResumePlan = { now: [], later: [], manual: [] };
  for (const f of files) {
    if (f.kind === 'unread') continue;
    if (f.status === 'reading' || f.status === 'waiting' || f.status === 'stopped') { plan.now.push(f.name); continue; }
    if (f.status !== 'partial' && f.status !== 'failed') continue;
    const at = f.pending && f.retryAt ? Date.parse(f.retryAt) : NaN;
    if (!Number.isNaN(at)) {
      if (at + RETRY_MARGIN_MS <= nowMs) plan.now.push(f.name);
      else plan.later.push({ name: f.name, at: at + RETRY_MARGIN_MS });
    } else plan.manual.push(f.name);
  }
  return plan;
}

/** The file names a review row was read from. */
export const rowFiles = (row: ReaderRow): string[] =>
  Object.values(row.sources).map((s) => s?.fileName).filter((n): n is string => !!n);

const empty = (v: unknown): boolean => v === null || v === undefined || v === '';

/** The names a unit goes by in the review: its row key, and building + code as read and as the person corrected them. */
function identities(row: ReaderRow): string[] {
  const ids = [`key:${row.key}`];
  const byCode = (building: unknown, code: unknown): void => { if (!empty(code)) ids.push(`code:${String(building ?? '')}|${String(code)}`); };
  byCode(row.values.building, row.values.code);
  if ('building' in row.edits || 'code' in row.edits) byCode(row.edits.building ?? row.values.building, row.edits.code ?? row.values.code);
  return ids;
}

/**
 * One unit read again, folded into the row the review holds for it. A held value stays unless the new reading
 * has a value and the held one came from a file being read again; so a brochure's price and its evidence stay
 * beside the drawings' room counts. The row keeps its key, the person's corrections and include choice.
 */
/** Row fields a later file may disagree on: the unit-data key the comparison uses, and the flag it raises. */
const LATER_FILE: Readonly<Record<string, { key: string; flag: string }>> = {
  floor: { key: 'floor', flag: 'listed_on_two_floors' }, area: { key: 'unit_area', flag: 'listed_with_two_areas' },
  bedrooms: { key: 'bedrooms', flag: 'two_room_counts' }, bathrooms: { key: 'bathrooms', flag: 'two_room_counts' },
  // A newer price list with another price is the disagreement that matters most (business review r4, 2).
  priceBeforeTax: { key: 'total_price', flag: 'two_prices' }, priceWithTax: { key: 'total_price', flag: 'two_prices' },
  // A later file that names the unit's model, kind, status, code or building differently (CEO, 16 Dec: known gap 1).
  model: { key: 'unit_model', flag: 'two_models' }, kind: { key: 'unit_type', flag: 'two_kinds' }, status: { key: 'unit_status', flag: 'two_statuses' }, // unit-status-ok: compares two files' status words, not a sale-status read
  code: { key: 'code', flag: 'two_codes' }, building: { key: 'building', flag: 'two_buildings' },
};
const sameValues = (a: readonly { value: unknown }[] | undefined, b: readonly { value: unknown }[] | undefined): boolean =>
  JSON.stringify((a ?? []).map((x) => String(x.value)).sort()) === JSON.stringify((b ?? []).map((x) => String(x.value)).sort());

function mergeUnit(held: ReaderRow, fresh: ReaderRow, reread: ReadonlySet<string>, taxRate: number | null): ReaderRow {
  const values = { ...held.values } as unknown as Record<string, unknown>;
  const sources: Record<string, RowSource | undefined> = { ...held.sources };
  const calculated = new Set<string>(held.calculated);
  const freshValues = fresh.values as unknown as Record<string, unknown>;
  const freshSources = fresh.sources as Record<string, RowSource | undefined>;
  const alternatives: NonNullable<ReaderRow['alternatives']> = { ...(held.alternatives ?? {}), ...(fresh.alternatives ?? {}) };
  const flags = new Set([...held.flags, ...fresh.flags]);
  /** Fields a new value reopened although the person had already typed or picked one (business review r3, S2). */
  // A field the person has picked since it was reopened is settled again.
  const reopened = new Set<RowField>((held.reopened ?? []).filter((f) => !(held.decided ?? []).includes(f)));
  const newlyReopened = new Set<RowField>();
  // A floor in the form the app saves, so picking the kept one is no edit and «ثاني» and "2" are one option (r3, B2).
  const form = (field: string, v: unknown): string | number => (field === 'floor' ? appFloor(String(v)).value ?? String(v) : (v as string | number));
  // A later price in the other tax form is compared through the tax rate, never copied into the empty box beside the
  // held price (business review r5, B1): two prices that differ raise two_prices with both, in the held price's form.
  const crossPrice = (field: string): boolean => {
    const other = field === 'priceBeforeTax' ? 'priceWithTax' : field === 'priceWithTax' ? 'priceBeforeTax' : null;
    if (!other || taxRate === null || !empty(values[field]) || empty(values[other])) return false;
    const heldSource = sources[other];
    if (heldSource && reread.has(heldSource.fileName)) return false;
    const rate = 1 + taxRate / 100;
    // Compared unrounded, within a riyal, so a price with halalas is never a false alarm; shown to the halala (r6).
    const exact = other === 'priceWithTax' ? Number(freshValues[field]) * rate : Number(freshValues[field]) / rate;
    const asHeld = Math.round(exact * 100) / 100;
    if (Math.abs(Number(values[other]) - asHeld) >= 1) {
      flags.add('two_prices');
      const list = [...(alternatives[other as RowField] ?? [{ value: values[other] as number, source: heldSource }])];
      if (!list.some((a) => Number(a.value) === asHeld)) list.push({ value: asHeld, source: freshSources[field] });
      alternatives[other as RowField] = list;
      const edited = held.edits[other as RowField];
      if (edited !== undefined && edited !== null && differs('total_price', edited, asHeld)) { reopened.add(other as RowField); newlyReopened.add(other as RowField); }
    }
    return true;
  };
  for (const field of Object.keys(freshValues)) {
    if (empty(freshValues[field])) continue;
    if (crossPrice(field)) continue;
    const heldSource = sources[field];
    const heldIsStale = empty(values[field]) || (!!heldSource && reread.has(heldSource.fileName));
    if (!heldIsStale) {
      // A file added later that gives this unit another value: both are shown and the person picks (business re-review 3).
      const rule = LATER_FILE[field];
      const countedBaths = field === 'bathrooms' && !!(held.washrooms ?? fresh.washrooms);
      if (rule && !countedBaths && differs(rule.key, values[field], freshValues[field])) {
        flags.add(rule.flag);
        // The kept value first, then every value either side already listed, each value once (r3, S1).
        const list: NonNullable<ReaderRow['alternatives']>[RowField] = [];
        const add = (value: unknown, source: RowSource | undefined): void => {
          const v = form(field, value);
          if (!list!.some((a) => !differs(rule.key, a.value, v) && String(a.value) === String(v))) list!.push({ value: v, source });
        };
        add(values[field], heldSource);
        for (const a of [...(held.alternatives?.[field as RowField] ?? []), ...(fresh.alternatives?.[field as RowField] ?? [])]) add(a.value, a.source);
        add(freshValues[field], freshSources[field]);
        alternatives[field as RowField] = list;
        const edited = held.edits[field as RowField];
        if (edited !== undefined && edited !== null && differs(rule.key, edited, freshValues[field])) { reopened.add(field as RowField); newlyReopened.add(field as RowField); }
      }
      continue;
    }
    values[field] = freshValues[field];
    if (freshSources[field]) sources[field] = freshSources[field]; else delete sources[field];
    if ((fresh.calculated as string[]).includes(field)) calculated.add(field); else calculated.delete(field);
  }
  sources.row = held.sources.row ?? fresh.sources.row;
  return {
    ...held,
    values: values as unknown as ReaderRow['values'],
    sources: sources as ReaderRow['sources'],
    calculated: [...calculated] as ReaderRow['calculated'],
    washrooms: fresh.washrooms ?? held.washrooms,
    notes: [...new Set([...held.notes, ...fresh.notes])],
    flags: [...flags],
    ...(Object.keys(alternatives).length ? { alternatives } : {}),
    // A pick stays only while the values it chose between are the same (business re-review 6).
    decided: undefined,
    ...(held.decided?.length ? { decided: held.decided.filter((f) => sameValues(held.alternatives?.[f], alternatives[f]) && !newlyReopened.has(f)) } : {}),
    reopened: undefined,
    ...(reopened.size ? { reopened: [...reopened] } : {}),
  };
}

/**
 * The person's decisions (corrections and include choice) from the review as it stands now, laid over rows
 * merged from an earlier snapshot of it; a reading's progress never undoes a correction made while it ran
 * (release review, recheck 1).
 */
export function keepDecisions(rows: ReaderRow[], latest: readonly ReaderRow[]): ReaderRow[] {
  const decided = new Map(latest.map((r) => [r.key, r]));
  return rows.map((row) => {
    const now = decided.get(row.key);
    if (!now || (now.edits === row.edits && now.include === row.include && now.decided === row.decided && now.reopened === row.reopened)) return row;
    // A pick made earlier counts only for the values it chose between: a merge that added a value drops it (r3, B1).
    const changed = (f: RowField): boolean => !sameValues(now.alternatives?.[f], row.alternatives?.[f]);
    const still = (now.decided ?? []).filter((f) => !changed(f));
    // A value typed or picked while the reading ran, then a new value from that reading: it asks again (r4, 1).
    const reopened = new Set<RowField>([...(row.reopened ?? []), ...(now.reopened ?? [])].filter((f) => !still.includes(f)));
    for (const f of Object.keys(row.alternatives ?? {}) as RowField[]) if (changed(f) && (f in now.edits || (now.decided ?? []).includes(f))) reopened.add(f);
    return { ...row, edits: now.edits, include: now.include, decided: still.length ? still : undefined, reopened: reopened.size ? [...reopened] : undefined };
  });
}

/**
 * The review after reading `reread` files again (owner, 17 Nov: a brochure plus drawings). `held` is the whole
 * review as it stands, from every file; `fresh` is the new reading. A fresh unit that the review already holds
 * under any of its names (from any file, the person's corrected building or code included) is merged into that
 * row, in place; any other fresh unit is added once. Held rows the fresh reading does not give are kept, except
 * that a file the person adds again (not a resume) replaces the rows that came from that file alone.
 */
export function combineReading(held: ReaderRow[], fresh: ReaderRow[], reread: ReadonlySet<string>, resume: boolean, taxRate: number | null = null): ReaderRow[] {
  const out = [...held];
  const matched = new Set<number>();
  const where = new Map<string, number>();
  out.forEach((row, i) => { for (const id of identities(row)) if (!where.has(id)) where.set(id, i); });
  for (const row of fresh) {
    const at = identities(row).map((id) => where.get(id)).find((i) => i !== undefined);
    if (at === undefined) {
      out.push(row);
      for (const id of identities(row)) if (!where.has(id)) where.set(id, out.length - 1);
      continue;
    }
    out[at] = mergeUnit(out[at]!, row, reread, taxRate);
    matched.add(at);
  }
  return out.filter((row, i) => {
    if (i >= held.length || matched.has(i) || resume) return true;
    return rowFiles(row).some((name) => !reread.has(name));
  });
}

/** Disagreement flags and the fields they are about (the same map as apply.ts DISAGREEMENT_FIELDS; kept here so this
 *  module stays free of the review table's rules). */
const FLAG_FIELDS: Readonly<Record<string, readonly RowField[]>> = {
  listed_on_two_floors: ['floor'], listed_with_two_areas: ['area'], two_room_counts: ['bedrooms', 'bathrooms'], two_prices: ['priceBeforeTax', 'priceWithTax'],
  two_models: ['model'], two_kinds: ['kind'], two_statuses: ['status'], two_codes: ['code'], two_buildings: ['building'],
  // price_column_unchecked is NOT listed: it is not a two-source disagreement, so removing a file never drops it (recheck 2).
  top_floor_worked_out: ['floor'], area_page_vs_ai: ['area'],
};

/**
 * The review after a file is removed (CEO, 16 Dec: known gap 2): its rows go (as before), and in every other row the
 * values it gave leave the options. A disagreement flag whose fields are left with one value or none is dropped with
 * the picks made on it; a flag that never had options (an older reading) is kept.
 */
export function withoutFile(rows: readonly ReaderRow[], fileName: string): ReaderRow[] {
  return rows.filter((r) => r.sources.row?.fileName !== fileName).map((original) => {
    // A value the removed file gave leaves with it: the next file's value takes its place, or the field is empty, so a
    // removed file never wins silently (business review of the gaps, B1).
    let row = original;
    const gone = (Object.keys(row.sources) as (RowField | 'row')[]).filter((f) => f !== 'row' && row.sources[f]?.fileName === fileName) as RowField[];
    if (gone.length) {
      const values = { ...row.values } as Record<string, unknown>;
      const sources = { ...row.sources } as Record<string, RowSource | undefined>;
      const calculated = row.calculated.filter((f) => !gone.includes(f));
      for (const f of gone) {
        const next = (row.alternatives?.[f] ?? []).find((a) => a.source?.fileName !== fileName);
        values[f] = next ? next.value : null;
        if (next?.source) sources[f] = next.source; else delete sources[f];
      }
      row = { ...row, values: values as unknown as ReaderRow['values'], sources: sources as ReaderRow['sources'], calculated };
    }
    if (!row.alternatives) return row;
    const alternatives: NonNullable<ReaderRow['alternatives']> = {};
    const cleared = new Set<RowField>();
    for (const [field, list] of Object.entries(row.alternatives) as [RowField, NonNullable<ReaderRow['alternatives']>[RowField]][]) {
      const left = (list ?? []).filter((a) => a.source?.fileName !== fileName);
      if (new Set(left.map((a) => String(a.value))).size > 1) alternatives[field] = left;
      else cleared.add(field);
    }
    if (!cleared.size) return row;
    const flags = row.flags.filter((f) => {
      const fields = FLAG_FIELDS[f];
      if (!fields) return true;
      const had = fields.filter((x) => row.alternatives?.[x]);
      return !had.length || had.some((x) => alternatives[x]);
    });
    const keep = (list: RowField[] | undefined): RowField[] | undefined => { const l = (list ?? []).filter((f) => !cleared.has(f)); return l.length ? l : undefined; };
    // A pick of a value only the removed file gave goes with it; a value the person typed stays (gap review r2, S1).
    const edits = { ...row.edits } as Record<string, unknown>;
    for (const f of cleared) {
      const fromRemoved = (row.alternatives?.[f] ?? []).filter((a) => a.source?.fileName === fileName).map((a) => String(a.value));
      if ((row.decided ?? []).includes(f) && f in edits && fromRemoved.includes(String(edits[f]))) delete edits[f];
    }
    row = { ...row, edits: edits as ReaderRow['edits'] };
    return { ...row, flags, alternatives: Object.keys(alternatives).length ? alternatives : undefined, decided: keep(row.decided), reopened: keep(row.reopened) };
  });
}
