/**
 * What the Paid ads screen may say about Meta's numbers for the chosen period. Spend and
 * conversations come from Meta's import, so they are unknown until an import has filled the
 * period, and only partly there when the period reaches beyond it. Leads are the app's own
 * records and are always counted. The rule itself is app_private.meta_import_coverage
 * (migration 20261103600100); this module only words it.
 */
import { formatDate } from '@/components/ui/standard/dates';
import type { PaidAds } from './client';

/** A coverage day (YYYY-MM-DD) as the standard writes it, «الثلاثاء 20 أكتوبر» (B6.1, B6.3), or a dash. */
export function coverageDay(day: string | null | undefined, ar: boolean, now: Date = new Date()): string {
  if (!day) return '—';
  try { return formatDate(day.slice(0, 10), now, ar ? 'ar' : 'en'); } catch { return '—'; }
}

export type MetaNumbers = 'unknown' | 'partial' | 'known';

/** A server older than 20261103600100 sends no coverage: then only "never imported" can be told. */
export function metaNumbers(ads: Pick<PaidAds, 'coverage' | 'updated_at'>): MetaNumbers {
  const state = ads.coverage?.state;
  if (state === 'never_imported') return 'unknown';
  if (state === 'outside_import') return 'partial';
  if (state === 'covered') return 'known';
  return ads.updated_at ? 'known' : 'unknown';
}

/** A Meta total in a summary card: the number when covered, "at least" it when partly, a word when unknown. */
export function metaTotalText(formatted: string, numbers: MetaNumbers, ar: boolean): string {
  if (numbers === 'unknown') return ar ? 'غير معروف' : 'Unknown';
  if (numbers === 'partial') return ar ? `${formatted} على الأقل` : `at least ${formatted}`;
  return formatted;
}

/** Why the totals are unknown or partial, or null when the period is covered. */
export function coverageNotice(ads: Pick<PaidAds, 'coverage' | 'updated_at'>, ar: boolean): string | null {
  const numbers = metaNumbers(ads);
  if (numbers === 'unknown') {
    return ar ? 'لم تُستورد أرقام ميتا لهذه الشركة بعد، فالإنفاق والمحادثات غير معروفة.'
      : "Meta's numbers have never been imported for this company, so spend and conversations are unknown.";
  }
  if (numbers === 'partial') {
    const from = coverageDay(ads.coverage?.covered_from, ar), to = coverageDay(ads.coverage?.covered_to, ar);
    return ar ? `أرقام ميتا مستوردة من ${from} إلى ${to} فقط؛ الفترة أطول، فالإنفاق والمحادثات جزئية.`
      : `Meta's numbers are imported only from ${from} to ${to}; the period reaches beyond, so spend and conversations are partial.`;
  }
  return null;
}
