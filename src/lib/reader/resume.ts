/**
 * Which files of a kept reading continue, and when (owner, 17 Nov): a file a refresh cut off continues at once;
 * a file the hourly limit left with pages pending continues by itself at the server's retry time; a file left
 * partly read or failed for any other reason (switch off, access, plan, a reading from before this change)
 * waits for the person's «Continue», so nothing retries on its own without a known time.
 */
import type { ReaderFileState, ReaderRow, RowSource } from './rows';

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
    } else if (!f.saved) plan.manual.push(f.name);
  }
  return plan;
}

/** The file names a review row was read from. */
export const rowFiles = (row: ReaderRow): string[] =>
  Object.values(row.sources).map((s) => s?.fileName).filter((n): n is string => !!n);

const empty = (v: unknown): boolean => v === null || v === undefined || v === '';
const codeKey = (r: ReaderRow): string | null => (empty(r.values.code) ? null : `${String(r.values.building ?? '')}|${String(r.values.code)}`);

/**
 * The rows of files read again, merged into what the review already held (owner, 17 Nov: a brochure plus drawings).
 * `previous` are the held rows that came, wholly or partly, from a file in `reread`; `next` is the new reading of those
 * files. For the same unit (row key, else building and code) a value whose source is another file stays with that
 * source, a value the new reading lacks stays as it was, and the person's corrections and include choice stay.
 * A held row the new reading does not give is kept when it also came from another file, and always on a resume
 * (pages a refusal skipped again must not take away what was read); only a file added again by the person
 * replaces its own rows.
 */
export function mergeReading(previous: ReaderRow[], next: ReaderRow[], reread: ReadonlySet<string>, resume: boolean): ReaderRow[] {
  const outside = (s: RowSource | undefined): boolean => !!s?.fileName && !reread.has(s.fileName);
  const byKey = new Map(previous.map((r) => [r.key, r]));
  const byCode = new Map(previous.flatMap((r) => { const k = codeKey(r); return k ? [[k, r] as const] : []; }));
  const used = new Set<ReaderRow>();
  const merged = next.map((n) => {
    const k = codeKey(n);
    const o = byKey.get(n.key) ?? (k ? byCode.get(k) : undefined);
    if (!o || used.has(o)) return n;
    used.add(o);
    const values: Record<string, unknown> = { ...n.values };
    const sources: Record<string, RowSource | undefined> = { ...n.sources };
    const calculated = new Set(n.calculated as string[]);
    const oldValues = o.values as unknown as Record<string, unknown>;
    const oldSources = o.sources as Record<string, RowSource | undefined>;
    for (const field of Object.keys(oldValues)) {
      if (empty(oldValues[field])) continue;
      if (outside(oldSources[field]) || empty(values[field])) {
        values[field] = oldValues[field];
        if (oldSources[field]) sources[field] = oldSources[field]; else delete sources[field];
        if ((o.calculated as string[]).includes(field)) calculated.add(field); else calculated.delete(field);
      }
    }
    sources.row = n.sources.row ?? o.sources.row;
    return {
      ...n, key: o.key, values: values as unknown as ReaderRow['values'], sources: sources as ReaderRow['sources'],
      calculated: [...calculated] as ReaderRow['calculated'], washrooms: n.washrooms ?? o.washrooms,
      notes: [...new Set([...o.notes, ...n.notes])], flags: [...new Set([...o.flags, ...n.flags])],
      edits: o.edits, include: o.include,
    };
  });
  const kept = previous.filter((o) => !used.has(o) && (resume || rowFiles(o).some((f) => !reread.has(f))));
  return [...merged, ...kept];
}
