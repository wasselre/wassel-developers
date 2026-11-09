/**
 * The shared groundwork's refusals in the person's words (Arabic, English). The database
 * puts a stable code before the colon (migration *_shared_groundwork.sql); every workspace
 * that uses parties, handoffs or the file guard shows them through groundworkError.
 */
type Words = Record<string, [ar: string, en: string]>;

export const GROUNDWORK_ERRORS: Words = {
  sign_in_required: ['سجّل الدخول أولاً.', 'Sign in first.'],
  permission_required: ['ليست لديك صلاحية لهذا الإجراء.', 'You do not have permission for this.'],
  not_found: ['لم يُعثر عليه، أو لا يمكنك رؤيته.', 'Not found, or you cannot see it.'],
  stale_version: ['غيّر شخص آخر هذا السجل للتو. افتحه من جديد ثم أعد المحاولة.', 'Someone else just changed this. Open it again and retry.'],
  invalid_fields: ['البيانات المرسلة غير صحيحة.', 'The details sent are not valid.'],
  unknown_field: ['حقل غير معروف.', 'An unknown field.'],
  invalid_trade: ['البيانات التجارية غير صحيحة.', 'The trade details are not valid.'],
  invalid_kind: ['النوع يجب أن يكون شركة أو فرداً.', 'The kind must be a company or a person.'],
  invalid_status: ['الحالة غير صحيحة.', 'The status is not valid.'],
  name_required: ['أدخل اسماً بالعربية أو بالإنجليزية.', 'Enter an Arabic or English name.'],
  cr_invalid: ['السجل التجاري عشرة أرقام.', 'A commercial registration is 10 digits.'],
  vat_invalid: ['الرقم الضريبي 15 رقماً يبدأ وينتهي بالرقم 3.', 'A VAT number is 15 digits, starting and ending with 3.'],
  phone_invalid: ['رقم الجوال غير صحيح.', 'The phone number is not valid.'],
  party_duplicate_cr: ['يوجد طرف مسجّل بهذا السجل التجاري.', 'A party with this commercial registration already exists.'],
  party_duplicate_vat: ['يوجد طرف مسجّل بهذا الرقم الضريبي.', 'A party with this VAT number already exists.'],
  iban_invalid: ['رقم الآيبان غير صحيح: يبدأ بـ SA ويتبعه 22 رقماً. راجع الأرقام كما في كشف البنك.', 'The IBAN is not valid: SA followed by 22 digits. Check the digits against the bank statement.'],
  bank_fields_required: ['أدخل اسم البنك واسم صاحب الحساب.', 'Enter the bank and the account name.'],
  bank_retired: ['هذا الحساب لم يعد مستخدماً.', 'This account is no longer in use.'],
  four_eyes_required: ['أدخلتَ هذا الحساب بنفسك، فيتحقق منه زميل لديه صلاحية الحسابات البنكية.', 'You entered this account, so a colleague with bank-details permission must verify it.'],
  reason_required: ['اذكر السبب.', 'Give a reason.'],
  file_not_yours: ['أرفق ملفاً رفعته بنفسك أو يمكنك فتحه.', 'Attach a file you uploaded or can already open.'],
  workspace_unknown: ['مساحة العمل غير موجودة.', 'The workspace does not exist.'],
  handoff_type_unknown: ['نوع الإحالة غير معروف.', 'Unknown handoff type.'],
  handoff_invalid: ['بيانات الإحالة غير مكتملة.', 'The handoff is incomplete.'],
  handoff_payload_changed: ['تغيّر المصدر دون نسخة جديدة؛ احفظه ثم أرسله من جديد.', 'The source changed without a new version; save it, then send again.'],
  handoff_closed: ['أُغلقت هذه الإحالة.', 'This handoff is closed.'],
  own_handoff: ['أرسلتَ هذه الإحالة بنفسك، فيجيب عنها زميل في الجهة المستلمة.', 'You sent this handoff, so a colleague on the receiving side answers it.'],
  invalid_direction: ['الاتجاه غير صحيح.', 'The direction is not valid.'],
  receiver_on: ['مساحة العمل المستلمة تعمل، فهي من يجيب عن هذه الإحالة داخل التطبيق.', 'The receiving workspace is on, so it answers this in the app.'],
  evidence_date_invalid: ['اختر تاريخاً لا يتجاوز اليوم ولا يسبق الإحالة بأكثر من سنة.', 'Choose a date no later than today and no more than a year before the handoff.'],
  receiver_off: ['مساحة العمل المستلمة متوقفة، فيُسجَّل ما تم خارج التطبيق مع تاريخه بدلاً من الرد هنا.', 'The receiving workspace is switched off, so record what happened outside the app, with its date, instead of answering here.'],
  evidence_note_required: ['اكتب ما تم الاطلاع عليه.', 'Write down what was seen.'],
  append_only: ['لا يمكن تعديل السجل أو حذفه.', 'The history cannot be edited or removed.'],
};

/** Refusals that carry no code of ours: the database's own limits, and a lost connection. */
const GENERIC: Array<[RegExp, [ar: string, en: string]]> = [
  [/violates check constraint|value too long/i, ['إحدى القيم أطول من المسموح أو غير مقبولة. راجع البيانات ثم أعد الحفظ.', 'One of the values is too long or not allowed. Check the details and save again.']],
  [/duplicate key value/i, ['أضاف شخص آخر الشيء نفسه للتو. حدّث الصفحة وافتحه بدلاً من إضافته مرة أخرى.', 'Someone added the same thing a moment ago. Refresh, then open it instead of adding it again.']],
  [/Failed to fetch|NetworkError when attempting|Load failed|network request failed/i, ['تعذّر الاتصال. تحقّق من الإنترنت ثم أعد المحاولة.', 'Could not connect. Check the connection and try again.']],
  [/Supabase is not configured/i, ['التطبيق غير متصل بقاعدة بياناته. أبلغ المسؤول.', 'The app is not connected to its database. Tell your administrator.']],
];

/** The code before the colon of a database refusal, or '' for anything else. */
export function refusalCode(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? '');
  const head = raw.split(':')[0]?.trim() ?? '';
  return /^[a-z][a-z0-9_]*$/.test(head) ? head : '';
}

/** A refusal in the person's words; an unknown message is shown as it came. */
export function groundworkError(e: unknown, isAr: boolean): string {
  const code = refusalCode(e);
  const known = code ? GROUNDWORK_ERRORS[code] : undefined;
  if (known) return known[isAr ? 0 : 1];
  const raw = e instanceof Error ? e.message : String(e ?? '');
  const generic = GENERIC.find(([pattern]) => pattern.test(raw));
  return generic ? generic[1][isAr ? 0 : 1] : raw;
}
