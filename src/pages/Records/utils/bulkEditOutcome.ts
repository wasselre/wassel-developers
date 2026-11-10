import type { ToastType } from '@/types';

/** What one bulk edit run did to the selected records. */
export interface BulkEditTally {
  saved: number;
  /** Kept on the device while offline; they sync later. */
  queued: number;
  /** Refused by the database (a permission, a rule) or stopped by the store. */
  refused: number;
  /** Skipped because another user changed them first (a version conflict). */
  edited: number;
  /**
   * Why the first refused record was not saved, without a subject of its own
   * (`saveRefusalReason`, src/lib/parties/errors.ts). Empty when nothing was refused.
   */
  reason: string;
}

export interface BulkEditOutcome {
  /** Records whose change went through (saved, or queued for sync). */
  applied: number;
  /** Nothing went through: the modal stays open and keeps the values, so they can be applied again. */
  keepOpen: boolean;
  /** The one toast that tells what happened, or null when the list's own "N updated" says it all. */
  toast: { message: string; tone: ToastType } | null;
}

/**
 * The end of a bulk edit run, in the person's words. A refusal gives its reason once, after the
 * count that names what was not saved, and never says "the record was not saved" a second time.
 */
export function bulkEditOutcome(t: BulkEditTally, isAr: boolean): BulkEditOutcome {
  const applied = t.saved + t.queued;
  const keepOpen = applied === 0 && t.refused + t.edited > 0;

  if (t.refused > 0) {
    const edited = t.edited > 0
      ? (isAr
        ? ` وتُخطّي ${t.edited} عدّلها مستخدم آخر؛ حدّث الصفحة لرؤية تغييراته.`
        : ` ${t.edited} skipped because another user changed them; reload to see their edits.`)
      : '';
    const notSaved = isAr
      ? `لم يُحفظ ${t.refused} سجل: ${t.reason}`
      : `${t.refused} ${t.refused === 1 ? 'record was' : 'records were'} not saved: ${t.reason}`;
    const message = applied > 0
      ? (isAr ? `تم تحديث ${applied} سجل. ${notSaved}${edited}` : `Updated ${applied} ${applied === 1 ? 'record' : 'records'}. ${notSaved}${edited}`)
      : `${notSaved}${edited}`;
    return { applied, keepOpen, toast: { message, tone: 'error' } };
  }

  if (t.edited > 0) {
    const message = applied > 0
      ? (isAr
        ? `تم تحديث ${applied} سجل، وتخطّي ${t.edited} لأنها عُدّلت من قبل مستخدم آخر. حدّث الصفحة لرؤية التغييرات.`
        : `Updated ${applied} records, skipped ${t.edited} that were just changed by another user. Reload to see their edits.`)
      : (isAr
        ? `لم يُحدَّث أي سجل: عدّل مستخدم آخر ${t.edited} منها للتو. راجع تغييراته ثم طبّق مرة أخرى.`
        : `No records were updated: another user just changed ${t.edited} of them. Check their changes, then apply again.`);
    return { applied, keepOpen, toast: { message, tone: 'error' } };
  }

  if (t.queued > 0) {
    return {
      applied,
      keepOpen,
      toast: {
        message: isAr
          ? `تم تحديث ${t.saved} سجل، ${t.queued} في انتظار المزامنة عند توفر الاتصال.`
          : `Updated ${t.saved} records, ${t.queued} queued for sync.`,
        tone: 'info',
      },
    };
  }

  return { applied, keepOpen, toast: null };
}
