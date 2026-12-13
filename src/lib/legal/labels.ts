/**
 * Every state, kind and refusal the Legal screens show, in Arabic and English. A refusal the
 * database raises carries its code before the colon (migrations *_legal_*.sql); a code with no
 * words here falls back to the shared groundwork's words, then to the message as it came.
 */
import { groundworkError, refusalCode } from '@/lib/parties/errors';

type Words = Record<string, [ar: string, en: string]>;

export function word(words: Words, key: string | null | undefined, isAr: boolean): string {
  if (!key) return '';
  const w = words[key];
  return w ? w[isAr ? 0 : 1] : key;
}

export const REQUEST_STATUS: Words = {
  new: ['جديد', 'New'], needs_info: ['بانتظار معلومات منك', 'Waiting for information'], in_review: ['قيد المراجعة', 'In review'],
  answered: ['تم الرد', 'Answered'], closed: ['مغلق', 'Closed'], withdrawn: ['مسحوب', 'Withdrawn'],
};
export const REQUEST_KIND: Words = {
  advice: ['استشارة', 'Advice'], agreement_review: ['مراجعة اتفاقية', 'Agreement review'], dispute: ['نزاع', 'Dispute'], other: ['أخرى', 'Other'],
};
export const AGREEMENT_STATUS: Words = {
  draft: ['بلا نسخة بعد', 'No version yet'], in_review: ['قيد المراجعة', 'In review'], changes_required: ['مطلوب تعديلات', 'Changes required'],
  cleared: ['مُجازة', 'Cleared'], refused: ['رفض المفوّض التوقيع', 'Signing refused'], executed: ['قُبلت للتوقيع، بانتظار النسخة الموقّعة', 'Accepted for signing, waiting for the signed copy'],
  signed: ['موقّعة ونسختها محققة', 'Signed, copy verified'], cancelled: ['ملغاة', 'Cancelled'],
};
/** How each agreement state is coloured. */
export const AGREEMENT_TONE: Record<string, 'good' | 'warn' | 'bad' | 'info' | 'quiet'> = {
  draft: 'quiet', in_review: 'info', changes_required: 'warn', cleared: 'good', refused: 'bad', executed: 'info', signed: 'good', cancelled: 'quiet',
};
/** The answers other workspaces give to Legal's handoffs, and Legal's own. */
export const OUTCOME: Words = {
  cleared: ['مُجازة', 'Cleared'], cleared_with_conditions: ['مُجازة بشروط', 'Cleared with conditions'], changes_required: ['مطلوب تعديلات', 'Changes required'],
  hold_applied: ['طبّقت المالية الإيقاف', 'Finance applied the hold'], hold_lifted: ['رفعت المالية الإيقاف', 'Finance lifted the hold'],
  manual_evidence: ['سُجّل بإثبات يدوي', 'Recorded by hand'], reserved: ['حُجز المبلغ', 'Funds reserved'], committed: ['تحوّل الحجز إلى التزام', 'Committed'],
  approved: ['معتمد', 'Approved'], posted: ['مرحّل', 'Posted'], paid: ['مدفوع', 'Paid'],
};
export const AGREEMENT_KIND: Words = {
  supplier_agreement: ['اتفاقية مورد', 'Supplier agreement'], management_agreement: ['اتفاقية إدارة أملاك', 'Management agreement'],
  employment_terms: ['شروط توظيف', 'Employment terms'], order_terms: ['شروط أمر شراء', 'Purchase order terms'], nda: ['اتفاقية سرية', 'Non-disclosure agreement'],
  service: ['اتفاقية خدمات', 'Service agreement'], other: ['أخرى', 'Other'],
};
export const DECISION: Words = {
  cleared: ['مُجازة', 'Cleared'], cleared_with_conditions: ['مُجازة بشروط', 'Cleared with conditions'], changes_required: ['مطلوب تعديلات', 'Changes required'],
};
export const EXECUTION: Words = { accepted: ['قبلها المفوّض بالتوقيع', 'Accepted by the signatory'], refused: ['رفضها المفوّض بالتوقيع', 'Refused by the signatory'] };
export const COPY_STATUS: Words = { reconciliation: ['بانتظار التحقق', 'Waiting to be checked'], verified: ['محققة ومقفلة', 'Verified and locked'], rejected: ['مرفوضة', 'Rejected'] };
export const ISSUE_STATUS: Words = { open: ['مفتوحة', 'Open'], resolved: ['محلولة', 'Resolved'], accepted_risk: ['خطر مقبول', 'Risk accepted'] };
export const SEVERITY: Words = { low: ['منخفضة', 'Low'], medium: ['متوسطة', 'Medium'], high: ['عالية', 'High'] };
export const LINK_KIND: Words = { business: ['قرار الجهة المالكة', 'Business decision'], finance: ['قرار المالية', 'Finance decision'] };
export const LINK_SOURCE: Words = { handoff: ['رد مسجّل في التطبيق', 'An answer in the app'], manual: ['قرار مسجّل يدوياً', 'Recorded by hand'] };
export const OBLIGATION_STATUS: Words = { open: ['مفتوح', 'Open'], done: ['منجز', 'Done'], waived: ['معفى منه', 'Waived'] };
export const MATTER_KIND: Words = {
  dispute: ['نزاع', 'Dispute'], claim: ['مطالبة', 'Claim'], investigation: ['تحقيق', 'Investigation'], regulatory: ['جهة رقابية', 'Regulatory'], other: ['أخرى', 'Other'],
};
export const MATTER_STATUS: Words = { open: ['مفتوحة', 'Open'], closed: ['مغلقة', 'Closed'] };
export const MATTER_ROLE: Words = { lead: ['مسؤول القضية', 'Matter lead'], member: ['مشارك', 'Member'] };
export const TERMS_STATUS: Words = { draft: ['مسودة بانتظار الاعتماد', 'Draft, waiting for approval'], approved: ['معتمدة وسارية', 'Approved and current'], retired: ['متوقفة', 'Retired'] };
export const HOLD_STATE: Words = { on: ['إيقاف سارٍ', 'Hold on'], lifted: ['رُفع الإيقاف', 'Lifted'] };
export const ORIGIN: Words = {
  legal: ['طُلب هنا', 'Asked here'], procurement: ['من المشتريات', 'From Procurement'], property: ['من إدارة الأملاك', 'From Property management'],
  hr: ['من الموارد البشرية', 'From HR'], finance: ['من المالية', 'From Finance'],
};
/** Reasons the database writes as codes rather than sentences. */
export const SYSTEM_REASONS: Words = {
  another_copy_verified: ['تم التحقق من نسخة أخرى لنفس الحزمة', 'Another copy of this pack was verified'],
  new_version: ['أُضيفت نسخة جديدة', 'A new version was added'], annex_changed: ['تغيّرت الملاحق', 'The annexes changed'],
  party_changed: ['تغيّر الطرف الآخر', 'The other side changed'], newer_source_version: ['أرسلت الجهة نسخة أحدث', 'The sender sent a newer version'],
  replaced: ['حلّ محله قرار أحدث', 'Replaced by a newer decision'],
};
/** The change history's actions (app_legal_log.action). */
export const HISTORY_ACTION: Words = {
  request_submitted: ['قُدّم الطلب', 'Request submitted'], request_assigned: ['أُسند الطلب', 'Request assigned'], info_requested: ['طُلبت معلومات', 'Information asked for'],
  info_given: ['أُرسلت المعلومات', 'Information given'], summary_released: ['أُتيح الملخص لمقدّم الطلب', 'Summary released to the requester'],
  request_closed: ['أُغلق الطلب', 'Request closed'], request_withdrawn: ['سُحب الطلب', 'Request withdrawn'], handoff_taken_on: ['استُلمت الإحالة', 'Handoff taken on'],
  handoff_newer_version: ['وصلت نسخة أحدث من الجهة', 'A newer version arrived'], handoff_refused: ['رُفضت الإحالة', 'Handoff refused'],
  agreement_created: ['أُنشئت الاتفاقية', 'Agreement created'], agreement_changed: ['عُدّلت الاتفاقية', 'Agreement changed'], agreement_cancelled: ['أُلغيت الاتفاقية', 'Agreement cancelled'],
  version_added: ['أُضيفت نسخة', 'Version added'], annex_added: ['أُضيف ملحق', 'Annex added'], annex_removed: ['أُزيل ملحق', 'Annex removed'],
  issue_raised: ['سُجّلت ملاحظة بند', 'Clause issue raised'], issue_changed: ['عُدّلت ملاحظة بند', 'Clause issue changed'],
  clearance_cleared: ['أُجيزت', 'Cleared'], clearance_cleared_with_conditions: ['أُجيزت بشروط', 'Cleared with conditions'], clearance_changes_required: ['طُلبت تعديلات', 'Changes required'],
  decision_linked: ['رُبط قرار', 'Decision linked'], decision_voided: ['أُلغي ربط قرار', 'Decision link voided'],
  execution_accepted: ['قبل المفوّض التوقيع', 'Signatory accepted'], execution_refused: ['رفض المفوّض التوقيع', 'Signatory refused'],
  signed_copy_added: ['رُفعت نسخة موقّعة', 'Signed copy uploaded'], signed_copy_correction_added: ['رُفعت نسخة تصحيحية', 'Correction uploaded'],
  signed_copy_verified: ['تم التحقق من النسخة الموقّعة', 'Signed copy verified'], signed_copy_incomplete: ['النسخة الموقّعة ناقصة', 'Signed copy incomplete'],
  signed_copy_rejected: ['رُفضت النسخة الموقّعة', 'Signed copy rejected'], note_added: ['أُضيفت ملاحظة خاصة', 'Private note added'],
  file_attached: ['أُرفق ملف', 'File attached'], file_removed: ['أُزيل ملف', 'File removed'], matter_created: ['أُنشئت القضية', 'Matter created'],
  matter_changed: ['عُدّلت القضية', 'Matter changed'], matter_closed: ['أُغلقت القضية', 'Matter closed'], person_named: ['أُضيف شخص للقضية', 'Person named'],
  person_removed: ['أُزيل شخص من القضية', 'Person removed'], obligation_added: ['أُضيف التزام', 'Duty added'], obligation_changed: ['عُدّل التزام', 'Duty changed'],
  obligation_done: ['أُنجز التزام', 'Duty done'], obligation_waived: ['أُعفي من التزام', 'Duty waived'], hold_placed: ['وُضع إيقاف قانوني', 'Legal hold placed'],
  hold_lifted: ['رُفع الإيقاف القانوني', 'Legal hold lifted'], standard_terms_added: ['أُضيفت شروط قياسية', 'Standard terms added'],
  standard_terms_approved: ['اعتُمدت الشروط القياسية', 'Standard terms approved'], standard_terms_retired: ['أُوقفت الشروط القياسية', 'Standard terms retired'],
  settings_changed: ['عُدّلت الإعدادات', 'Settings changed'], workspace_on: ['شُغّلت الشؤون القانونية', 'Legal switched on'],
  workspace_off: ['أُوقفت الشؤون القانونية', 'Legal switched off'],
};

export const LEGAL_ERRORS: Words = {
  workspace_off: ['الشؤون القانونية متوقفة من إعداداتها، فلا يتغير شيء فيها الآن.', 'Legal is switched off in its settings, so nothing changes in it now.'],
  stale_version: ['غيّر شخص آخر هذا للتو. افتحه من جديد ثم أعد المحاولة.', 'Someone else just changed this. Open it again and retry.'],
  pack_changed: ['تغيّرت النسخة أو الملاحق أو الطرف الآخر منذ فتحتها. افتحها من جديد وراجعها قبل القرار.', 'The version, its annexes or the other side changed since you opened it. Open it again and check before deciding.'],
  request_key_required: ['تعذّر إرسال الطلب. أعد المحاولة.', 'The request could not be sent. Try again.'],
  subject_required: ['اكتب عنواناً من ثلاثة أحرف على الأقل.', 'Write a subject of at least three characters.'],
  question_required: ['اكتب ما تريد من الشؤون القانونية النظر فيه.', 'Write what Legal should look at.'],
  reply_required: ['اكتب الرد.', 'Write the answer.'],
  summary_required: ['اكتب ما يقرؤه مقدّم الطلب.', 'Write what the requester may read.'],
  reason_required: ['اذكر السبب.', 'Give a reason.'],
  note_required: ['اكتب الملاحظة.', 'Write the note.'],
  title_required: ['اكتب عنواناً من ثلاثة أحرف على الأقل.', 'Write a title of at least three characters.'],
  due_invalid: ['اختر تاريخاً صحيحاً لا يسبق اليوم.', 'Choose a valid date from today on.'],
  invalid_kind: ['النوع غير صحيح.', 'The kind is not valid.'],
  invalid_action: ['هذا الإجراء غير معروف.', 'Unknown action.'],
  invalid_decision: ['القرار غير صحيح.', 'The decision is not valid.'],
  request_closed: ['هذا الطلب مغلق.', 'This request is closed.'],
  request_state: ['لا يمكن ذلك في حالة الطلب الحالية.', 'Not possible in the request\'s current state.'],
  request_from_handoff: ['وصل هذا الطلب من مساحة عمل أخرى، فيُسحب من هناك.', 'This request came from another workspace, so it is withdrawn there.'],
  request_has_agreement: ['لهذا الطلب اتفاقيته بالفعل.', 'This request already has its agreement.'],
  reviewer_invalid: ['اختر شخصاً لديه صلاحية المراجعة.', 'Choose someone who holds the review permission.'],
  person_unknown: ['اختر شخصاً نشطاً.', 'Choose an active person.'],
  party_unknown: ['هذا الطرف غير موجود في القائمة.', 'That party is not on the list.'],
  handoff_not_for_legal: ['هذه الإحالة ليست للشؤون القانونية.', 'This handoff is not for Legal.'],
  agreement_cancelled: ['أُلغيت هذه الاتفاقية.', 'This agreement was cancelled.'],
  version_required: ['أضف النسخة الأولى من الاتفاقية أولاً.', 'Add the agreement\'s first version first.'],
  file_required: ['اختر الملف.', 'Choose the file.'],
  file_unknown: ['الملف غير موجود.', 'That file does not exist.'],
  fingerprint_required: ['تعذّر حساب بصمة الملف. أعد رفعه.', 'The file\'s fingerprint could not be worked out. Upload it again.'],
  base_version_unknown: ['يجب أن تكون نسخة التعديلات مقارنةً بنسخة سابقة.', 'A redline must be against an earlier version.'],
  amounts_invalid: ['أدخل المبلغ قبل الضريبة ونسبتها وقيمتها والإجمالي، والإجمالي يساوي المبلغ قبل الضريبة مع الضريبة.', 'Enter before VAT, the VAT rate, VAT and the total; the total equals before VAT plus VAT.'],
  issue_required: ['اكتب البند والملاحظة عليه.', 'Write the clause and the issue.'],
  resolution_required: ['اذكر كيف حُلّت أو لماذا قُبل الخطر.', 'Say how it was resolved or why the risk is accepted.'],
  issue_on_old_version: ['هذه الملاحظة على نسخة سابقة؛ سجّلها من جديد على النسخة الحالية.', 'This issue is on an earlier version; raise it again on the current one.'],
  issues_open: ['توجد ملاحظات بنود مفتوحة: احلّها أو اقبل الخطر، أو أجز بشروط.', 'Clause issues are still open: resolve or accept them, or clear with conditions.'],
  conditions_required: ['اكتب الشروط.', 'Write the conditions.'],
  notes_required: ['اكتب التعديلات المطلوبة.', 'Write the changes required.'],
  decision_invalid: ['اختر رداً مسجّلاً لمساحة عمل أخرى عن هذه الاتفاقية أو طرفها الآخر.', 'Choose an answered decision of another workspace about this agreement or its other side.'],
  decision_details_required: ['اكتب من قرّر وتاريخ القرار وما اطّلعت عليه.', 'Write who decided, the date and what you saw.'],
  link_in_use: ['وقّع المفوّض على هذا القرار؛ أضف نسخة جديدة بدلاً من ذلك.', 'The signatory decided on this; add a new version instead.'],
  execution_not_needed: ['تُجاز هذه الاتفاقية فقط ولا توقّع هنا.', 'This agreement is cleared, not signed here.'],
  already_decided: ['قرّر المفوّض بالتوقيع على هذه الحزمة بالفعل.', 'The signatory already decided on this pack.'],
  not_cleared: ['لم تُجز الشؤون القانونية هذه النسخة بعينها.', 'Legal has not cleared this exact version.'],
  decisions_missing: ['بانتظار قرار الجهة المالكة وقرار المالية على هذه النسخة.', 'Waiting for the business and Finance decisions on this version.'],
  own_clearance: ['أجزتَ هذه الحزمة بنفسك، فيقرّر مفوّض آخر توقيعها.', 'You cleared this pack, so another signatory decides.'],
  evidence_by_self: ['سجّلتَ أحد قراراتها أو الإثبات الخارجي لأحدها، فيقرّر مفوّض آخر توقيعها.', 'You recorded one of its decisions, or the outside evidence behind one, so another signatory decides.'],
  not_executed: ['لم يقبل المفوّض بالتوقيع هذه الحزمة بعينها.', 'The signatory has not accepted this exact pack.'],
  signed_copy_locked: ['النسخة الموقّعة المحققة لا تُستبدل؛ أضف نسخة تصحيحية مع السبب.', 'A verified signed copy cannot be replaced; add a correction with a reason.'],
  correction_invalid: ['التصحيح يشير إلى النسخة المحققة الحالية.', 'A correction names the current verified copy.'],
  signed_copy_incomplete: ['أكّد كل الصفحات وكل التوقيعات ومطابقة النسخة المجازة، أو سجّلها ناقصة.', 'Confirm every page, every signature and the cleared version, or mark it incomplete.'],
  legal_record_locked: ['هذا جزء من السجل ولا يُعدّل.', 'This is part of the record and is not changed.'],
  matter_closed: ['هذه القضية مغلقة.', 'This matter is closed.'],
  matter_lead_required: ['يغيّرها مسؤول القضية فقط.', 'Only a lead of this matter changes it.'],
  last_lead: ['سمِّ مسؤولاً آخر للقضية أولاً.', 'Name another lead first.'],
  obligation_closed: ['هذا الالتزام مغلق.', 'This duty is closed.'],
  owner_not_on_matter: ['اختر مسؤولاً مسمّى في القضية.', 'Choose an owner who is named on the matter.'],
  own_draft: ['أضفتَ هذه الشروط بنفسك، فيعتمدها شخص آخر.', 'You added these terms, so someone else approves them.'],
  standard_terms_not_approved: ['تتوقف النسخة المعتمدة الحالية فقط.', 'Only the current approved version retires.'],
  hold_target_required: ['اختر مورداً أو اتفاقية.', 'Choose a supplier or an agreement.'],
  hold_exists: ['يوجد إيقاف سارٍ عليه بالفعل.', 'There is already a hold on it.'],
  agreement_signed: ['هذه الاتفاقية موقّعة ولا تتغير؛ أنشئ تعديلاً عليها.', 'This agreement is signed and does not change; start an amendment.'],
  amends_invalid: ['يُعدَّل بالتعديل ما وُقّع فقط؛ غيّر هذه الاتفاقية مباشرة.', 'Only a signed agreement is amended; change this one directly.'],
  copy_by_uploader: ['رفعتَ هذه النسخة بنفسك، فيتحقق منها زميل آخر.', 'You uploaded this copy, so a colleague checks it.'],
  decision_date_invalid: ['اختر تاريخاً لا يتجاوز اليوم ولا يسبقه بأكثر من سنة.', 'Choose a date no later than today and no more than a year ago.'],
  answered_to_sender: ['أرسلت الشؤون القانونية ردّها إلى الجهة المرسِلة وتبني عليه؛ تعدّل الجهة عملها أو تسحبه أولاً.',
    "Legal's answer has gone to the sending workspace, which acts on it; the sender changes or withdraws its work first."],
  amendment_open: ['يوجد تعديل مفتوح على هذه الاتفاقية؛ أكمله أو ألغه أولاً.', 'An amendment of this agreement is already open; finish or cancel it first.'],
  handoff_colleague: ['لا يمكنك الرد على الجهة التي أرسلتها (أرسلتها بنفسك، أو لا يشملها نطاق استلامك)، فيُتمّ هذا زميل يستطيع الرد عليها.',
    'You cannot answer the workspace that sent it (you sent it, or your receiving reach does not cover it), so a colleague who can answer it does this.'],
  hold_party_required: ['الإيقاف يكون على مورد من القائمة المشتركة؛ حدّد الطرف الآخر للاتفاقية أولاً.', 'A hold names a supplier on the shared list; give the agreement its other side first.'],
};

const NOT_YET: [ar: string, en: string] = ['هذا الجزء من مساحة العمل الأخرى غير متاح بعد.', 'That part of the other workspace is not available yet.'];

/** A refusal in the person's words. */
export function legalError(e: unknown, isAr: boolean): string {
  const raw0 = e instanceof Error ? e.message : String(e ?? '');
  // Another workspace's reader that has not shipped yet (PostgREST: no such function).
  if (/Could not find the function|function .* does not exist/i.test(raw0)) return NOT_YET[isAr ? 0 : 1];
  const c = refusalCode(e);
  const known = c ? LEGAL_ERRORS[c] : undefined;
  if (known) {
    if (c === 'decisions_missing') {
      const raw = e instanceof Error ? e.message : String(e ?? '');
      const missing = ['business', 'finance'].filter((k) => raw.includes(k)).map((k) => word(LINK_KIND, k, isAr));
      if (missing.length) return isAr ? `بانتظار: ${missing.join(' و')} على هذه النسخة.` : `Waiting for: ${missing.join(' and ')} on this version.`;
    }
    return known[isAr ? 0 : 1];
  }
  return groundworkError(e, isAr);
}

/** A person's name in the reader's language. */
export function personName(p: { name: string | null; name_en?: string | null } | null | undefined, isAr: boolean): string {
  if (!p) return '';
  return (isAr ? p.name || p.name_en : p.name_en || p.name) ?? '';
}

export function partyName(p: { name_ar: string | null; name_en: string | null } | null | undefined, isAr: boolean): string {
  if (!p) return '';
  return (isAr ? p.name_ar || p.name_en : p.name_en || p.name_ar) ?? '';
}

/** A Riyadh date and time for a timestamp, in the reader's language. */
export function riyadhDateTime(iso: string | null | undefined, isAr: boolean): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat(isAr ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(iso));
}

/** A Riyadh calendar day (YYYY-MM-DD) in the reader's language. */
export function riyadhDay(day: string | null | undefined, isAr: boolean): string {
  if (!day) return '';
  return new Intl.DateTimeFormat(isAr ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', {
    timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric',
  }).format(new Date(`${day.slice(0, 10)}T00:00:00Z`));
}

/** Today in Riyadh as YYYY-MM-DD, whatever the device's zone. */
export function riyadhToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** SAR with VAT shown: "1,150.00 SAR (VAT 150.00 at 15%)". */
export function amountsText(a: { before_vat: string; vat_rate: string; vat: string; total: string } | null | undefined, isAr: boolean): string {
  if (!a) return '';
  const n = (v: string) => Number(v).toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return isAr
    ? `${n(a.total)}\u00a0ر.س\u061c شامل الضريبة (${n(a.before_vat)} قبل الضريبة + ${n(a.vat)} ضريبة بنسبة ${Number(a.vat_rate)}٪)`
    : `SAR\u00a0${n(a.total)} incl. VAT (${n(a.before_vat)} before VAT + ${n(a.vat)} VAT at ${Number(a.vat_rate)}%)`;
}

/** The first and last characters of a fingerprint, enough to compare by eye. */
export function shortSha(sha: string | null | undefined): string {
  return sha ? `${sha.slice(0, 8)}…${sha.slice(-6)}` : '';
}
