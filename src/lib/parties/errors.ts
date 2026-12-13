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
  four_eyes_required: ['أضفتَ هذا الطرف أو غيّرتَ بياناته أو أدخلتَ هذا الحساب بنفسك، فيتحقق منه زميل لديه صلاحية الحسابات البنكية.', 'You added or changed this party, or entered this account yourself, so a colleague with bank-details permission must verify it.'],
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
  receiver_off: ['مساحة العمل المستلمة متوقفة أو لم تُجهَّز بعد، فلا يُرد على هذه الإحالة هنا؛ يُسجَّل ما تم خارج التطبيق مع تاريخه بدلاً من ذلك.', 'The receiving workspace is switched off or not set up yet, so this handoff cannot be answered here; what happened outside the app is recorded with its date instead.'],
  evidence_by_sender: ['أرسلتَ هذه الإحالة بنفسك، فيسجّل الإثبات زميل آخر لديه الصلاحية.', 'You sent this handoff, so another colleague with the permission records the evidence.'],
  evidence_note_required: ['اكتب ما تم الاطلاع عليه.', 'Write down what was seen.'],
  append_only: ['لا يمكن تعديل السجل أو حذفه.', 'The history cannot be edited or removed.'],
};

/** Refusals that carry no code of ours: the database's own limits and permission checks, and a lost connection. */
const GENERIC: Array<[RegExp, [ar: string, en: string]]> = [
  [/^Permission required|permission denied|row-level security|access denied|membership required/i, ['ليست لديك صلاحية لهذا الإجراء.', 'You do not have permission for this.']],
  [/^Active account required/i, ['حسابك غير مفعّل، فلا يمكنك الحفظ. أبلغ المسؤول.', 'Your account is not active, so you cannot save. Tell your administrator.']],
  [/violates check constraint|value too long/i, ['إحدى القيم أطول من المسموح أو غير مقبولة. راجع البيانات ثم أعد الحفظ.', 'One of the values is too long or not allowed. Check the details and save again.']],
  [/duplicate key value/i, ['يوجد مثله مسبقاً. حدّث الصفحة وافتحه بدلاً من إضافته مرة أخرى.', 'One already exists. Refresh, then open it instead of adding it again.']],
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

const SAVE_PAUSED: [ar: string, en: string] = ['توقّف الحفظ بعد تكرار التعارض. حدّث الصفحة للمتابعة.', 'Saving paused after repeated conflicts. Reload the page to continue.'];

/** The app's own stops on a record save (src/stores/appStore.ts) and the breaker, worded. */
const SAVE_STOPS: Array<[RegExp, [ar: string, en: string]]> = [
  [/^A required update is loading/i, ['يُحمَّل تحديث مطلوب للتطبيق. حدّث الصفحة للمتابعة؛ تعديلاتك باقية في النموذج.', 'A required update of the app is loading. Reload to continue; your changes are kept in the form.']],
  [/still loading/i, ['البيانات التي يعتمد عليها هذا الحفظ ما زالت تُحمَّل. أعد المحاولة بعد لحظة.', 'The data this save depends on is still loading. Try again in a moment.']],
  [/conflict_storm_blocked|save paused after repeated|blocked after repeated/i, SAVE_PAUSED],
];

/** The sales rules' own refusals (app_private.sales_save) that a record form can meet, worded. */
const SALES_RULES: Array<[RegExp, [ar: string, en: string]]> = [
  [/^Say why this client is retired/i, ['اكتب سبب تقاعد العميل.', 'Write why this client is retired.']],
  [/^The reason is too long/i, ['السبب أطول من 500 حرف. اختصره ثم أعد المحاولة.', 'The reason is longer than 500 letters. Shorten it and try again.']],
  [/^The return day must be after today|^Choose a valid day for the return/i, ['اختر تاريخ رجوع بعد اليوم.', 'Choose a return day after today.']],
  [/^This phone already belongs to a client/i, ['هذا الرقم مسجّل لعميل موجود؛ افتح سجله، أو اطلب من مسؤوله أو المدير إن لم تستطع فتحه.', "This phone already belongs to a client; open that record, or ask its owner or a manager if you can't."]],
  [/^Choose an active sales employee/i, ['اختر موظف مبيعات نشطاً ليكون المسؤول.', 'Choose an active sales employee as the owner.']],
  [/^Look the number up again/i, ['أعد كتابة الرقم ثم سجّل الزيارة.', 'Type the number again, then log the visit.']],
  [/already recorded for that day/i, ['زيارة هذا العميل لهذا المشروع مسجّلة في ذلك اليوم.', "This client's visit to this project is already recorded for that day."]],
  [/^Choose the project that was visited/i, ['اختر المشروع الذي تمت زيارته.', 'Choose the project that was visited.']],
  [/^Choose the time of the visit/i, ['اختر وقت الزيارة، خلال آخر 31 يوماً.', 'Choose the time of the visit, within the last 31 days.']],
  [/^Choose the result of the visit/i, ['اختر نتيجة الزيارة من القائمة.', 'Choose the result of the visit from the list.']],
  [/^Choose the units that were visited/i, ['اختر الوحدات التي تمت زيارتها.', 'Choose the units that were visited.']],
  [/^Choose the appointment project/i, ['اختر مشروع الموعد.', "Choose the appointment's project."]],
  [/^Choose the appointment client/i, ['اختر عميل الموعد.', "Choose the appointment's client."]],
  [/^Choose the appointment date and time/i, ['اختر تاريخ الموعد ووقته.', "Choose the appointment's date and time."]],
  [/^Choose the manual client initial action/i, ['اختر الإجراء الأول للعميل.', "Choose the client's first action."]],
];

/**
 * A linked record created on the person's behalf (a new client from a typed phone): the form
 * found no client with that phone among the clients it has loaded, so the one that exists is,
 * most likely, not in this person's list (or not loaded yet).
 */
const LINKED_RULES: Array<[RegExp, [ar: string, en: string]]> = [
  [/^This phone already belongs to a client/i, ['هذا الرقم مسجّل لعميل ليس في قائمتك؛ اطلب من مسؤوله أو المدير.', 'This phone belongs to a client who is not in your list; ask their owner or a manager.']],
];

const EDITED_ELSEWHERE: [ar: string, en: string] = [
  'تم تعديل هذا السجل من مستخدم آخر — حدّث الصفحة لمشاهدة التغييرات قبل الحفظ.',
  'This record was just edited by another user — reload to see their changes before re-saving.',
];
const LINKED_EDITED_ELSEWHERE: [ar: string, en: string] = [
  'تم تعديل سجل مرتبط من مستخدم آخر — حدّث الصفحة قبل الحفظ.',
  'A linked record was just edited by another user — reload before saving.',
];

type SaveFailure = { kind?: string; message?: string };
type SaveReason =
  /** A sentence of its own, with no subject before it (another user's edit, saving paused). */
  | { whole: [ar: string, en: string] }
  /** Our own words for why. */
  | { known: [ar: string, en: string] }
  /** A rule's own sentence that has no words yet (may be empty). */
  | { sentence: string };

/** Why a record save did not go through, read once for both wordings below. */
function saveReason(result: SaveFailure, linked: boolean): SaveReason {
  const raw = (result.message ?? '').trim();
  const code = refusalCode(new Error(raw));
  if (result.kind === 'version_mismatch' || code === 'version_mismatch') {
    return { whole: linked ? LINKED_EDITED_ELSEWHERE : EDITED_ELSEWHERE };
  }
  if (result.kind === 'wedged' || result.kind === 'storm_blocked') return { whole: SAVE_PAUSED };
  const lists = linked ? [LINKED_RULES, SAVE_STOPS, GENERIC, SALES_RULES] : [SAVE_STOPS, GENERIC, SALES_RULES];
  const known = (code ? GROUNDWORK_ERRORS[code] : undefined)
    ?? lists.map((list) => list.find(([pattern]) => pattern.test(raw))).find(Boolean)?.[1];
  if (known) return { known };
  // A rule's own sentence: kept (without a code of ours that has no words yet).
  return { sentence: code ? raw.slice(raw.indexOf(':') + 1).trim() : raw };
}

/** A rule's own sentence, isolated so it reads correctly inside an Arabic line. */
const isolated = (sentence: string) => (sentence ? `⁨${sentence}⁩` : '');

/**
 * What a record save that did not go through tells the person, on every screen that saves
 * records. Only a version conflict speaks of another user's edit; a save the database refused
 * says why, in the person's language; a reason that has no words yet (a rule's own sentence)
 * is shown as it came, inside a sentence in the person's language.
 */
export function saveConflictText(result: SaveFailure, isAr: boolean, linked = false): string {
  const why = saveReason(result, linked);
  if ('whole' in why) return why.whole[isAr ? 0 : 1];
  const subject = linked ? ['لم يُحفظ سجل مرتبط', 'A linked record was not saved'] : ['لم يُحفظ السجل', 'The record was not saved'];
  if ('known' in why) return isAr ? `${subject[0]}: ${why.known[0]}` : `${subject[1]}: ${why.known[1]}`;
  const reason = isolated(why.sentence);
  return isAr
    ? `${subject[0]}؛ رفضه النظام.${reason ? ` السبب: ${reason}` : ''}`
    : `${subject[1]}: the system refused it.${reason ? ` Reason: ${reason}` : ''}`;
}

/**
 * Why a record save did not go through, without a subject of its own: for a line that already
 * names what was not saved, such as bulk edit's "3 records were not saved: …". `linked` is a
 * linked record the form created on the person's behalf (a new client from a typed phone).
 */
export function saveRefusalReason(result: SaveFailure, isAr: boolean, linked = false): string {
  const why = saveReason(result, linked);
  if ('whole' in why) return why.whole[isAr ? 0 : 1];
  if ('known' in why) return why.known[isAr ? 0 : 1];
  const reason = isolated(why.sentence);
  return isAr
    ? `رفض النظام الحفظ.${reason ? ` السبب: ${reason}` : ''}`
    : `The system refused the save.${reason ? ` Reason: ${reason}` : ''}`;
}
