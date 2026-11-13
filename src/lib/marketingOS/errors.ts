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
  NO_COMMON_FORMAT: ['هذه المواضع لا تشترك في صيغة واحدة — قسّمها على منشورين.', 'These placements share no format — split them into two posts.'],
  FORMAT_REQUIRED: ['اختر صيغة المنشور.', 'Choose the post format.'],
  FORMAT_NOT_ALLOWED: ['هذه الصيغة لا تناسب كل المواضع المختارة.', 'This format does not suit every chosen placement.'],
  SLIDES_REQUIRED: ['حدد عدد شرائح الكاروسيل ضمن الحد المسموح.', 'Set the carousel slide count within the limit.'],
  FILE_KIND_NOT_FORMAT: ['نوع الملف لا يطابق صيغة المنشور.', 'The file type does not match the post format.'],
  TOO_MANY_FILES: ['ملفات أكثر من المطلوب لهذا الشكل.', 'More files than this shape needs.'],
  SIZES_MISSING: ['ملفات نهائية ناقصة.', 'Final files are missing.'],
  SIZE_NOT_REQUIRED: ['مقاس الملف لا يناسب أي موضع مختار.', 'This file size fits none of the chosen placements.'],
  SIZES_NOT_REQUIRED: ['ملفات لا تناسب أي موضع مختار.', 'Files that fit none of the chosen placements.'],
  SIZE_UNKNOWN: ['تعذّرت قراءة أبعاد الملف — ارفع ملفاً آخر.', 'The file dimensions could not be read — upload another file.'],
  PLACEMENT_REQUIRED: ['اختر الموضع الذي يُنشر فيه.', 'Choose which placement to publish to.'],
  PLATFORM_NOT_PLANNED: ['هذا المحتوى غير مخطط لهذه المنصة.', 'This content is not planned for this platform.'],
  PLACEMENT_NOT_PLANNED: ['هذا الموضع غير مخطط لهذا المحتوى.', 'This placement is not planned for this content.'],
  NO_FILE_FOR_PLACEMENT: ['لا يوجد ملف معتمد بمقاس هذا الموضع.', 'No approved file has the shape this placement needs.'],
  WORKFLOW_REQUIRED: ['لا يوجد مسار عمل لهذا النوع في إعدادات التسويق.', 'No workflow applies to this content type in marketing settings.'],
  BATCH_NOT_FOUND: ['الدفعة غير موجودة.', 'That batch no longer exists.'],
  ACCESS_DENIED: ['ليست لديك صلاحية لهذا الإجراء.', 'You do not have permission for this.'],
  STALE_CONTENT: ['تغيّر هذا المحتوى منذ فتحته — أعد التحميل ثم حاول مجدداً.', 'This content changed since you opened it — reload and try again.'],
  TASK_CLOSED_OR_BLOCKED: ['هذه المهمة أُغلقت أو أُوقفت — أعد التحميل.', 'This task is already closed or blocked — reload.'],
  // Releasing approved work (scheduling, the publishing queue, ads at Meta).
  FACTS_CHANGED: ['تغيّرت حقائق المشروع بعد اعتماد هذا العمل. أكّد في صفحته أنه ما زال صحيحًا، أو افتح له تعديلًا.', 'The project’s facts changed after this was approved. On its page, confirm it still holds or open a revision.'],
  EXECUTION_IN_PROGRESS: ['يُرسل هذا المنشور الآن إلى المنصة. انتظر النتيجة ثم حاول مجددًا.', 'This post is being handed to the platform right now. Wait for the outcome, then try again.'],
  ALREADY_SUBMITTED: ['سُلّم هذا المنشور للمنصة بالفعل. ألغِ جدولته من صفحة النشر قبل تغييره.', 'This post is already with the platform. Cancel its schedule on Publishing before changing it.'],
  FUTURE_DATE_REQUIRED: ['اختر موعدًا قادمًا، بعد دقيقتين على الأقل.', 'Choose a time in the future, at least two minutes ahead.'],
  SCHEDULE_AT_LEAST_TWO_MINUTES_AHEAD: ['اختر موعدًا بعد دقيقتين على الأقل.', 'Choose a time at least two minutes ahead.'],
  FINAL_APPROVAL_REQUIRED: ['يحتاج هذا العمل اعتمادًا نهائيًا قبل نشره.', 'This work needs its final approval before it goes out.'],
  CAPTION_CONFIRMATION_REQUIRED: ['أكّد التعليق المعتمد قبل الجدولة.', 'Confirm the approved caption before scheduling.'],
  FINAL_FILES_REQUIRED: ['ارفع الملفات النهائية أولًا.', 'Upload the final files first.'],
  INVALID_ACCOUNT: ['حساب النشر غير متصل أو تغيّر. أعد ربطه ثم حاول مجددًا.', 'The publishing account is not connected or has changed. Reconnect it, then try again.'],
  OPEN_REVISION_REQUIRED: ['افتح تعديلًا جديدًا قبل تغيير عمل معتمد.', 'Open a new revision before changing approved work.'],
  REVISION_ALREADY_OPEN: ['هناك تعديل مفتوح لهذا العمل بالفعل.', 'A revision is already open for this work.'],
  REVISION_REASON_REQUIRED: ['اكتب سبب التعديل.', 'Say why it needs a revision.'],
  CANCEL_SCHEDULE_BEFORE_REVISION: ['ألغِ جدولة المنشور من صفحة النشر قبل فتح تعديل.', 'Cancel the post’s schedule on Publishing before opening a revision.'],
  CHANGE_UNRESOLVED: ['تغيير سابق على هذا الإعلان ما زال ينتظر تأكيد ميتا. افحصه قبل طلب تغيير آخر.', 'An earlier change to this ad is still waiting for Meta’s confirmation. Check it before asking for another.'],
};

/** The sentence for a code, or null when the code is not one of ours. */
export function marketingCodeText(code: string, ar: boolean): string | null {
  const t = TEXT[code];
  return t ? t[ar ? 0 : 1] : null;
}

/** An Arabic count with its noun: 1 واحدة, 2 dual, 3–10 plural, 11+ singular. */
function arabicCount(n: number, one: string, two: string, plural: string): string {
  if (n === 1) return `${one} واحدة`;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${n} ${plural}`;
  return `${n} ${one}`;
}

/** "Published 2 hours 5 minutes late …" from the queue's language-neutral note (INSTAGRAM:PUBLISHED_LATE <minutes>). */
export function publishedLateText(minutes: number, ar: boolean): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  const said = ar
    ? [h ? arabicCount(h, 'ساعة', 'ساعتين', 'ساعات') : '', m ? arabicCount(m, 'دقيقة', 'دقيقتين', 'دقائق') : ''].filter(Boolean).join(' و')
    : [h ? `${h} hour${h === 1 ? '' : 's'}` : '', m ? `${m} minute${m === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ');
  return ar ? `نُشر متأخرًا ${said} لأن فحص النشر تأخر.` : `Published ${said} late, because the publishing check ran late.`;
}

/** A readable, translated message for an error thrown by a marketing RPC. */
export function marketingErrorText(error: unknown, ar: boolean): string {
  const raw = error instanceof Error ? error.message : String(error);
  const late = /^INSTAGRAM:PUBLISHED_LATE (\d+)$/.exec(raw.trim());
  if (late) return publishedLateText(Number(late[1]), ar);
  const m = /(?:MARKETING|INSTAGRAM):([A-Z_]+)\s*([\s\S]*)$/.exec(raw);
  const text = m ? marketingCodeText(m[1]!, ar) : null;
  if (!m || !text) return raw;
  const detail = m[2]!.replace(/^·\s*/, '').trim();
  return detail ? `${text} (${detail})` : text;
}
