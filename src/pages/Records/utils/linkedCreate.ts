import type { ModelField } from '@/types';

/** One constant a lookup's create-if-missing writes into the record it creates. */
export interface LinkedCreateSetField {
  /** Field slug on the lookup's target model. */
  to: string;
  value: unknown;
}

/**
 * A field whose lookup creates the missing record (auto_link_create_if_missing) may carry
 * constants for that record from its own settings, beside `auto_link_create_copy_fields`: the
 * appointments and visits phone fields set the new client's `initial_action` to 'none', which the
 * sales rules require of every new client (migration *_linked_create_set_fields.sql).
 *
 * Declared here because `src/types/index.ts` is held by another session; move
 * `auto_link_create_set_fields` into `ModelField` once that file is free.
 */
export type LinkedCreateField = ModelField & { auto_link_create_set_fields?: LinkedCreateSetField[] };

/**
 * The data of a record a lookup creates when nothing matches: the matched value in the target
 * field, the field's constants (never over the matched value), then the values copied from the
 * form, which win over a constant as they did before constants existed.
 */
export function linkedCreateData(
  field: LinkedCreateField,
  targetField: string,
  needle: string,
  formData: Record<string, unknown>,
): Record<string, unknown> {
  const data: Record<string, unknown> = { [targetField]: needle };
  for (const set of field.auto_link_create_set_fields ?? []) {
    if (set && typeof set.to === 'string' && set.to && set.to !== targetField) data[set.to] = set.value;
  }
  for (const cp of field.auto_link_create_copy_fields ?? []) {
    const sv = formData[cp.from];
    if (sv !== undefined && sv !== null && sv !== '') data[cp.to] = sv;
  }
  return data;
}
