/**
 * Finance's words in Arabic and English: statuses, hold kinds, figures, and the refusals its
 * database functions raise (the code before the colon). Refusals of the shared groundwork (parties,
 * handoffs, files) come from GROUNDWORK_ERRORS.
 */
import { groundworkError, refusalCode } from '@/lib/parties/errors';
import type { BillSource, BillStatus, CostFigure, HoldKind } from './api';

export type Words = Record<string, [ar: string, en: string]>;

export const FIN_ERRORS: Words = {
  finance_off: ['المالية متوقفة الآن، وتُدار خارج التطبيق مؤقتاً.', 'Finance is switched off; it is handled outside the app for now.'],
  amount_invalid: ['المبلغ غير صحيح: رقم موجب بخانتين عشريتين على الأكثر.', 'The amount is not valid: a positive number with at most two decimals.'],
  vat_rate_invalid: ['نسبة الضريبة من 0 إلى 100.', 'The VAT rate is from 0 to 100.'],
  basis_invalid: ['الأساس إما الإجمالي أو قبل الضريبة.', 'The basis is the total or the amount before VAT.'],
  date_invalid: ['التاريخ غير صحيح: لا يكون بعد اليوم، ولا يسبق تاريخُ السداد تاريخَ الفاتورة.', 'The date is not valid: it cannot be after today, and a payment cannot be dated before its bill.'],
  four_eyes_required: ['يعتمده شخص غير من أعدّه أو سجّله أو صحّحه أو طلبه.', 'Someone other than the person who prepared, registered, corrected or asked for it approves it.'],
  order_committed: ['التزمت المالية بهذا الأمر، فلا يُلغى كمسودة.', 'Finance has committed this order, so it is not cancelled as a draft.'],
  due_date_invalid: ['تاريخ الاستحقاق في يوم الفاتورة أو بعده.', 'The due date is on or after the bill date.'],
  layout_invalid: ['تنسيق التصدير غير صحيح: نوع الملف وصيغة التاريخ والفاصل والأعمدة من القائمة.', 'The export layout is not valid: file type, date format, delimiter and columns from the list.'],
  role_unknown: ['الدور غير موجود في المالية.', 'That role is not in Finance.'],
  code_invalid: ['الرمز أحرف لاتينية وأرقام ونقطة أو شرطة، حتى 30.', 'A code is letters, digits, dot or dash, up to 30.'],
  code_exists: ['هذا الرمز مستخدم. الرموز لا تُحذف ولا تتكرر.', 'This code is taken. Codes are never deleted or reused.'],
  code_fixed: ['لا يتغير الرمز بعد إضافته؛ أوقفه وأضف رمزاً جديداً.', 'A code does not change once added; retire it and add another.'],
  cost_code_unknown: ['بند التكلفة غير معروف أو موقوف. اختر بنداً فعّالاً.', 'The cost code is unknown or retired. Choose an active code.'],
  cost_code_twice: ['بند واحد لكل سطر في الميزانية.', 'One line per cost code in a budget.'],
  lines_required: ['أضف سطراً واحداً على الأقل.', 'Add at least one line.'],
  lines_invalid: ['الأسطر كثيرة أو غير صحيحة.', 'Too many lines, or lines that are not valid.'],
  draft_exists: ['توجد مسودة قيد الإعداد لهذا المشروع؛ افتحها.', 'A draft is already being prepared for this project; open it.'],
  budget_not_draft: ['النسخة المعتمدة تبقى كما هي؛ أعدّ نسخة جديدة.', 'An approved version stays as it is; draft a new one.'],
  budget_line_missing: ['لا توجد ميزانية معتمدة لهذا البند في المشروع.', 'The project has no approved budget for this cost code.'],
  budget_exceeded: ['المبلغ أكبر من المتاح في الميزانية على الأساس المعتمد. أوقفه مع السبب أو اعتمد نسخة ميزانية جديدة.', 'The amount is more than the budget has available on the basis in force. Hold it with a reason, or approve a new budget version.'],
  decision_invalid: ['القرار غير معروف.', 'Unknown decision.'],
  reservation_closed: ['أُغلق هذا الحجز.', 'This reservation is closed.'],
  reservation_missing: ['ردّ على طلب التمويل أولاً.', 'Answer the funding request first.'],
  reservation_not_reserved: ['التمويل موقوف وليس محجوزاً.', 'The funding is held, not reserved.'],
  commit_exceeds_reservation: ['الأمر الصادر أكبر مما حُجز.', 'The issued order is more than was reserved.'],
  source_invalid: ['اختر مصدر الفاتورة.', 'Choose where the bill comes from.'],
  supplier_required: ['اختر طرفاً فعّالاً من القائمة المشتركة.', 'Choose an active party from the shared list.'],
  bill_number_required: ['أدخل رقم فاتورة المورد.', 'Enter the supplier\'s bill number.'],
  bill_file_required: ['أرفق الفاتورة كما وصلت.', 'Attach the bill as received.'],
  bill_duplicate: ['فاتورة بالرقم نفسه لهذا المورد مسجّلة من قبل.', 'A bill with the same number from this supplier is already registered.'],
  repair_billed: ['لهذه الصيانة فاتورة قائمة؛ صحّح تلك الفاتورة بدل تسجيل أخرى.', 'This repair already has a bill; correct that bill instead of registering another.'],
  order_not_committed: ['لم تُحوّل المالية هذا الأمر إلى التزام بعد.', 'Finance has not committed this order yet.'],
  order_unknown: ['لا يوجد لدى المالية أمر صادر بهذا المعرّف.', 'Finance has no issued order with this id.'],
  // Refusal codes Finance puts on a handoff it sends back (the sending workspace shows them).
  receipt_order_unknown: ['ليس لدى المالية أمر صادر بهذا الرقم والنسخة، فأُعيد الاستلام.', 'Finance has no issued order for this order and version, so the delivery was sent back.'],
  funding_invalid: ['تعذّر على المالية قراءة مبلغ الطلب أو الأمر أو نسخته أو المشروع أو المورد.', 'Finance could not read the amount, order, version, project or supplier of the request.'],
  order_invalid: ['تعذّر على المالية قراءة الأمر الصادر: المبلغ أو الأسطر أو طلب التمويل.', 'Finance could not read the issued order: its amount, lines or funding request.'],
  commit_version_mismatch: ['الأمر الصادر ليس النسخة التي مُوّلت.', 'The issued order is not the version that was funded.'],
  repair_cost_invalid: ['تعذّر على المالية قراءة التكلفة المعتمدة للصيانة.', 'Finance could not read the repair\'s approved cost.'],
  order_line_unknown: ['أحد الأسطر لا يطابق أي سطر في الأمر.', 'A line names no line of the order.'],
  supplier_mismatch: ['المورد مختلف عن مورد الأمر أو الصيانة.', 'The supplier is not the order\'s or the repair\'s.'],
  procurement_on: ['المشتريات تعمل، فسجّل الفاتورة على أمر الشراء.', 'Procurement runs, so register the bill against its order.'],
  manual_files_required: ['أرفق صورة الأمر وسند الاستلام.', 'Attach the order and the receipt.'],
  qty_invalid: ['الكمية رقم موجب بثلاث خانات عشرية على الأكثر.', 'The quantity is a positive number with at most three decimals.'],
  bill_locked: ['الفاتورة المعتمدة لا تُصحَّح ولا تُلغى.', 'An approved bill is not corrected or cancelled.'],
  hold_closed: ['أُغلق هذا الإيقاف.', 'This hold is closed.'],
  hold_needs_correction: ['يرتفع إيقاف الكمية بفاتورة مصحّحة أو باستلام إضافي، لا بقرار.', 'A quantity hold clears with a corrected bill or a further delivery, not by a decision.'],
  hold_legal: ['الإيقاف القانوني يرفعه القسم القانوني فقط.', 'Only Legal lifts a legal hold.'],
  holds_open: ['عالج الإيقافات المفتوحة أولاً.', 'Resolve the open holds first.'],
  over_limit: ['المبلغ أعلى من حد الاعتماد الخاص بك.', 'The amount is above your approval limit.'],
  bills_required: ['اختر فاتورة معتمدة واحدة على الأقل.', 'Choose at least one approved bill.'],
  bills_invalid: ['تكررت فاتورة في الاختيار.', 'A bill was chosen twice.'],
  bill_already_exported: ['صُدّرت إحدى الفواتير في دفعة أخرى.', 'One of the bills went in another batch.'],
  bill_not_approved: ['الفاتورة غير معتمدة.', 'The bill is not approved.'],
  layout_changed: ['تغيّر تنسيق التصدير؛ جهّز الملف من جديد.', 'The export layout changed; prepare the file again.'],
  export_file_required: ['احفظ الملف أولاً.', 'Save the file first.'],
  posting_number_required: ['أدخل رقم الفاتورة في النظام المحاسبي.', 'Enter the accounting system\'s bill number.'],
  posting_exists: ['رُحّلت الفاتورة برقم آخر.', 'The bill is already posted under another number.'],
  posting_number_used: ['هذا الرقم لفاتورة أخرى.', 'This number belongs to another bill.'],
  rows_required: ['الملف بلا صفوف.', 'The file has no rows.'],
  bill_not_posted: ['تُسدَّد الفاتورة بعد ترحيلها فقط.', 'Only a posted bill is paid.'],
  amount_over_outstanding: ['المبلغ أكبر من المتبقي (بما فيه الطلبات المفتوحة).', 'The amount is more than is outstanding (open requests included).'],
  legal_hold_active: ['على هذا المورد إيقاف قانوني: انتظر حتى يرفعه القسم القانوني، أو ألغِ هذا الطلب.', 'Legal holds this supplier: wait until Legal lifts the hold, or cancel this request.'],
  bank_unverified: ['لا يوجد حساب بنكي متحقق منه لهذا المورد.', 'The supplier has no verified bank account.'],
  bank_changed: ['لم يعد الحساب متحققاً منه: ألغِ هذا الطلب، واطلب التحقق من الحساب، ثم اطلب السداد من جديد.', 'The account is no longer verified: cancel this request, have the account verified, then ask again.'],
  request_closed: ['أُغلق هذا الطلب.', 'This request is closed.'],
  request_not_approved: ['الطلب غير معتمد.', 'The request is not approved.'],
  reference_required: ['أدخل مرجع البنك أو النظام المحاسبي.', 'Enter the bank\'s or the accounting system\'s reference.'],
  hold_party_required: ['الإيقاف القانوني يسمّي المورد.', 'A legal hold names the supplier.'],
  import_columns_missing: ['يحتاج الملف أعمدة: المرجع ورقم النظام المحاسبي وتاريخ الترحيل.', 'The file needs columns for the reference, the accounting number and the posting date.'],
};

export function finError(e: unknown, isAr: boolean): string {
  const code = refusalCode(e);
  const known = code ? FIN_ERRORS[code] : undefined;
  if (known) return known[isAr ? 0 : 1];
  return groundworkError(e, isAr);
}

export function word(words: Words, key: string | null | undefined, isAr: boolean): string {
  if (!key) return '—';
  const w = words[key];
  return w ? w[isAr ? 0 : 1] : key;
}

export const BILL_STATUS: Record<BillStatus, [string, string]> = {
  registered: ['مسجّلة', 'Registered'], on_hold: ['موقوفة', 'On hold'], ready: ['جاهزة للاعتماد', 'Ready to approve'],
  approved: ['معتمدة', 'Approved'], exported: ['مصدّرة', 'Exported'], posted: ['مرحّلة', 'Posted'], part_paid: ['مسددة جزئياً', 'Part paid'],
  paid: ['مسددة', 'Paid'], cancelled: ['ملغاة', 'Cancelled'],
};
export const BILL_SOURCE: Record<BillSource, [string, string]> = {
  order: ['أمر شراء', 'Purchase order'], repair: ['صيانة على حساب الشركة', 'Company-paid repair'],
  manual: ['يدوي (المشتريات متوقفة)', 'Manual (Procurement off)'], other: ['بلا أمر شراء', 'No order'],
};
export const HOLD_KIND: Record<HoldKind, [string, string]> = {
  quantity: ['كمية', 'Quantity'], price: ['سعر', 'Price'], no_order: ['بلا أمر شراء', 'No order'], duplicate: ['تكرار محتمل', 'Possible duplicate'],
  legal: ['قانوني', 'Legal'],
};
export const HOLD_OWNER: Words = {
  finance: ['المالية', 'Finance'], procurement: ['المشتريات', 'Procurement'], property: ['إدارة الأملاك', 'Property management'], legal: ['القانونية', 'Legal'],
};
export const FIGURE: Record<CostFigure | 'available', [string, string]> = {
  budget: ['الميزانية المعتمدة', 'Approved budget'], reserved: ['محجوز', 'Reserved'], committed: ['ملتزم به', 'Committed'],
  approved_not_posted: ['معتمد غير مرحّل', 'Approved, not posted'], posted: ['مرحّل', 'Posted'], paid: ['مسدد', 'Paid'],
  billed_outside_orders: ['فواتير بلا أمر', 'Bills outside orders'], available: ['المتاح', 'Available'],
};
export const BASIS: Record<'total' | 'before_vat', [string, string]> = {
  total: ['الإجمالي شاملاً الضريبة', 'Total including VAT'], before_vat: ['المبلغ قبل الضريبة', 'Amount before VAT'],
};
export const RESERVATION_STATUS: Words = {
  reserved: ['محجوز', 'Reserved'], held: ['موقوف', 'Held'], committed: ['التزام', 'Committed'], released: ['مُفرج عنه', 'Released'],
};
export const PAYMENT_STATUS: Words = {
  requested: ['بانتظار الاعتماد', 'Waiting for approval'], approved: ['معتمد، بانتظار الإثبات', 'Approved, waiting for evidence'],
  rejected: ['مرفوض', 'Rejected'], paid: ['مسدد', 'Paid'], cancelled: ['ملغى', 'Cancelled'],
};
export const BUDGET_STATUS: Words = {
  draft: ['مسودة', 'Draft'], approved: ['معتمدة', 'Approved'], replaced: ['حلّت محلها نسخة أحدث', 'Replaced'], discarded: ['مستبعدة', 'Discarded'],
};
export const HISTORY_ACTION: Words = {
  created: ['أُضيف', 'Added'], updated: ['عُدّل', 'Changed'], retired: ['أُوقف', 'Retired'], reactivated: ['أُعيد تفعيله', 'Made active again'],
  draft_saved: ['حُفظت المسودة', 'Draft saved'], approved: ['اعتُمد', 'Approved'], discarded: ['استُبعد', 'Discarded'], basis_set: ['تغيّر الأساس', 'Basis changed'],
  reserved: ['حُجز', 'Reserved'], held: ['أُوقف التمويل', 'Funding held'], released: ['أُفرج عنه', 'Released'], refused_invalid: ['أُعيد لعدم وضوحه', 'Sent back as unreadable'],
  repair_version_moved: ['نُقلت إلى التكلفة المعتمدة الجديدة', 'Moved to the new approved cost'],
  repair_cost_below_bill: ['تكلفة معتمدة جديدة أقل من الفاتورة', 'A new approved cost below the bill'],
  repair_cost_after_approval: ['تكلفة معتمدة جديدة بعد الاعتماد', 'A new approved cost after approval'],
  committed: ['صار التزاماً', 'Committed'], replaced: ['حلّت محله نسخة أحدث', 'Replaced'], registered: ['سُجّلت', 'Registered'], corrected: ['صُحّحت', 'Corrected'],
  cancelled: ['أُلغيت', 'Cancelled'], resolved: ['عولج', 'Resolved'], exported: ['صُدّرت', 'Exported'], posted: ['رُحّلت', 'Posted'], imported: ['استُوردت الأرقام', 'Numbers imported'],
  requested: ['طُلب السداد', 'Payment requested'], rejected: ['رُفض', 'Rejected'], recorded: ['سُجّل السداد', 'Payment recorded'],
  settings_changed: ['تغيّرت الإعدادات', 'Settings changed'], switched_on: ['شُغّلت المالية', 'Finance switched on'], switched_off: ['أُوقفت المالية', 'Finance switched off'],
  receipt_taken: ['استُلم الاستلام', 'Delivery taken on'], repair_taken: ['استُلمت الصيانة', 'Repair taken on'], refused: ['رُدّت', 'Sent back'],
  legal_hold_applied: ['طُبّق الإيقاف القانوني', 'Legal hold applied'], legal_hold_lifted: ['رُفع الإيقاف القانوني', 'Legal hold lifted'],
  answer_skipped: ['لم يُبلَّغ الطرف الآخر (يبلّغه زميل)', 'Not passed back (a colleague\'s step will)'],
};
export const HISTORY_ENTITY: Words = {
  cost_code: ['بند تكلفة', 'Cost code'], budget: ['ميزانية', 'Budget'], budget_version: ['نسخة ميزانية', 'Budget version'], reservation: ['حجز', 'Reservation'],
  commitment: ['التزام', 'Commitment'], funding: ['تمويل', 'Funding'], bill: ['فاتورة', 'Bill'], hold: ['إيقاف', 'Hold'], export: ['تصدير', 'Export'],
  posting: ['ترحيل', 'Posting'], payment_request: ['طلب سداد', 'Payment request'], payment: ['سداد', 'Payment'], settings: ['الإعدادات', 'Settings'],
  handoff: ['إحالة', 'Handoff'],
};
/** The columns an export layout may name, with their meaning. */
export const EXPORT_FIELDS: Words = {
  reference: ['مرجع الفاتورة في وصل', 'Wassel bill reference'], supplier_name: ['المورد', 'Supplier'], supplier_name_ar: ['اسم المورد بالعربية', 'Supplier name (Arabic)'],
  supplier_name_en: ['اسم المورد بالإنجليزية', 'Supplier name (English)'], supplier_vat: ['الرقم الضريبي للمورد', 'Supplier VAT number'],
  supplier_cr: ['السجل التجاري للمورد', 'Supplier CR number'], bill_number: ['رقم فاتورة المورد', 'Supplier bill number'], bill_date: ['تاريخ الفاتورة', 'Bill date'],
  due_date: ['تاريخ الاستحقاق', 'Due date'], project: ['المشروع', 'Project'], cost_code: ['بند التكلفة', 'Cost code'], cost_code_name: ['اسم البند', 'Cost code name'],
  before_vat: ['قبل الضريبة', 'Before VAT'], vat_rate: ['نسبة الضريبة', 'VAT rate'], vat: ['الضريبة', 'VAT'], total: ['الإجمالي', 'Total'], currency: ['العملة', 'Currency'],
  order_number: ['رقم أمر الشراء', 'Order number'], description: ['الوصف', 'Description'], approved_by: ['اعتمدها', 'Approved by'], approved_on: ['تاريخ الاعتماد', 'Approved on'],
};
