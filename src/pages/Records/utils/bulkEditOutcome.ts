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
 * "N records" in Arabic, counted as Arabic counts: one, two, three to ten, eleven to ninety-nine.
 * `genitive` after a noun ("تم تحديث سجلين"), nominative as a subject ("لم يُحفظ سجلان").
 */
export function arRecords(n: number, genitive = false): string {
  if (n === 1) return 'سجل واحد';
  if (n === 2) return genitive ? 'سجلين' : 'سجلان';
  const rest = n % 100;
  if (rest >= 3 && rest <= 10) return `${n} سجلات`;
  if (rest >= 11 && rest <= 99) return `${n} سجلاً`;
  return `${n} سجل`;
}

/** "1 record", "3 records". */
export function enRecords(n: number): string {
  return `${n} ${n === 1 ? 'record' : 'records'}`;
}

/**
 * The end of a bulk edit run, in the person's words. A refusal gives its reason once, after the
 * count that names what was not saved, and never says "the record was not saved" a second time.
 * After a run that saved some records, the ones that were not saved stay selected in the list.
 */
export function bulkEditOutcome(t: BulkEditTally, isAr: boolean): BulkEditOutcome {
  const applied = t.saved + t.queued;
  const keepOpen = applied === 0 && t.refused + t.edited > 0;
  const updated = isAr ? `تم تحديث ${arRecords(applied, true)}.` : `Updated ${enRecords(applied)}.`;
  const stillSelected = isAr ? ' بقيت السجلات التي لم تُحدَّث محددة.' : ' The records that were not updated stay selected.';
  // The store has already read the other user's version, so the list shows it; a reload would
  // only clear the selection kept below.
  const editedBy = isAr
    ? `تُخطّي ${arRecords(t.edited)} بسبب تعديل مستخدم آخر؛ تعرض القائمة الآن تعديله.`
    : `${enRecords(t.edited)} ${t.edited === 1 ? 'was' : 'were'} skipped because another user just changed ${t.edited === 1 ? 'it' : 'them'}; the list now shows their change.`;

  if (t.refused > 0) {
    // One reason is shown, the first refusal's; with several, it says whose it is.
    const notSaved = t.refused === 1
      ? (isAr ? `لم يُحفظ ${arRecords(1)}: ${t.reason}` : `1 record was not saved: ${t.reason}`)
      : (isAr ? `لم يُحفظ ${arRecords(t.refused)}؛ سبب أولها: ${t.reason}` : `${enRecords(t.refused)} were not saved; for the first: ${t.reason}`);
    const parts = [applied > 0 ? updated : '', notSaved, t.edited > 0 ? editedBy : ''].filter(Boolean);
    return { applied, keepOpen, toast: { message: parts.join(' ') + (applied > 0 ? stillSelected : ''), tone: 'error' } };
  }

  if (t.edited > 0) {
    // Nothing went through: the modal keeps the values. Applying again writes them over the
    // other user's change (the store has read their version); cancelling shows the change first.
    const message = applied > 0
      ? `${updated} ${editedBy}${stillSelected}`
      : (isAr
        ? 'لم يُحدَّث أي سجل: عدّل مستخدم آخر ما اخترته للتو. القيم باقية هنا: طبّق مرة أخرى لتحل محل تعديله، أو ألغِ لمراجعة تغييراته أولاً (الإلغاء يمسح القيم).'
        : 'No records were updated: another user just changed what you selected. Your values are kept here: apply again to replace their change, or cancel to review it first (cancelling clears your values).');
    return { applied, keepOpen, toast: { message, tone: 'error' } };
  }

  if (t.queued > 0) {
    const message = isAr
      ? (t.saved > 0
        ? `تم تحديث ${arRecords(t.saved, true)}، وينتظر ${arRecords(t.queued)} المزامنة عند توفر الاتصال.`
        : `${t.queued <= 2 ? 'حُفظ' : 'حُفظت'} ${arRecords(t.queued)} على الجهاز، ${t.queued === 1 ? 'وينتظر' : t.queued === 2 ? 'وينتظران' : 'وتنتظر'} المزامنة عند توفر الاتصال.`)
      : (t.saved > 0
        ? `Updated ${enRecords(t.saved)}; ${enRecords(t.queued)} ${t.queued === 1 ? 'is' : 'are'} queued for sync.`
        : `${enRecords(t.queued)} ${t.queued === 1 ? 'is' : 'are'} saved on this device and queued for sync.`);
    return { applied, keepOpen, toast: { message, tone: 'info' } };
  }

  return { applied, keepOpen, toast: null };
}
