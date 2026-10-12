/**
 * A record form edits a copy of the record taken when it opened (the baseline).
 * The server keeps writing to records while forms are open — a sales task gets
 * call_started_at when the call button is tapped, call_log_ids / last_call_at
 * when Maqsam reports the call, completed_by_call_id when the call is linked —
 * so saving the whole stale copy at the opening version failed as
 * "another user edited this record", and saving it again after reload erased
 * those server stamps.
 *
 * rebaseFormSave applies only the fields the user changed onto the server's
 * current copy. It refuses only when the server changed one of those same
 * fields to a different value — a real concurrent edit.
 */
export type RebaseResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; fields: string[] };

export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    // undefined and null both mean "no value" in record data.
    return (a ?? null) === (b ?? null);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((v, i) => sameValue(v, other[i]));
  }
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) if (!sameValue(left[key], right[key])) return false;
  return true;
}

export function rebaseFormSave(
  baseline: Record<string, unknown>,
  edited: Record<string, unknown>,
  server: Record<string, unknown>,
): RebaseResult {
  const keys = new Set([...Object.keys(baseline), ...Object.keys(edited)]);
  const changed = [...keys].filter(key => !sameValue(baseline[key], edited[key]));
  const conflicts = changed.filter(key => !sameValue(baseline[key], server[key]) && !sameValue(edited[key], server[key]));
  if (conflicts.length) return { ok: false, fields: conflicts };
  const data = { ...server };
  for (const key of changed) {
    if (key in edited) data[key] = edited[key];
    else delete data[key];
  }
  return { ok: true, data };
}
