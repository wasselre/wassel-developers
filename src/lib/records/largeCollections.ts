import type { AppModel, ModelField } from '@/types';

/** Store buckets are replaced immutably. Share an index across every renderer,
 * search and mirror; a new bucket builds a new index and old buckets can be GC'd.
 * Preserve Array.find's first-match behavior even if legacy IDs are duplicated. */
const indexes = new WeakMap<object, Map<string, { id: string }>>();
export function rowsById<T extends { id: string }>(rows: readonly T[]): ReadonlyMap<string, T> {
  let index = indexes.get(rows);
  if (!index) {
    index = new Map();
    for (const row of rows) if (!index.has(row.id)) index.set(row.id, row);
    indexes.set(rows, index);
  }
  return index as unknown as ReadonlyMap<string, T>;
}
export function rowById<T extends { id: string }>(rows: readonly T[] | undefined, id: unknown): T | undefined {
  return rows && typeof id === 'string' ? rowsById(rows).get(id) : undefined;
}

/** Native selects must stay bounded and retain their saved selection even when
 * the search changes. Filter the WHOLE bucket first; never truncate before search. */
export function boundedSelection<T extends { id: string }>(matches: readonly T[], all: readonly T[], selectedId: string, limit = 50): T[] {
  const shown = matches.slice(0, Math.max(1, Math.min(100, limit)));
  const selected = rowById(all, selectedId);
  if (selected && !shown.some(r => r.id === selected.id)) shown.push(selected);
  return shown;
}

const owners = new WeakMap<AppModel[], Map<string, AppModel>>();
export function modelContainingField(models: AppModel[], fieldId: string): AppModel | undefined {
  let index = owners.get(models);
  if (!index) {
    index = new Map();
    for (const model of models) for (const section of model.schema.sections) for (const field of section.fields) {
      if (!index.has(field.id)) index.set(field.id, model);
    }
    owners.set(models, index);
  }
  return index.get(fieldId);
}
const fieldNames = new WeakMap<AppModel, Map<string, ModelField>>();
export function fieldByName(model: AppModel, name: string): ModelField | undefined {
  let index = fieldNames.get(model);
  if (!index) {
    index = new Map();
    for (const section of model.schema.sections) for (const field of section.fields) if (!index.has(field.name)) index.set(field.name, field);
    fieldNames.set(model, index);
  }
  return index.get(name);
}
