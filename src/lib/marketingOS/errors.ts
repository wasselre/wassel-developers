/**
 * The marketing database answers with codes such as
 * "MARKETING:PLACEMENT_NOT_IN_CAMPAIGN instagram_story · 2026-11-03 #2". This
 * turns them into a sentence in the reader's language, keeping the detail that
 * says which post. Unknown messages are shown as they came.
 */
const TEXT: Record<string, [ar: string, en: string]> = {
  NAME_REQUIRED: ['اكتب اسم الدفعة.', 'Give the batch a name.'],
  TITLE_REQUIRED: ['اكتب عنوان المحتوى.', 'Give the content a title.'],
  TIME_REQUIRED: ['اكتب وقت نشر صحيحاً (ساعة:دقيقة).', 'Enter a valid posting time (HH:MM).'],
  DATE_RANGE_REQUIRED: ['اختر تاريخ بداية ونهاية صحيحين.', 'Choose a valid start and end date.'],
  RANGE_TOO_LONG: ['الفترة ثلاثة أشهر كحد أقصى.', 'The range can be three months at most.'],
  PURPOSE_INVALID: ['اختر الغرض: عضوي أو مدفوع أو الاثنان.', 'Choose a purpose: organic, paid or both.'],
  CAMPAIGN_REQUIRED: ['المحتوى المدفوع يحتاج حملة — اختر الحملة.', 'Paid content needs a campaign — choose one.'],
  PROJECT_NOT_FOUND: ['المشروع غير موجود.', 'That project no longer exists.'],
  PROJECT_CAMPAIGN_MISMATCH: ['الحملة تابعة لمشروع آخر — اختر مشروعها أو حملة من هذا المشروع.', 'The campaign belongs to another project — choose its project or a campaign of this one.'],
  EMPTY_PLAN: ['لا توجد منشورات في هذه الفترة.', 'There are no posts in this range.'],
  PLAN_TOO_LARGE: ['الدفعة تتسع لـ300 منشور كحد أقصى — قسّمها.', 'A batch holds 300 posts at most — split it.'],
  PLACEMENTS_REQUIRED: ['منشور بلا منصات — اختر منصة واحدة على الأقل.', 'A post has no platforms — choose at least one.'],
  UNKNOWN_PLACEMENT: ['منصة غير معروفة.', 'Unknown platform.'],
  PLACEMENT_NOT_IN_CAMPAIGN: ['منصة لا تسمح بها الحملة.', 'A platform the campaign does not allow.'],
  UNKNOWN_CONTENT_TYPE: ['نوع محتوى غير معروف.', 'Unknown content type.'],
  VIDEO_TYPE_SUGGESTED: ['هذه المنصات للفيديو فقط — اختر نوع «فيديو» ليُطلب من الكاتب فكرة وسكربت.', 'These platforms take video only — choose the Video type so the writer is asked for a hook and script.'],
  WORKFLOW_REQUIRED: ['لا يوجد مسار عمل لهذا النوع في إعدادات التسويق.', 'No workflow applies to this content type in marketing settings.'],
  BATCH_NOT_FOUND: ['الدفعة غير موجودة.', 'That batch no longer exists.'],
  ACCESS_DENIED: ['ليست لديك صلاحية لهذا الإجراء.', 'You do not have permission for this.'],
  STALE_CONTENT: ['تغيّر هذا المحتوى منذ فتحته — أعد التحميل ثم حاول مجدداً.', 'This content changed since you opened it — reload and try again.'],
  TASK_CLOSED_OR_BLOCKED: ['هذه المهمة أُغلقت أو أُوقفت — أعد التحميل.', 'This task is already closed or blocked — reload.'],
};

/** The sentence for a code, or null when the code is not one of ours. */
export function marketingCodeText(code: string, ar: boolean): string | null {
  const t = TEXT[code];
  return t ? t[ar ? 0 : 1] : null;
}

/** A readable, translated message for an error thrown by a marketing RPC. */
export function marketingErrorText(error: unknown, ar: boolean): string {
  const raw = error instanceof Error ? error.message : String(error);
  const m = /MARKETING:([A-Z_]+)\s*([\s\S]*)$/.exec(raw);
  const text = m ? marketingCodeText(m[1]!, ar) : null;
  if (!m || !text) return raw;
  const detail = m[2]!.replace(/^·\s*/, '').trim();
  return detail ? `${text} (${detail})` : text;
}
