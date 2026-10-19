// ─────────────────────────────────────────────────────────────────
// Which OTHER models a save reads from the store.
//
// Some models land after the first paint (src/lib/bootReadiness.ts). The save
// path decides things from rows in memory ("is this record new?", "fill this
// empty field from the linked record"), so before it runs, every model it may
// read must be in memory — never decided against an empty, partial list.
// ─────────────────────────────────────────────────────────────────

import type { AppModel, ModelField } from '@/types';

function fieldsOf(model: AppModel): ModelField[] {
  return model.schema.sections.flatMap((s) => s.fields);
}

/** Models the field fallbacks of `model` read (fieldFallbackResolver: a lookup
 *  used as a fallback source is resolved through its target's rows). */
export function fallbackReadModelIds(model: AppModel): string[] {
  const fields = fieldsOf(model);
  const out = new Set<string>();
  for (const target of fields) {
    if (!target.fallback_source_field_id) continue;
    const source = fields.find((f) => f.id === target.fallback_source_field_id);
    if (source?.type === 'lookup' && source.lookup_model_id) out.add(source.lookup_model_id);
  }
  return [...out];
}
