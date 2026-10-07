import type { ModelField, AppRecord } from '@/types';
export function inboxValue(value: unknown, ar: boolean, field?: ModelField, records: Record<string, AppRecord[]> = {}): string {
  if (value == null || value === '') return '—';
  if (Array.isArray(value)) return value.map(item => inboxValue(item, ar, field, records)).join('، ');
  if (typeof value === 'boolean') return value ? ar ? 'نعم' : 'Yes' : ar ? 'لا' : 'No';
  if (typeof value === 'number') return value.toLocaleString(ar ? 'ar-SA' : 'en-GB');
  if (typeof value === 'object') {
    const range = value as { min?: unknown; max?: unknown };
    if ('min' in range || 'max' in range) return [range.min, range.max].filter(item => item != null).map(item => inboxValue(item, ar)).join(' – ');
    return Object.values(value).map(item => inboxValue(item, ar, field, records)).join('، ');
  }
  const option = field?.options?.find(item => item.value === value);
  if (option) return ar ? option.label_ar : option.label_en;
  if (field?.lookup_model_id) {
    const row = records[field.lookup_model_id]?.find(item => item.id === value);
    if (row) return String(row.data.client_name ?? row.data.display_name ?? row.data.name ?? value);
  }
  return String(value);
}
