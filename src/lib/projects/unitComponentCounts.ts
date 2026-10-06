export interface UnitComponentCount {
  component: string;
  quantity: number;
}

/** Counts are optional source facts. Presence alone never implies a quantity. */
export function validComponentCounts(value: unknown): UnitComponentCount[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row): row is UnitComponentCount => !!row && typeof row === 'object'
    && typeof row.component === 'string' && row.component.trim() !== ''
    && Number.isSafeInteger(row.quantity) && row.quantity > 0);
}

export function componentCountError(value: unknown, allowed: string[], isAr: boolean): string | null {
  if (value == null) return null;
  if (!Array.isArray(value)) return isAr ? 'كميات المكونات يجب أن تكون جدولاً.' : 'Component quantities must be a table.';
  const seen = new Set<string>();
  for (const row of value) {
    if (!row || typeof row !== 'object' || !allowed.includes(row.component)) {
      return isAr ? 'اختر مكوناً صحيحاً لكل صف في جدول الكميات.' : 'Choose a valid component for every quantity row.';
    }
    if (!Number.isSafeInteger(row.quantity) || row.quantity <= 0) {
      return isAr ? 'كمية المكون يجب أن تكون عدداً صحيحاً أكبر من صفر. احذف الصف إذا كانت الكمية غير معروفة.'
        : 'Component quantity must be a positive whole number. Remove the row if its quantity is unknown.';
    }
    if (seen.has(row.component)) return isAr ? 'استخدم صفاً واحداً لكل مكون في جدول الكميات.' : 'Use one quantity row per component.';
    seen.add(row.component);
  }
  return null;
}

export function componentsWithCounts(existing: unknown, counts: unknown): string[] {
  const presence = Array.isArray(existing) ? existing.filter((item): item is string => typeof item === 'string')
    : typeof existing === 'string' && existing ? [existing] : [];
  return [...new Set([...presence, ...validComponentCounts(counts).map(row => row.component)])];
}
