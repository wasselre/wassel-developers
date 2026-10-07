import type { ModelField } from '@/types';

const positive = (value: unknown): number | undefined => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** Keep the existing range wire format while the booking call exposes one value. */
export function bookingSingleValue(slug: 'budget' | 'preferred_bedrooms', value: unknown): number | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const range = value as Record<string, unknown>;
    return slug === 'budget' ? positive(range.max) ?? positive(range.min) : positive(range.min) ?? positive(range.max);
  }
  return positive(value);
}

export function bookingSinglePreference(slug: 'budget' | 'preferred_bedrooms', value: unknown): { min: number } | { max: number } | undefined {
  const n = bookingSingleValue(slug, value);
  return n === undefined ? undefined : slug === 'budget' ? { max: n } : { min: n };
}

/** Read options/bounds from the live schema, including off-ladder saved values. */
export function bookingSingleOptions(field: ModelField, current?: number): number[] {
  const explicit = (field.options ?? []).map(option => positive(option.value)).filter((n): n is number => n !== undefined);
  const values = explicit.length ? explicit : Array.from({ length: Math.min(100, Math.max(0, Math.floor(((field.range_max ?? 10) - (field.range_min ?? 1)) / (field.range_step || 1)) + 1)) }, (_, i) => (field.range_min ?? 1) + i * (field.range_step || 1));
  return [...new Set([...values, ...(current === undefined ? [] : [current])])].sort((a, b) => a - b);
}
