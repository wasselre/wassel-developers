/**
 * The words for every state, kind and warning HR shows, in Arabic and English. A code with no
 * entry is shown as it came, so nothing is hidden or reworded into something it is not.
 */
export type Words = Record<string, [ar: string, en: string]>;

export function word(words: Words, code: string | null | undefined, isAr: boolean): string {
  if (!code) return '';
  const w = words[code];
  return w ? w[isAr ? 0 : 1] : code;
}

export const EMPLOYEE_STATUS: Words = {
  joining: ['قيد الانضمام', 'Joining'], active: ['على رأس العمل', 'Working'], leaving: ['قيد المغادرة', 'Leaving'], left: ['غادر', 'Left'],
};
export const CASE_KIND: Words = { joining: ['انضمام', 'Joining'], leaving: ['مغادرة', 'Leaving'], change: ['تغيير شروط أو جهة العمل', 'Change of terms or employer'] };
export const CASE_STATUS: Words = { open: ['مفتوحة', 'Open'], done: ['مكتملة', 'Done'], cancelled: ['ملغاة', 'Cancelled'] };
export const CASE_REASON: Words = {
  resignation: ['استقالة', 'Resignation'], termination: ['إنهاء من صاحب العمل', 'Ended by the employer'], end_of_contract: ['انتهاء العقد', 'End of contract'],
  retirement: ['تقاعد', 'Retirement'], other: ['أخرى', 'Other'], terms_change: ['تغيير جوهري في الشروط', 'Material change of terms'],
  employer_change: ['تغيير جهة العمل', 'Change of employer'],
};
export const TASK_STATUS: Words = { open: ['مفتوح', 'Open'], done: ['تم', 'Done'], not_needed: ['غير مطلوب', 'Not needed'] };
export const TASK_LINK: Words = {
  access: ['ينتظر الفريق والصلاحيات', 'Waits for Team & Access'], legal: ['ينتظر الشؤون القانونية', 'Waits for Legal'],
  final_pay: ['ينتظر استلام حزمة الرواتب', 'Waits for the pay pack receipt'],
};
export const JOB_STATUS: Words = {
  draft: ['مسودة', 'Draft'], submitted: ['بانتظار اعتماد الموارد البشرية', 'Waiting for HR'], approved: ['معتمدة', 'Approved'],
  rejected: ['أُعيدت', 'Sent back'], closed: ['مغلقة', 'Closed'],
};
export const LEAVE_STATUS: Words = {
  requested: ['بانتظار الاعتماد', 'Waiting for approval'], approved: ['معتمدة، بانتظار مراجعة الموارد البشرية', 'Approved, HR to check'],
  validated: ['معتمدة ومراجعة', 'Approved and checked'], rejected: ['مرفوضة', 'Refused'], cancelled: ['ملغاة', 'Cancelled'],
};
export const LEAVE_CATEGORY: Words = { annual: ['إجازة سنوية', 'Annual leave'], other: ['إجازة أخرى (تراجعها الموارد البشرية)', 'Other leave (HR checks it)'] };
export const PAY: Words = {
  full: ['بأجر كامل', 'Full pay'], three_quarters: ['بثلاثة أرباع الأجر', 'Three-quarter pay'], none: ['بدون أجر', 'Unpaid'],
  conditional: ['حسب مراجعة الموارد البشرية', 'As HR decides'], tiered: ['حسب الشرائح', 'By tiers'],
};
export const COUNTING: Words = { calendar: ['أيام تقويمية', 'Calendar days'], working: ['أيام عمل', 'Working days'] };
export const LEAVE_WARNINGS: Words = {
  longer_than_policy: ['أطول من المدة في السياسة.', 'Longer than the policy\'s length.'],
  notice_short: ['طُلبت قبل أقل من المهلة المطلوبة.', 'Asked with less notice than required.'],
  outside_event_window: ['تبدأ خارج المدة المسموح بها بعد المناسبة.', 'Starts outside the days allowed after the event.'],
  early_start: ['تبدأ قبل الموعد المتوقع بأكثر من أربعة أسابيع.', 'Starts more than four weeks before the due date.'],
  contract_suspended: ['أكثر من 20 يوماً: يتوقف العقد ما لم يُتفق على غير ذلك.', 'Beyond 20 days the contract is suspended unless agreed otherwise.'],
  proof_needed: ['يثبت الموظف مرضه بتقرير طبي.', 'The employee proves the illness with a medical note.'],
  balance_short: ['أكثر من الرصيد المتاح.', 'More than the balance available.'],
  sick_beyond_tiers: ['تتجاوز 120 يوماً في سنة المرض.', 'Goes beyond 120 days in the sick year.'],
};
export const TIME_KIND: Words = { work: ['عمل', 'Work'], overtime: ['عمل إضافي', 'Overtime'] };
export const TIME_STATUS: Words = { recorded: ['بانتظار الاعتماد', 'Waiting for approval'], approved: ['معتمد', 'Approved'], rejected: ['مرفوض', 'Refused'] };
export const CORRECTION_STATUS: Words = {
  requested: ['بانتظار القرار', 'Waiting'], approved: ['معتمد', 'Approved'], rejected: ['مرفوض', 'Refused'], withdrawn: ['مسحوب', 'Withdrawn'],
};
export const COVER_STATUS: Words = {
  needed: ['يحتاج تغطية', 'Cover needed'], accepted: ['التغطية مؤكدة', 'Cover in place'], replacement_needed: ['يحتاج بديلاً', 'Replacement needed'],
};
export const PACK_STATUS: Words = {
  frozen: ['مجمّدة، بانتظار الاستلام', 'Frozen, waiting for receipt'], superseded: ['حلّت محلها مراجعة أحدث', 'Replaced by a newer revision'],
  accepted: ['استُلمت وقُبلت', 'Received and accepted'], rejected: ['استُلمت ورُفضت', 'Received and rejected'],
};
export const PACK_KIND: Words = { regular: ['الحزمة الشهرية', 'Monthly pack'], adjustment: ['تسوية مرتبطة', 'Linked adjustment'] };
export const FILE_KIND: Words = {
  document: ['مستند', 'Document'], identity: ['هوية أو إقامة', 'ID or iqama'], contract: ['عقد', 'Contract'], health: ['مستند صحي', 'Health document'],
  evidence: ['إثبات', 'Evidence'], leave: ['مستند إجازة', 'Leave paper'], pack: ['حزمة رواتب', 'Pay pack'],
};
export const ID_TYPE: Words = { national_id: ['هوية وطنية', 'National ID'], iqama: ['إقامة', 'Iqama'], passport: ['جواز سفر', 'Passport'] };
export const ACCESS_ACTION: Words = { grant: ['إنشاء حساب دخول', 'Create a sign-in'], remove: ['إيقاف حساب الدخول', 'Remove the sign-in'] };
export const REVIEW_OUTCOME: Words = {
  cleared: ['أجازتها الشؤون القانونية', 'Cleared by Legal'], cleared_with_conditions: ['أُجيزت بشروط', 'Cleared with conditions'],
  changes_required: ['مطلوب تعديلها', 'Changes required'], manual_evidence: ['سُجّلت موافقة خارج التطبيق', 'Approval recorded from outside the app'],
  done: ['تم', 'Done'],
};
export const WORKSPACE_NAMES: Words = {
  sales: ['المبيعات', 'Sales'], marketing: ['التسويق', 'Marketing'], inventory: ['المشاريع والمخزون', 'Projects & inventory'], technical: ['التقنية', 'Technical'],
  property: ['إدارة الأملاك', 'Property management'], procurement: ['المشتريات', 'Procurement'], finance: ['المالية', 'Finance'],
  legal: ['الشؤون القانونية', 'Legal'], hr: ['الموارد البشرية', 'HR'], website: ['الموقع', 'Website'],
};
export const HISTORY_ACTION: Words = {
  created: ['أُنشئ', 'Created'], edited: ['عُدّل', 'Edited'], sensitive_changed: ['تغيّرت البيانات الحساسة', 'Sensitive details changed'],
  file_added: ['أُرفق ملف', 'File attached'], file_removed: ['أُزيل ملف', 'File removed'], opened: ['فُتحت', 'Opened'],
  task_done: ['أُنجز بند', 'Item done'], task_not_needed: ['بند غير مطلوب', 'Item not needed'], task_reopened: ['أُعيد فتح بند', 'Item reopened'],
  task_assigned: ['أُسند بند', 'Item assigned'], task_added: ['أُضيف بند', 'Item added'], access_requested: ['طُلبت صلاحية دخول', 'Sign-in requested'],
  terms_added: ['أُضيفت الشروط', 'Terms added'], terms_review_sent: ['أُرسلت الشروط للشؤون القانونية', 'Terms sent to Legal'],
  request_withdrawn: ['سُحب طلب', 'Request withdrawn'], completed: ['اكتملت', 'Completed'], cancelled: ['أُلغيت', 'Cancelled'],
  requested: ['طُلبت', 'Requested'], approved: ['اعتُمدت', 'Approved'], validated: ['رُوجعت', 'Checked'], rejected: ['رُفضت', 'Refused'],
  adjusted: ['عُدّل الرصيد', 'Balance adjusted'], recorded: ['سُجّل', 'Recorded'], correction_requested: ['طُلب تصحيح', 'Correction asked'],
  correction_approve: ['اعتُمد التصحيح', 'Correction approved'], correction_reject: ['رُفض التصحيح', 'Correction refused'],
  correction_withdraw: ['سُحب التصحيح', 'Correction withdrawn'], frozen: ['جُمّدت', 'Frozen'], exported: ['صُدّرت', 'Exported'],
  receipt_accepted: ['استُلمت وقُبلت', 'Received and accepted'], receipt_rejected: ['استُلمت ورُفضت', 'Received and rejected'],
  submitted: ['أُرسلت للاعتماد', 'Submitted'], closed: ['أُغلقت', 'Closed'], ended: ['انتهى', 'Ended'],
  access_done: ['تمت الصلاحية', 'Access done'], access_refused: ['رُفضت الصلاحية', 'Access refused'], policy_changed: ['تغيّرت السياسة', 'Policy changed'],
  settings_saved: ['حُفظت الإعدادات', 'Settings saved'], switched_on: ['شُغّلت مساحة العمل', 'Workspace switched on'], switched_off: ['أُوقفت مساحة العمل', 'Workspace switched off'],
  cover_accepted: ['تأكدت التغطية', 'Cover confirmed'], cover_replacement_needed: ['يحتاج بديلاً', 'Replacement needed'],
};
export const FIELD_NAMES: Words = {
  employee_number: ['رقم الموظف', 'Employee number'], name_ar: ['الاسم بالعربية', 'Arabic name'], name_en: ['الاسم بالإنجليزية', 'English name'],
  employer: ['جهة العمل', 'Employer'], job_title: ['المسمى', 'Job title'], department: ['القسم', 'Department'], email: ['البريد', 'Email'], phone: ['الجوال', 'Mobile'],
  manager_id: ['المدير المباشر', 'Line manager'], user_id: ['حساب الدخول', 'Sign-in'], service_start: ['بداية الخدمة', 'Service start'], notes: ['ملاحظات', 'Notes'],
  basic_salary: ['الراتب الأساسي', 'Basic salary'], allowances: ['البدلات', 'Allowances'], bank_name: ['البنك', 'Bank'], iban: ['الآيبان', 'IBAN'],
  id_type: ['نوع الهوية', 'ID type'], id_number: ['رقم الهوية', 'ID number'], id_expiry: ['انتهاء الهوية', 'ID expiry'], nationality: ['الجنسية', 'Nationality'],
};
