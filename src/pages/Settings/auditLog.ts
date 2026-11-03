/**
 * The Audit Log reads two logs a page at a time: account changes (audit_log) and workspace
 * changes (app_access_audit). Merged, a row may only show once nothing still unloaded could
 * sort above it, or "Load more" would later slip older rows of one log in above rows already
 * on screen.
 */
export type AuditSource = 'accounts' | 'workspaces';

export interface Timed { source: AuditSource; at: string }

/**
 * The loaded rows of `sources`, newest first, cut at the oldest row loaded from any of them that
 * has more to load: its next page may hold rows newer than anything below that point.
 */
export function inOrder<T extends Timed>(rows: readonly T[], more: Partial<Record<AuditSource, boolean>>, sources: readonly AuditSource[]): T[] {
  let horizon = -Infinity;
  for (const source of sources) {
    if (!more[source]) continue;
    const times = rows.filter((r) => r.source === source).map((r) => Date.parse(r.at));
    if (times.length) horizon = Math.max(horizon, Math.min(...times));
  }
  return rows
    .filter((r) => sources.includes(r.source) && Date.parse(r.at) >= horizon)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** How a workspace change reads beside an account change: something added, removed or changed. */
export function workspaceTone(action: string): 'created' | 'deleted' | 'updated' {
  if (/_(delete|remove)$/.test(action)) return 'deleted';
  if (/_add$/.test(action)) return 'created';
  return 'updated';
}
