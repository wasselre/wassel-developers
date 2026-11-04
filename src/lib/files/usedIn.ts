/**
 * Client for the read-only "Used in" panel.
 *
 * Shipped dark in Phase 1 behind VITE_FEATURE_FILE_LINKS; **that flag was
 * retired by Phase 3 · B5**, which promotes the panel to a primary surface of
 * the Business Files Library. The projection it reads is still an
 * observability layer — it grants nothing, adds no write path, and each link and its record title are read under the caller's own RLS permissions.
 * Since the library was rebuilt around workspaces (docs/library.md) it also lists the uses that
 * are not record links, and says how many uses the caller cannot see (a count, never which).
 *
 * The flag existed because the projection was a SNAPSHOT that could drift.
 * Phase 2 removed that reason: the four source triggers converge the graph
 * inside the writing transaction, so drift is 0 at rest by construction.
 */
import { supabase } from '@/lib/supabase';
import { fetchFileUses, type FileUse } from './reach';

export interface UsedInLink {
  link_id: string;
  role: string;
  record_id: string;
  /** Required for identity: record ids are only unique PER MODEL. */
  model_id: string;
  model_name: string | null;
  model_label_ar: string | null;
  model_label_en: string | null;
  /** Null when the record carries no recognisable title field. */
  title: string | null;
}

export interface UsedInResult {
  links: UsedInLink[];
  /** Uses that are not record links: property rows, broker approvals, marketing content. */
  others: FileUse[];
  /** Uses the caller cannot see. A number only, never what or where (app_file_uses). */
  hiddenCount: number;
}

/** Read links and record titles under the same caller, filtering out any
 * target absent from the invoker view. No hidden-use count is disclosed. */
export async function fetchUsedIn(fileId: string): Promise<UsedInResult> {
  if (!supabase) throw new Error('Supabase is not configured');
  const [linked, uses] = await Promise.all([
    supabase.from('file_links').select('id,role,model_id,record_id').eq('file_id', fileId).limit(300),
    fetchFileUses(fileId),
  ]);
  if (linked.error) throw linked.error;
  const others = uses.uses.filter((u) => u.kind !== 'record');
  const links = (linked.data ?? []) as Array<{ id: string; role: string; model_id: string; record_id: string }>;
  const hiddenOf = (seen: number) => Math.max(0, uses.total - seen - others.length);
  if (!links.length) return { links: [], others, hiddenCount: hiddenOf(0) };
  const [recordResult, modelResult] = await Promise.all([
    supabase.from('unified_records').select('id,model_id,data').in('id', [...new Set(links.map((link) => link.record_id))]),
    supabase.from('models').select('id,name,label_ar,label_en').in('id', [...new Set(links.map((link) => link.model_id))]),
  ]);
  if (recordResult.error) throw recordResult.error;
  if (modelResult.error) throw modelResult.error;
  const records = new Map((recordResult.data ?? []).map((r) => [recordKey({ model_id: r.model_id, record_id: r.id }), r]));
  const models = new Map((modelResult.data ?? []).map((m) => [m.id, m]));
  const titleOf = (data: Record<string, unknown>): string | null => {
    for (const slug of ['project_name','name','title','client_name','full_name','unit_number','unit_code','developer_name','label']) {
      const value = data[slug];
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (typeof value === 'number') return String(value);
    }
    return null;
  };
  const visible = links.flatMap((link): UsedInLink[] => {
    const record = records.get(recordKey(link));
    if (!record) return [];
    const model = models.get(link.model_id);
    return [{ link_id: link.id, role: link.role, record_id: link.record_id, model_id: link.model_id,
      model_name: model?.name ?? null, model_label_ar: model?.label_ar ?? null,
      model_label_en: model?.label_en ?? null, title: titleOf(record.data ?? {}) }];
  });
  return { links: visible, others, hiddenCount: hiddenOf(visible.length) };
}

/** Identity of a target record. Record ids are only unique PER MODEL, so the
 *  model is part of the key everywhere — the RLS predicate, the endpoint's
 *  title lookup, and here. Grouping on the bare uuid would silently merge two
 *  different business records that happen to share one. */
export function recordKey(l: { model_id: string; record_id: string }): string {
  return `${l.model_id}|${l.record_id}`;
}

/**
 * Group links so one record reads as ONE relationship even when several roles
 * or several source occurrences produced it. The panel shows business meaning,
 * not projection mechanics.
 */
export function groupByRecord(links: UsedInLink[]): Array<{
  key: string;
  record_id: string;
  model_id: string;
  model_name: string | null;
  model_label_ar: string | null;
  model_label_en: string | null;
  title: string | null;
  roles: string[];
}> {
  const byRecord = new Map<string, ReturnType<typeof groupByRecord>[number]>();
  for (const l of links) {
    const k = recordKey(l);
    const cur = byRecord.get(k);
    if (cur) {
      if (!cur.roles.includes(l.role)) cur.roles.push(l.role);
      continue;
    }
    byRecord.set(k, {
      key: k,
      record_id: l.record_id,
      model_id: l.model_id,
      model_name: l.model_name,
      model_label_ar: l.model_label_ar,
      model_label_en: l.model_label_en,
      title: l.title,
      roles: [l.role],
    });
  }
  return Array.from(byRecord.values());
}
