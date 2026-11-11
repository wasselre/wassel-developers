/**
 * The words for every state, gate and refusal Procurement shows, in Arabic and English. A code
 * with no entry is shown as it came, so nothing is hidden or reworded into something it is not.
 */
import { sar } from '@/lib/commerce/format';
import { groundworkError, refusalCode } from '@/lib/parties/errors';

type Words = Record<string, [ar: string, en: string]>;

/** An amount in SAR that stays whole inside Arabic: isolated, with a no-break space before the currency (R17-U-4). */
export function procSar(v: unknown, isAr: boolean): string {
  const s = sar(v, isAr);
  if (s === '—') return s;
  const cut = s.lastIndexOf(' ');
  return `\u2068${s.slice(0, cut)}\u00a0${s.slice(cut + 1)}\u2069`;
}

/** The arrow from an old value to a new one, pointing the way the line reads (R17-U-3). */
export const changeArrow = (isAr: boolean) => (isAr ? '←' : '→');

export function word(words: Words, code: string | null | undefined, isAr: boolean): string {
  if (!code) return '—';
  const w = words[code];
  return w ? w[isAr ? 0 : 1] : code;
}

export const REQUEST_STAGE: Words = {
  draft: ['مسودة', 'Draft'], submitted: ['بانتظار الاعتماد', 'Waiting for approval'], approved: ['معتمد، بانتظار حزمة', 'Approved, waiting for a package'],
  rejected: ['مرفوض', 'Rejected'], cancelled: ['ملغى', 'Cancelled'], packaged: ['في حزمة عروض', 'In a quote package'],
  ordered: ['صدر أمر الشراء', 'Ordered'], received: ['استُلم', 'Received'],
};
export const ORIGIN: Words = { site: ['طلب موقع', 'Site request'], repair: ['صيانة من إدارة الأملاك', 'Repair from Property management'] };
export const PACKAGE_STATUS: Words = { open: ['مفتوحة', 'Open'], ordered: ['صدر أمرها', 'Ordered'], cancelled: ['ملغاة', 'Cancelled'] };
export const QUOTE_STATUS: Words = { current: ['العرض الحالي', 'Current'], superseded: ['حلّت محله نسخة أحدث', 'Replaced by a newer version'], withdrawn: ['مسحوب', 'Withdrawn'] };
export const VAT_BASIS: Words = { exclusive: ['الأسعار دون ضريبة', 'Prices without VAT'], inclusive: ['الأسعار شاملة الضريبة', 'Prices include VAT'] };
export const AWARD_STATUS: Words = {
  recommended: ['موصى بها، بانتظار الاعتماد', 'Recommended, waiting for approval'], approved: ['ترسية معتمدة', 'Award approved'],
  rejected: ['ترسية مرفوضة', 'Award rejected'], void: ['ملغاة', 'Void'],
};
export const AWARD_VOID: Words = {
  scope_changed: ['تغيّر نطاق الحزمة', 'The package scope changed'], quote_revised: ['عدّل المورد عرضه', 'The supplier revised the quote'],
  quote_withdrawn: ['سُحب العرض', 'The quote was withdrawn'], package_cancelled: ['أُلغيت الحزمة', 'The package was cancelled'],
};
export const ORDER_STATUS: Words = { draft: ['مسودة', 'Draft'], issued: ['صادر', 'Issued'], cancelled: ['ملغى', 'Cancelled'] };
export const RECEIVING: Words = {
  not_delivered: ['لم يُسلَّم شيء', 'Nothing delivered'], partly_received: ['استُلم جزئياً', 'Partly received'], received: ['استُلم كاملاً', 'Fully received'],
};
export const TERMS_MODE: Words = { standard: ['شروط الشراء القياسية المعتمدة', 'Approved standard purchase terms'], custom: ['شروط خاصة بالأمر (ملف)', 'The order\'s own terms (a file)'] };
export const RECEIPT_STATUS: Words = { draft: ['مسودة لا تحتسب', 'Draft, not counted'], final: ['نهائي', 'Final'], void: ['ملغى', 'Discarded'] };
export const VARIATION_STATUS: Words = {
  proposed: ['بانتظار الاعتماد', 'Waiting for approval'], approved: ['معتمد', 'Approved'], rejected: ['مرفوض', 'Rejected'],
  withdrawn: ['مسحوب', 'Withdrawn'], void: ['لم يعد صالحاً', 'No longer valid'],
};
export const TRADE_STATUS: Words = { approved: ['مورد معتمد', 'Approved supplier'], provisional: ['مورد مبدئي', 'Provisional'], suspended: ['موقوف', 'Suspended'] };
export const FILE_KIND: Words = {
  document: ['مستند', 'Document'], specification: ['المواصفات', 'Specification'], scope: ['نطاق العمل', 'Scope'], quote: ['عرض المورد الأصلي', 'Supplier\'s original quote'],
  terms: ['الشروط', 'Terms'], issued: ['أمر الشراء الصادر', 'Issued order'], delivery: ['مذكرة التسليم', 'Delivery note'], evidence: ['إثبات', 'Evidence'],
};

/** What blocks an order's issue. */
export const BLOCKERS: Words = {
  award_not_current: ['الترسية لا تطابق النطاق أو العرض الحالي', 'The award is not for the current scope and quote'],
  funding_not_sent: ['لم يُرسل طلب التمويل بعد', 'Funding not asked for yet'],
  awaiting_finance: ['بانتظار المالية', 'Awaiting Finance'],
  finance_held: ['أوقفت المالية التمويل', 'Finance held the funding'],
  funding_closed: ['أُغلق طلب التمويل دون حجز', 'The funding request closed without a reservation'],
  legal_not_sent: ['لم يُرسل للشؤون القانونية بعد', 'Not sent to Legal yet'],
  awaiting_legal: ['بانتظار الشؤون القانونية', 'Awaiting Legal'],
  legal_changes_required: ['طلبت الشؤون القانونية تعديلات', 'Legal asked for changes'],
  legal_closed: ['أُغلقت المراجعة القانونية دون إجازة', 'The legal review closed without clearance'],
  awaiting_file: ['بانتظار ملف الأمر الصادر', 'Awaiting file'],
};
export const FUNDING_STATE: Words = {
  not_sent: ['لم يُرسل', 'Not sent'], waiting: ['بانتظار المالية', 'Awaiting Finance'], reserved: ['حجزت المالية المبلغ', 'Finance reserved the money'],
  manual: ['إثبات يدوي مؤرخ (المالية متوقفة)', 'Dated evidence by hand (Finance off)'], held: ['أوقفته المالية', 'Held by Finance'],
  withdrawn: ['مسحوب', 'Withdrawn'], refused: ['مرفوض', 'Refused'], superseded: ['حلّت محله نسخة أحدث', 'Replaced by a newer version'],
};
export const LEGAL_STATE: Words = {
  not_sent: ['لم يُرسل', 'Not sent'], waiting: ['بانتظار الشؤون القانونية', 'Awaiting Legal'], exempt: ['معفى تلقائياً', 'Exempt automatically'],
  cleared: ['أجازته الشؤون القانونية لهذه النسخة', 'Cleared by Legal for this version'], manual: ['إثبات يدوي مؤرخ (الشؤون القانونية متوقفة)', 'Dated evidence by hand (Legal off)'],
  changes_required: ['طُلبت تعديلات', 'Changes required'], withdrawn: ['مسحوب', 'Withdrawn'], refused: ['مرفوض', 'Refused'],
  superseded: ['حلّت محله نسخة أحدث', 'Replaced by a newer version'],
};
export const EXEMPTION_WHY: Words = {
  custom_terms: ['الأمر بشروط خاصة، فيذهب للشؤون القانونية', 'The order has its own terms, so it goes to Legal'],
  no_standard_terms: ['لا توجد شروط شراء قياسية معتمدة بعد', 'There are no approved standard purchase terms yet'],
  standard_terms_outdated: ['الأمر على نسخة سابقة من الشروط القياسية', 'The order is on an earlier version of the standard terms'],
  no_limit: ['حد الإعفاء فارغ، فكل أمر يذهب للشؤون القانونية', 'The exemption limit is empty, so every order goes to Legal'],
  over_limit: ['الإجمالي فوق حد الإعفاء', 'The total is above the exemption limit'],
  standard_terms_within_limit: ['على الشروط القياسية الحالية وضمن الحد', 'On the current standard terms and within the limit'],
};

/** Outcomes the other workspaces answer with (groundwork-api.md). */
export const OUTCOME: Words = {
  reserved: ['حُجز التمويل', 'Funding reserved'], held: ['أُوقف التمويل', 'Funding held'], committed: ['تحوّل الحجز إلى التزام', 'Committed'],
  cleared: ['أُجيز', 'Cleared'], cleared_with_conditions: ['أُجيز بشروط', 'Cleared with conditions'], changes_required: ['طُلبت تعديلات', 'Changes required'],
  matching: ['قيد المطابقة', 'Being matched'], matched: ['طوبقت الفاتورة', 'Bill matched'], payable: ['مستحقة الدفع', 'Payable'], paid: ['مدفوعة', 'Paid'],
  manual_evidence: ['إثبات يدوي', 'Evidence by hand'], request_created: ['أُنشئ طلب شراء', 'Request created'], ordered: ['صدر أمر الشراء', 'Ordered'],
  received: ['استُلم', 'Received'],
};

/** The settings Procurement keeps, as the settings history names them. */
export const SETTING_WORDS: Words = {
  legal_exemption_limit: ['حد الإعفاء من المراجعة القانونية', 'Legal exemption limit'],
  single_source_reason_required: ['سبب المصدر الوحيد مطلوب', 'Single-source reason required'],
  default_vat_rate: ['نسبة الضريبة المعتادة', 'Usual VAT rate'],
  order_prefix: ['بادئة أوامر الشراء', 'Order prefix'], request_prefix: ['بادئة الطلبات', 'Request prefix'],
  package_prefix: ['بادئة الحزم', 'Package prefix'], receipt_prefix: ['بادئة الاستلامات', 'Receipt prefix'],
};

/** History entries (app_proc_log.action). */
export const HISTORY_ACTION: Words = {
  created: ['أُنشئ', 'Created'], updated: ['عُدّل', 'Changed'], submit: ['أُرسل للاعتماد', 'Submitted'], approve: ['اعتُمد', 'Approved'],
  reject: ['رُفض', 'Rejected'], cancel: ['أُلغي', 'Cancelled'], repair_taken: ['استُلمت الصيانة من إدارة الأملاك', 'Repair taken on from Property management'],
  repair_revised: ['حُدّثت الصيانة بنسخة أحدث', 'Repair revised by a newer version'], repair_refused: ['رُفضت الصيانة', 'Repair refused'],
  repair_updated: ['أُبلغت إدارة الأملاك', 'Property management updated'], scope_changed: ['تغيّر النطاق', 'Scope changed'],
  cancelled: ['أُلغي', 'Cancelled'], recorded: ['سُجّل عرض', 'Quote recorded'], revised: ['سُجّلت نسخة أحدث من العرض', 'Revised quote recorded'],
  withdrawn: ['سُحب', 'Withdrawn'], adjusted: ['أُضيف تعديل للمقارنة', 'Comparison adjusted'], adjustment_withdrawn: ['سُحب تعديل', 'Adjustment withdrawn'],
  recommended: ['أوصي بالترسية', 'Award recommended'], approved: ['اعتُمد', 'Approved'], rejected: ['رُفض', 'Rejected'], voided: ['أُلغيت الترسية', 'Award voided'],
  drafted: ['أُعدّ', 'Drafted'], rebased: ['تبع ترسية جديدة', 'Followed a new award'], sent: ['أُرسل للتمويل والمراجعة', 'Sent for funding and review'],
  issued: ['صدر', 'Issued'], reissued: ['صدر من جديد بعد تغيير', 'Issued again after a change'], proposed: ['اقتُرح تغيير', 'Change proposed'],
  finalised: ['اعتُمد الاستلام', 'Receipt finalised'], corrected: ['صُحّح الاستلام', 'Receipt corrected'], discarded: ['أُلغيت المسودة', 'Draft discarded'],
  file_attached: ['أُرفق ملف', 'File attached'], file_removed: ['أُزيل ملف', 'File removed'], changed: ['تغيّرت الإعدادات', 'Settings changed'],
  switched_off: ['أوقفت المشتريات', 'Procurement switched off'], switched_on: ['شُغّلت المشتريات', 'Procurement switched on'],
};

/** Procurement's refusals (the code before the colon). Shared ones come from the groundwork's list. */
export const PROC_ERRORS: Words = {
  procurement_off: ['المشتريات متوقفة حالياً؛ يعيد تشغيلها من لديه صلاحية الإعدادات.', 'Procurement is switched off; someone with settings permission switches it on.'],
  sent_content_changed: ['أُرسلت هذه النسخة بمحتوى آخر؛ أنشئ نسخة جديدة ثم أرسلها.', 'This version was sent with other content; make a new version, then send it.'],
  order_committed: ['حوّلت المالية حجز هذا الأمر إلى التزام، فلا يُلغى من هنا.', 'Finance has committed this order’s money, so it is not cancelled here.'],
  sent_out_of_reach: ['أرسل هذا الأمر إلى المالية أو الشؤون القانونية زميلٌ خارج نطاقك؛ يغيّر شروطه أو يطلب من جديد أو يلغيه من يرى أوامر ذلك الزميل.', 'A colleague outside your reach sent this order to Finance or Legal; someone who sees that colleague\'s orders changes its terms, asks again or cancels it.'],
  title_required: ['اكتب ما المطلوب.', 'Say what is needed.'],
  date_invalid: ['التاريخ غير صحيح.', 'The date is not valid.'],
  lines_required: ['أضف بنداً واحداً على الأقل.', 'Add at least one line.'],
  line_description_required: ['اكتب وصف كل بند.', 'Describe every line.'],
  qty_invalid: ['الكمية يجب أن تكون رقماً أكبر من صفر، بثلاث خانات عشرية على الأكثر.', 'A quantity is a number above zero, with at most three decimals.'],
  unit_required: ['حدد وحدة كل بند.', 'Give every line a unit.'],
  cost_code_invalid: ['رمز التكلفة أحرف وأرقام و . _ / - فقط.', 'A cost code is letters, digits and . _ / - only.'],
  cost_code_required: ['حدد رمز التكلفة لكل طلب قبل تجميعه.', 'Set a cost code on every request before packaging it.'],
  project_unknown: ['اختر مشروعاً من القائمة.', 'Choose a project from the list.'],
  request_locked: ['لم يعد ممكناً تعديل هذا الطلب.', 'This request can no longer change.'],
  request_closed: ['هذا الطلب مغلق.', 'This request is closed.'],
  own_request: ['رفعت هذا الطلب بنفسك، فيعتمده زميل آخر.', 'You raised this request, so a colleague approves it.'],
  request_packaged: ['الطلب في حزمة عروض؛ أخرجه منها أولاً.', 'The request is in a quote package; take it out first.'],
  request_not_approved: ['الحزمة تضم طلبات معتمدة فقط.', 'A package holds approved requests only.'],
  requests_required: ['اختر طلباً معتمداً واحداً على الأقل.', 'Choose at least one approved request.'],
  package_mixed: ['كل طلبات الحزمة لمشروع واحد ورمز تكلفة واحد.', 'Every request in a package has one project and one cost code.'],
  package_closed: ['الحزمة مغلقة.', 'The package is closed.'],
  package_ordered: ['صدر أمر هذه الحزمة؛ أي تغيير يكون بتعديل على الأمر.', 'This package\'s order is issued; change it through the order.'],
  order_exists: ['للحزمة أمر شراء؛ ألغِه أولاً.', 'The package has an order; cancel it first.'],
  supplier_unknown: ['اختر مورداً من القائمة.', 'Choose a supplier from the list.'],
  supplier_archived: ['هذا المورد مؤرشف.', 'This supplier is archived.'],
  supplier_suspended: ['هذا المورد موقوف في بياناته التجارية.', 'This supplier is suspended in its trade details.'],
  vat_basis_required: ['حدد هل أسعار المورد شاملة الضريبة.', 'Say whether the supplier\'s prices include VAT.'],
  vat_rate_invalid: ['نسبة الضريبة من 0 إلى 100.', 'A VAT rate is from 0 to 100.'],
  lead_time_invalid: ['مدة التوريد من 0 إلى 730 يوماً.', 'A lead time is 0 to 730 days.'],
  quote_empty: ['سعّر بنداً واحداً على الأقل.', 'Price at least one line.'],
  line_unknown: ['بند غير موجود هنا.', 'A line that is not here.'],
  price_invalid: ['السعر رقم لا يقل عن صفر، بأربع خانات عشرية على الأكثر.', 'A price is a number of zero or more, with at most four decimals.'],
  quote_not_current: ['العرض ليس على النطاق الحالي أو حلّت محله نسخة أحدث.', 'The quote is not on the current scope, or a newer version replaced it.'],
  quote_frozen: ['يُحفظ العرض كما ورد؛ سجّل نسخة جديدة بدلاً من تعديله.', 'A quote is kept as received; record a new version instead.'],
  amount_invalid: ['أدخل مبلغاً صحيحاً بالريال.', 'Enter a valid amount in SAR.'],
  award_exists: ['توجد ترسية معتمدة؛ اسحبها أولاً.', 'An award is already approved; withdraw it first.'],
  award_pending: ['توجد توصية بانتظار الاعتماد؛ اسحبها أولاً.', 'A recommendation is waiting for approval; withdraw it first.'],
  single_source_reason_required: ['عرض واحد فقط؛ اذكر لماذا لم يُطلب غيره.', 'Only one quote; say why no other was sought.'],
  award_closed: ['هذه الترسية مغلقة.', 'This award is closed.'],
  award_not_current: ['اعتمد ترسية على النطاق والعرض الحاليين أولاً.', 'Approve an award on the current scope and quote first.'],
  own_recommendation: ['أنت صاحب التوصية أو الاقتراح، فيعتمده زميل آخر.', 'You made this recommendation or proposal, so a colleague approves it.'],
  order_issued: ['الأمر صادر؛ أي تغيير يكون بتعديل معتمد.', 'The order is issued; change it through an approved variation.'],
  terms_mode_invalid: ['نوع الشروط غير صحيح.', 'The terms choice is not valid.'],
  no_standard_terms: ['لا توجد لدى الشؤون القانونية شروط شراء قياسية معتمدة بعد.', 'Legal has no approved standard purchase terms yet.'],
  order_empty: ['الأمر بلا بنود.', 'The order has no lines.'],
  terms_file_required: ['أرفق ملف شروط الأمر.', 'Attach the order\'s terms.'],
  order_blocked: ['لا يصدر الأمر بعد:', 'The order cannot be issued yet:'],
  evidence_recorder_issues: ['سجّلتَ الإثبات اليدوي لهذا الأمر، فيصدره زميل آخر.', 'You recorded the outside evidence for this order, so a colleague issues it.'],
  issued_file_required: ['احفظ ملف أمر الشراء الصادر أولاً.', 'Save the issued order file first.'],
  file_missing: ['الملف غير موجود.', 'The file does not exist.'],
  file_kind_invalid: ['نوع الملف غير صحيح.', 'The file kind is not valid.'],
  file_locked: ['هذا الملف جزء مما أُرسل أو استُلم، فلا يُزال.', 'This file is part of what was sent or received, so it stays.'],
  variation_not_open: ['يُقترح التغيير على أمر صادر لا ينتظر تغييراً آخر.', 'A change is proposed on an issued order with no other change waiting.'],
  variation_pending: ['يوجد تغيير بانتظار الاعتماد.', 'A change is already waiting for approval.'],
  changes_required: ['غيّر بنداً واحداً على الأقل.', 'Change at least one line.'],
  line_invalid: ['البند الجديد يحتاج وصفاً وكمية ووحدة وسعراً.', 'A new line needs a description, quantity, unit and price.'],
  below_accepted: ['لا تقل الكمية عمّا قُبل في الاستلام.', 'A quantity cannot go below what was already accepted.'],
  variation_closed: ['هذا التغيير مغلق.', 'This change is closed.'],
  variation_stale: ['تغيّر الأمر منذ اقتراح هذا التغيير.', 'The order changed since this was proposed.'],
  order_not_issued: ['يُستلم التسليم على أمر صادر فقط.', 'Deliveries are received against an issued order.'],
  quantities_mismatch: ['المقبول والمحجوز والمرفوض مجموعها يساوي المُسلَّم.', 'Accepted, held and rejected add up to what was delivered.'],
  receipt_final: ['الاستلام نهائي؛ يُصحح بذكر السبب.', 'The receipt is final; correct it with a reason.'],
  receipt_closed: ['هذا الاستلام مغلق.', 'This receipt is closed.'],
  receipt_evidence_required: ['أرفق مذكرة التسليم أو صورة أولاً.', 'Attach the delivery note or a photo first.'],
  receipt_empty: ['لم يُسلَّم شيء.', 'Nothing was delivered.'],
  receipt_not_final: ['يُصحح الاستلام النهائي فقط.', 'Only a final receipt is corrected.'],
  over_ordered: ['سيُقبل أكثر من المطلوب؛ أصدر تعديلاً على الأمر أولاً.', 'That accepts more than was ordered; issue a change to the order first.'],
  prefix_invalid: ['البادئة من حرف إلى ستة أحرف إنجليزية كبيرة.', 'A prefix is one to six capital letters.'],
  unknown_action: ['إجراء غير معروف.', 'An unknown action.'],
};

/** A refusal in the person's words: Procurement's own codes first, then the groundwork's and the database's. */
export function procError(e: unknown, isAr: boolean): string {
  const code = refusalCode(e);
  const raw = e instanceof Error ? e.message : String(e ?? '');
  if (code === 'order_blocked') {
    const rest = raw.slice(raw.indexOf(':') + 1).split(',').map((b) => b.trim()).filter(Boolean);
    const lead = PROC_ERRORS.order_blocked ?? ['لا يصدر الأمر بعد:', 'The order cannot be issued yet:'];
    return `${lead[isAr ? 0 : 1]} ${rest.map((b) => word(BLOCKERS, b, isAr)).join(isAr ? '، ' : ', ')}`;
  }
  const own = code ? PROC_ERRORS[code] : undefined;
  if (own) return own[isAr ? 0 : 1];
  return groundworkError(e, isAr);
}

/** Who a person is, in the screen's language. */
export function personName(p: { name: string | null; name_en: string | null } | null | undefined, isAr: boolean): string {
  if (!p) return '—';
  return (isAr ? p.name || p.name_en : p.name_en || p.name) ?? '—';
}

/** A supplier's name in the screen's language. */
export function supplierName(s: { name_ar: string | null; name_en: string | null } | null | undefined, isAr: boolean): string {
  if (!s) return '—';
  return (isAr ? s.name_ar || s.name_en : s.name_en || s.name_ar) ?? '—';
}
