import type { AppRecord } from '@/types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The client a saved sales record belongs to: the record itself for a client,
 *  otherwise its `client_id` (a string, `[id]` or `{ id }`). */
export function salesClientId(record: AppRecord, clientsModelId: string | undefined): string | null {
  if (record.model_id === clientsModelId) return UUID.test(record.id) ? record.id : null;
  let value: unknown = (record.data as Record<string, unknown>).client_id;
  if (Array.isArray(value)) value = value[0];
  if (value && typeof value === 'object') value = (value as { id?: unknown }).id;
  return typeof value === 'string' && UUID.test(value) ? value : null;
}

/** PostgREST `or` filter for the rows a sales save can touch: the saved record,
 *  its client, and the client's own tasks, appointments, visits… The database
 *  caps every response at 1,000 rows, so the refresh must stay this narrow and
 *  never re-read whole models. */
export function salesRefreshFilter(recordId: string, clientId: string | null): string {
  const ids = [recordId, clientId].filter((id): id is string => !!id && UUID.test(id));
  const parts = [`id.in.(${[...new Set(ids)].join(',')})`];
  if (clientId) parts.push(`data->>client_id.eq.${clientId}`);
  return parts.join(',');
}

/** Merge freshly read rows into the in-memory slices without dropping anything
 *  else: a row is replaced only by a version at least as new; new rows (tasks
 *  the save created) are appended. Unchanged slices keep their identity. */
export function mergeSalesRefresh(
  records: Record<string, AppRecord[]>,
  fresh: AppRecord[],
): { records: Record<string, AppRecord[]>; changed: string[] } {
  const byModel = new Map<string, AppRecord[]>();
  for (const row of fresh) byModel.set(row.model_id, [...(byModel.get(row.model_id) ?? []), row]);
  const next = { ...records };
  const changed: string[] = [];
  for (const [modelId, rows] of byModel) {
    const list = next[modelId] ?? [];
    const index = new Map(list.map((r, i) => [r.id, i] as const));
    let updated: AppRecord[] | null = null;
    for (const row of rows) {
      const at = index.get(row.id);
      if (at === undefined) { (updated ??= [...list]).push(row); continue; }
      const known = list[at]!;
      if ((row.version ?? 0) < (known.version ?? 0)) continue;
      if (row.updated_at === known.updated_at && (row.version ?? 0) === (known.version ?? 0)) continue;
      (updated ??= [...list])[at] = row;
    }
    if (updated) { next[modelId] = updated; changed.push(modelId); }
  }
  return { records: next, changed };
}
