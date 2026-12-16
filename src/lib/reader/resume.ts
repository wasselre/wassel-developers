/**
 * Which files of a kept reading continue, and when (owner, 17 Nov): a file a refresh cut off continues at once;
 * a file the hourly limit left with pages pending continues by itself at the server's retry time; a file left
 * partly read or failed for any other reason (switch off, access, plan, a reading from before this change)
 * waits for the person's «Continue», so nothing retries on its own without a known time. Units saved from a file
 * do not take its Continue away: a unit read again matches the saved unit and is not added twice.
 */
import type { ReaderFileState, ReaderRow, RowField, RowSource } from './rows';
import { differs } from './core/shared/disagree';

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
};
const sameValues = (a: readonly { value: unknown }[] | undefined, b: readonly { value: unknown }[] | undefined): boolean =>
  JSON.stringify((a ?? []).map((x) => String(x.value)).sort()) === JSON.stringify((b ?? []).map((x) => String(x.value)).sort());

function mergeUnit(held: ReaderRow, fresh: ReaderRow, reread: ReadonlySet<string>): ReaderRow {
  const values = { ...held.values } as unknown as Record<string, unknown>;
  const sources: Record<string, RowSource | undefined> = { ...held.sources };
  const calculated = new Set<string>(held.calculated);
  const freshValues = fresh.values as unknown as Record<string, unknown>;
  const freshSources = fresh.sources as Record<string, RowSource | undefined>;
  const alternatives: NonNullable<ReaderRow['alternatives']> = { ...(held.alternatives ?? {}), ...(fresh.alternatives ?? {}) };
  const flags = new Set([...held.flags, ...fresh.flags]);
  for (const field of Object.keys(freshValues)) {
    if (empty(freshValues[field])) continue;
    const heldSource = sources[field];
    const heldIsStale = empty(values[field]) || (!!heldSource && reread.has(heldSource.fileName));
    if (!heldIsStale) {
      // A file added later that gives this unit another value: both are shown and the person picks (business re-review 3).
      const rule = LATER_FILE[field];
      const countedBaths = field === 'bathrooms' && !!(held.washrooms ?? fresh.washrooms);
      if (rule && !countedBaths && differs(rule.key, values[field], freshValues[field])) {
        flags.add(rule.flag);
        const list = [...(alternatives[field as RowField] ?? [{ value: values[field] as string | number, source: heldSource }])];
        if (!list.some((a) => String(a.value) === String(freshValues[field]))) list.push({ value: freshValues[field] as string | number, source: freshSources[field] });
        alternatives[field as RowField] = list;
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
    ...(held.decided?.length ? { decided: held.decided.filter((f) => sameValues(held.alternatives?.[f], alternatives[f])) } : {}),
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
    return now && (now.edits !== row.edits || now.include !== row.include || now.decided !== row.decided) ? { ...row, edits: now.edits, include: now.include, decided: now.decided } : row;
  });
}

/**
 * The review after reading `reread` files again (owner, 17 Nov: a brochure plus drawings). `held` is the whole
 * review as it stands, from every file; `fresh` is the new reading. A fresh unit that the review already holds
 * under any of its names (from any file, the person's corrected building or code included) is merged into that
 * row, in place; any other fresh unit is added once. Held rows the fresh reading does not give are kept, except
 * that a file the person adds again (not a resume) replaces the rows that came from that file alone.
 */
export function combineReading(held: ReaderRow[], fresh: ReaderRow[], reread: ReadonlySet<string>, resume: boolean): ReaderRow[] {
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
    out[at] = mergeUnit(out[at]!, row, reread);
    matched.add(at);
  }
  return out.filter((row, i) => {
    if (i >= held.length || matched.has(i) || resume) return true;
    return rowFiles(row).some((name) => !reread.has(name));
  });
}
