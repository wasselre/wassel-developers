/**
 * HR's refusals in the person's words. The database puts a stable code before the colon
 * (migrations *_hr_workspace.sql, *_hr_functions.sql); a code HR does not word here is worded by
 * the shared groundwork (handoffs, files, generic database limits), and anything else is shown
 * as it came.
 */
import { groundworkError, refusalCode } from '@/lib/parties/errors';

type Words = Record<string, [ar: string, en: string]>;

export const HR_ERRORS: Words = {
  hr_off: ['مساحة الموارد البشرية متوقفة، فلم يُحفظ هذا التغيير. يشغّلها من يملك إعداداتها؛ القراءة متاحة.', 'HR is switched off, so this change was not saved. Whoever holds its settings can switch it on; you can still read.'],
  cover_not_reached: ['اختر من يغطي من بين من تخطط لتغطيتهم.', 'Pick the cover among the people you plan cover for.'],
  version_conflict: ['غيّر شخص آخر هذا للتو. حدّث الصفحة ثم أعد المحاولة.', 'Someone else just changed this. Refresh, then try again.'],
  invalid_field: ['إحدى القيم غير صحيحة. راجع البيانات.', 'One of the values is not valid. Check the details.'],
  invalid_action: ['إجراء غير معروف.', 'An unknown action.'],
  name_required: ['أدخل الاسم بالعربية أو بالإنجليزية.', 'Enter the name in Arabic or English.'],
  employee_number_taken: ['رقم الموظف هذا لموظف آخر. استخدم رقماً آخر، أو افتح ذلك الموظف من «الموظفون».', 'This employee number belongs to another employee. Use another number, or open that employee in People.'],
  login_taken: ['حساب الدخول هذا مربوط بموظف آخر. افصله عنه أولاً أو اختر حساباً آخر.', 'This sign-in is linked to another employee. Unlink it there first, or pick another.'],
  manager_invalid: ['اختر مديراً مباشراً من الموظفين، لا يكون أحد من يديرهم هذا الموظف.', 'Pick a line manager among the employees, never one of the people this employee manages.'],
  iban_invalid: ['رقم الآيبان غير صحيح: SA ويتبعه 22 رقماً.', 'The IBAN is not valid: SA followed by 22 digits.'],
  file_not_restricted: ['ارفع هذا الملف من شاشة الموارد البشرية ليُحفظ لأشخاص محددين فقط.', 'Upload this file from HR so it is kept for named people only.'],
  job_not_approved: ['اختر وظيفة اعتمدتها الموارد البشرية.', 'Pick a job HR has approved.'],
  job_full: ['كل الأماكن في هذه الوظيفة مشغولة. اقترح وظيفة أخرى للمكان الجديد.', 'Every place in this job is taken. Propose another job for the new place.'],
  job_in_use: ['توجد قائمة انضمام مفتوحة لهذه الوظيفة. أكملها أو ألغِها أولاً.', 'A joining checklist is open for this job. Complete or cancel it first.'],
  own_job: ['اقترحتَ هذه الوظيفة بنفسك، فيعتمدها زميل آخر.', 'You proposed this job, so a colleague decides it.'],
  status_invalid: ['لا يمكن هذا الإجراء في حالته الحالية. حدّث الصفحة لترى أين وصل.', 'This cannot be done in its current state. Refresh to see where it stands.'],
  case_open: ['لدى هذا الموظف قائمة مفتوحة من النوع نفسه.', 'This person already has an open checklist of this kind.'],
  case_closed: ['أُغلقت هذه القائمة. افتح قائمة جديدة إن بقي شيء.', 'This checklist is closed. Open a new one if something is left.'],
  owner_cannot_see: ['هذا الشخص لا يرى بنود الموارد البشرية. أعطه دوراً في الموارد البشرية يفتح «شؤوني»، أو اختر غيره.', 'This person cannot see HR items. Give them a role in HR that opens My HR, or pick someone else.'],
  task_linked: ['يكتمل هذا البند بالرد الذي ينتظره، لا يدوياً.', 'This item is done by the answer it waits for, not by hand.'],
  task_required: ['البند المطلوب يُنجز ولا يُتخطى.', 'A required item is done, not skipped.'],
  tasks_open: ['لم تكتمل كل البنود المطلوبة بعد.', 'Not every required item is done yet.'],
  evidence_required: ['أرفق المستند الذي يثبت الإنجاز.', 'Attach the paper that shows it is done.'],
  evidence_by_self: ['سجّلتَ الإثبات بنفسك، فيكمل القائمة زميل آخر.', 'You recorded the evidence, so a colleague completes this checklist.'],
  terms_not_found: ['أضف الشروط إلى هذه القائمة أولاً.', 'Add the terms to this checklist first.'],
  terms_outdated: ['أرسل أحدث نسخة من الشروط.', 'Send the newest version of the terms.'],
  employee_not_active: ['هذا لمن بدأ العمل ولم يغادر.', 'This is for people who have started and not left.'],
  leave_type_unknown: ['نوع الإجازة غير معروف أو موقوف. اختر نوعاً آخر، أو اطلب من الموارد البشرية تشغيله في سياسة الإجازات.', 'This leave type is unknown or switched off. Pick another type, or ask HR to switch it on in the leave policy.'],
  event_date_required: ['هذه الإجازة تُحسب من تاريخ المناسبة؛ أدخله.', 'This leave counts from the date of the event; enter it.'],
  dates_invalid: ['التواريخ غير صحيحة: آخر يوم في أول يوم أو بعده، وخلال سنة.', 'The dates are not valid: the last day is on or after the first, within a year.'],
  leave_no_days: ['كل الأيام في هذه التواريخ أيام راحة أو عطل.', 'Every day in these dates is a rest day or a holiday.'],
  leave_too_long: ['هذه الإجازة أطول من حدّها في السياسة.', 'This leave is longer than the policy allows.'],
  leave_not_eligible: ['لم تكتمل مدة الخدمة المطلوبة لهذه الإجازة.', 'The service this leave needs is not complete yet.'],
  leave_once_taken: ['هذه الإجازة تُعطى مرة واحدة وقد أُخذت.', 'This leave is given once and has been taken.'],
  leave_overlaps: ['توجد إجازة أخرى في بعض هذه الأيام.', 'Another leave covers some of these days.'],
  balance_short: ['الرصيد في هذه السنة لا يكفي.', 'The balance left this leave year is not enough.'],
  own_request: ['لا تعتمد طلبك بنفسك؛ يقرّره زميل آخر.', 'You do not decide your own request; a colleague does.'],
  time_future: ['يُسجَّل الوقت لليوم أو ليوم سابق.', 'Time is recorded for today or an earlier day.'],
  time_exists: ['هذا اليوم مسجّل؛ اطلب تصحيحه.', 'This day is recorded; ask for a correction.'],
  correction_open: ['يوجد طلب تصحيح لهذا اليوم بانتظار القرار.', 'A correction of this day is waiting for a decision.'],
  period_future: ['يُجمَّد الشهر بعد أن يبدأ.', 'A month is frozen once it has begun.'],
  export_missing: ['ليس للحزمة ملف تصدير بعد. ابنِ التصدير أولاً.', 'The pack has no export yet. Build the export first.'],
  reference_required: ['أدخل مرجع الرواتب.', 'Enter the payroll reference.'],
  four_eyes_required: ['جمّدتَ هذه الحزمة بنفسك، فيسجّل استلامها زميل آخر.', 'You froze this pack, so a colleague records its receipt.'],
};

/** A refusal in the person's words, HR's first, then the shared groundwork's. */
export function hrError(e: unknown, isAr: boolean): string {
  const known = HR_ERRORS[refusalCode(e)];
  return known ? known[isAr ? 0 : 1] : groundworkError(e, isAr);
}
