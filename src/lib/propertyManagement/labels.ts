/**
 * The words for every state, kind and refusal property management shows, in Arabic and
 * English. A code with no entry is shown as it came, so nothing is hidden or reworded
 * into something it is not.
 */
import { GROUNDWORK_ERRORS, groundworkError } from '@/lib/parties/errors';

type Words = Record<string, [string, string]>;

export const OCCUPANCY: Words = { vacant: ['شاغرة', 'Vacant'], occupied: ['مشغولة', 'Occupied'], unknown: ['غير معروف', 'Unknown'] };
export const LEASE_STATE: Words = {
  none: ['بلا عقد', 'No lease'], draft: ['مسودة عقد', 'Lease draft'], pending: ['عقد معتمد لم يبدأ', 'Approved, not started'],
  active: ['مؤجرة', 'Let'], ended: ['انتهى العقد', 'Lease ended'],
};
export const READINESS: Words = {
  inspection_required: ['تحتاج فحصاً', 'Needs inspection'], repair: ['تحتاج صيانة', 'Needs repair'], cleaning: ['تحتاج تنظيفاً', 'Needs cleaning'],
  ready: ['جاهزة', 'Ready'], blocked: ['موقوفة', 'Blocked'],
};
export const MARKETING: Words = {
  not_authorised: ['غير مصرح بتسويقها', 'Not authorised'], approved: ['معتمدة للتسويق', 'Approved'], published: ['منشورة', 'Published'],
  paused: ['متوقفة مؤقتاً', 'Paused'], withdrawn: ['مسحوبة', 'Withdrawn'],
};
export const KEYS: Words = { office: ['لدى المكتب', 'With the office'], tenant: ['لدى المستأجر', 'With the tenant'], owner: ['لدى المالك', 'With the owner'], unknown: ['غير معروف', 'Unknown'] };
export const ROLES: Words = {
  owner: ['مالك', 'Owner'], tenant: ['مستأجر', 'Tenant'], guarantor: ['كفيل', 'Guarantor'], applicant: ['متقدم', 'Applicant'],
  contractor: ['مقاول', 'Contractor'], buyer: ['مشترٍ', 'Buyer'],
};
export const LEASE_STATUS: Words = {
  draft: ['مسودة', 'Draft'], approved: ['معتمد', 'Approved'], active: ['ساري', 'Running'], ended: ['منتهٍ', 'Ended'],
  terminated: ['مفسوخ', 'Terminated'], cancelled: ['ملغى', 'Cancelled'],
};
export const VERSION_STATUS: Words = {
  draft: ['مسودة', 'Draft'], submitted: ['بانتظار الاعتماد', 'Waiting for approval'], approved: ['معتمدة', 'Approved'],
  rejected: ['مرفوضة', 'Rejected'], superseded: ['استُبدلت', 'Superseded'],
};
export const ENQUIRY_STATUS: Words = {
  new: ['جديد', 'New'], contacted: ['تم التواصل', 'Contacted'], viewing: ['معاينة', 'Viewing'], applied: ['قدّم طلباً', 'Applied'],
  won: ['تم التأجير', 'Won'], lost: ['لم يكتمل', 'Lost'],
};
export const SOURCES: Words = {
  website: ['الموقع', 'Website'], whatsapp: ['واتساب', 'WhatsApp'], phone: ['اتصال', 'Phone'], walk_in: ['زيارة', 'Walk-in'],
  referral: ['ترشيح', 'Referral'], sales: ['المبيعات', 'Sales'], other: ['أخرى', 'Other'],
};
export const CYCLES: Words = { monthly: ['شهري', 'Monthly'], quarterly: ['ربع سنوي', 'Quarterly'], semiannual: ['نصف سنوي', 'Every six months'], annual: ['سنوي', 'Yearly'] };
export const AGREEMENT_STATUS: Words = { draft: ['مسودة', 'Draft'], active: ['سارية', 'Active'], ended: ['منتهية', 'Ended'], cancelled: ['ملغاة', 'Cancelled'] };
export const FEE_BASIS: Words = {
  percent_of_collected: ['نسبة من المحصّل', 'Percent of rent collected'], fixed_monthly: ['مبلغ شهري ثابت', 'Fixed monthly'], none: ['بلا أتعاب', 'No fee'],
};
export const REQUEST_STATUS: Words = {
  new: ['جديد', 'New'], triaged: ['مُصنّف', 'Triaged'], quoting: ['بانتظار عرض سعر', 'Quoting'], awaiting_approval: ['بانتظار الاعتماد', 'Awaiting approval'],
  approved: ['معتمد', 'Approved'], scheduled: ['مجدول', 'Scheduled'], in_progress: ['قيد التنفيذ', 'In progress'], completed: ['منجز', 'Completed'],
  closed: ['مغلق', 'Closed'], cancelled: ['ملغى', 'Cancelled'],
};
export const URGENCY: Words = { emergency: ['طارئ', 'Emergency'], high: ['عاجل', 'High'], normal: ['عادي', 'Normal'], low: ['منخفض', 'Low'] };
export const CATEGORY: Words = {
  plumbing: ['سباكة', 'Plumbing'], electrical: ['كهرباء', 'Electrical'], ac: ['تكييف', 'Air conditioning'], carpentry: ['نجارة', 'Carpentry'],
  painting: ['دهان', 'Painting'], cleaning: ['تنظيف', 'Cleaning'], appliance: ['أجهزة', 'Appliance'], structural: ['إنشائي', 'Structural'],
  pest: ['مكافحة حشرات', 'Pest control'], other: ['أخرى', 'Other'],
};
export const QUOTE_ROUTE: Words = { office_limit: ['ضمن صلاحية المكتب', 'Within the office\'s limit'], owner: ['بموافقة المالك', 'Approved by the owner'], emergency: ['طارئ', 'Emergency'] };
export const CONDITIONS: Words = { good: ['جيدة', 'Good'], fair: ['مقبولة', 'Fair'], damaged: ['متضررة', 'Damaged'], missing: ['مفقودة', 'Missing'], not_applicable: ['لا ينطبق', 'Not applicable'] };
export const RECEIPT_STATUS: Words = { pending: ['بانتظار التحقق', 'Waiting for verification'], verified: ['متحقق منه', 'Verified'], rejected: ['مرفوض', 'Rejected'], reversed: ['معكوس', 'Reversed'] };
export const METHODS: Words = {
  bank_transfer: ['تحويل بنكي', 'Bank transfer'], cash: ['نقداً', 'Cash'], cheque: ['شيك', 'Cheque'], pos: ['نقاط بيع', 'Card terminal'],
  sadad: ['سداد', 'SADAD'], ejar: ['عبر إيجار', 'Through Ejar'], owner_direct: ['استلمه المالك مباشرة', 'Received by the owner'], other: ['أخرى', 'Other'],
};
export const DUE_KIND: Words = { rent: ['إيجار', 'Rent'], service: ['خدمات', 'Service charge'], vat: ['ضريبة', 'VAT'], deposit: ['تأمين', 'Deposit'], opening: ['رصيد سابق', 'Carried over'] };
export const EJAR_STATE: Words = {
  none: ['لا خطوة', 'No step'], requested: ['جاهزة للإرسال', 'Ready to submit'], submitting: ['قيد الإرسال', 'Submitting'],
  awaiting_parties: ['بانتظار الأطراف', 'Waiting for the parties'], confirmed: ['موثّق', 'Confirmed'], refused: ['مرفوض', 'Refused'],
  failed: ['فشل', 'Failed'], unknown: ['النتيجة غير معروفة', 'Outcome unknown'],
};
export const EJAR_OPERATION: Words = {
  register_contract: ['تسجيل العقد', 'Register the contract'], renew: ['تجديد', 'Renew'], amend: ['تعديل', 'Amend'], terminate: ['إنهاء', 'Terminate'],
};
export const CAPABILITY_STATUS: Words = { supported: ['مدعوم', 'Supported'], unsupported: ['غير مدعوم', 'Not supported'], awaiting_confirmation: ['بانتظار التأكيد', 'Awaiting confirmation'] };

/** Every other status a list shows: quotes, viewings, applications, bills, settlements and the rest. */
export const STATUS: Words = {
  draft: ['مسودة', 'Draft'], submitted: ['مقدّم', 'Submitted'], approved: ['معتمد', 'Approved'], rejected: ['مرفوض', 'Rejected'],
  superseded: ['استُبدل', 'Superseded'], withdrawn: ['مسحوب', 'Withdrawn'], booked: ['محجوزة', 'Booked'], done: ['تمت', 'Done'],
  no_show: ['لم يحضر', 'No-show'], cancelled: ['ملغى', 'Cancelled'], proposed: ['مقترح', 'Proposed'], disputed: ['معترض عليه', 'Disputed'],
  settled: ['مسوّى', 'Settled'], recorded: ['مسجّل', 'Recorded'], posted: ['مرحّل', 'Posted'], paid: ['مدفوع', 'Paid'], closed: ['مقفل', 'Closed'],
  reopened: ['أعيد فتحه', 'Reopened'], open: ['مفتوح', 'Open'], kept: ['وفى', 'Kept'], broken: ['لم يفِ', 'Broken'], resolved: ['حُلّ', 'Resolved'],
  signed_off: ['معتمد', 'Signed off'], previewed: ['معاينة فقط', 'Previewed'], applied: ['مطبّق', 'Applied'], reverted: ['تم التراجع', 'Undone'],
  arrears: ['متأخرات مستأجر', 'Tenant arrears'], deposit: ['تأمين محتجز', 'Deposit held'], owner_balance: ['رصيد مالك', 'Owner balance'],
};
export const COST_BEARER: Words = { owner: ['المالك', 'The owner'], tenant: ['المستأجر', 'The tenant'], office: ['المكتب (الشركة)', 'The office (the company)'], warranty: ['الضمان', 'Warranty'] };

/** What stops a state change (app_private.pm_state_blockers). */
export const BLOCKERS: Words = {
  not_vacant: ['الوحدة ليست شاغرة', 'The unit is not vacant'], keys_not_returned: ['المفاتيح لم تُسلّم للمكتب', 'The keys are not back'],
  move_out_open: ['خروج المستأجر لم يُسجّل', 'The move-out is not recorded'], move_out_inspection_missing: ['فحص التسليم لم يكتمل', 'The move-out inspection is not done'],
  repair_open: ['صيانة مفتوحة تمنع التأجير', 'An open repair blocks letting'], no_agreement: ['لا توجد اتفاقية إدارة سارية', 'No active management agreement'],
  no_marketing_authority: ['الاتفاقية لا تجيز التسويق', 'The agreement does not allow marketing'], not_approved_for_marketing: ['لم تُعتمد للتسويق', 'Not approved for marketing'],
  not_ready: ['الوحدة غير جاهزة', 'The unit is not ready'], lease_running: ['عليها عقد معتمد أو ساري', 'A lease holds it'], lease_active: ['عليها عقد ساري', 'A lease is running'],
};
/** Where a repair or an agreement was sent (part 2 of the November 2026 fixes). */
export const HANDOFF_TYPE: Words = {
  pm_repair_buying: ['الشراء عبر المشتريات', 'Buying through Procurement'],
  pm_repair_cost: ['التكلفة المعتمدة إلى المالية', 'Approved cost to Finance'],
  pm_agreement_review: ['مراجعة الشؤون القانونية', 'Legal review'],
  pm_contract_request_review: ['مراجعة الشؤون القانونية لطلب التعاقد', 'Legal review of the contract request'],
};
/** Legal's answer to an agreement review. */
export const LEGAL_OUTCOME: Words = {
  cleared: ['أجازتها الشؤون القانونية', 'Cleared by Legal'],
  cleared_with_conditions: ['أجازتها بشروط', 'Cleared with conditions'],
  changes_required: ['طلبت تعديلات', 'Changes required'],
  manual_evidence: ['سُجّل الرد يدوياً', 'Recorded by hand'],
};
/** What Procurement or Finance answered on a repair's handoff. */
export const REPAIR_OUTCOME: Words = {
  request_created: ['أنشأت المشتريات طلب شراء', 'Procurement made a purchase request'],
  ordered: ['أصدرت المشتريات أمر شراء', 'Procurement issued an order'],
  received: ['استلمت المشتريات المطلوب', 'Procurement received it'],
  bill_registered: ['سجّلت المالية فاتورة المقاول', 'Finance registered the contractor\'s bill'],
  approved: ['اعتمدت المالية الفاتورة', 'Finance approved the bill'],
  posted: ['رحّلت المالية الفاتورة', 'Finance posted the bill'],
  paid: ['سدّدت المالية الفاتورة', 'Finance paid the bill'],
  billed_earlier: ['فوترت المالية الصيانة قبل هذه التكلفة', 'Finance billed this repair before this cost'],
};
export const WARRANTY_STATUS: Words = {
  open: ['بانتظار رد الضامن', 'Waiting for the warranty'], accepted: ['يغطيها الضمان', 'Covered by the warranty'],
  refused: ['رفضها الضامن', 'Refused by the warranty'], closed: ['أُغلقت', 'Closed'],
};
export const WARRANTY_AGAINST: Words = { contractor: ['المقاول', 'The contractor'], developer: ['المطوّر', 'The developer'], supplier: ['المورد', 'The supplier'] };

/** Change history actions the fixes of November 2026 add, worded for the history list. */
export const HISTORY_ACTIONS: Words = {
  created_despite_matches: ['أُضيف رغم وجود ما يشبهه', 'Added although it looked like one on file'],
  no_manager_confirmed: ['حُفظ بلا مسؤول بعد التأكيد', 'Saved with nobody in charge, confirmed'],
  buyer_owner_added: ['أُضيف المشتري مالكاً', 'Buyer added as owner'],
  building_set_up: ['أُضيف المبنى مع وحداته ومالكه واتفاقيته', 'Building added with its units, owner and agreement'],
  unit_assigned: ['تغيّر المسؤول أو المبنى', 'Manager or building changed'],
  contact_logged: ['سُجّل تواصل مع المستأجر', 'Contact with the tenant logged'],
  unit_created: ['أُضيفت الوحدة', 'Unit added'], unit_updated: ['عُدّلت الوحدة', 'Unit changed'], asking_rent_changed: ['تغيّر الإيجار المطلوب', 'Asking rent changed'], approved_above_ceiling: ['اعتُمد بإيجار أعلى من آخر عقد', 'Approved with a rent above the last lease'], rent_ceiling_saved: ['تغيّرت قاعدة الإيجار', 'Rent rule changed'], unit_archived: ['أُرشفت الوحدة', 'Unit archived'],
  building_created: ['أُضيف المبنى', 'Building added'], building_updated: ['عُدّل المبنى', 'Building changed'], building_archived: ['أُرشف المبنى', 'Building archived'],
  ownership_added: ['أُضيفت حصة ملكية', 'Ownership share added'], ownership_ended: ['انتهت حصة ملكية', 'Ownership share ended'],
  occupancy_changed: ['تغيّر الإشغال', 'Occupancy changed'], readiness_changed: ['تغيّرت الجاهزية', 'Readiness changed'],
  keys_with_changed: ['تغيّر من معه المفاتيح', 'Keys changed hands'], marketing_changed: ['تغيّرت حالة التسويق', 'Marketing changed'],
  file_linked: ['أُرفق ملف', 'File attached'], party_client_linked: ['رُبط بعميل في المبيعات', 'Linked to a Sales client'],
  changed_despite_matches: ['عُدّل رغم شبهه بآخر', 'Changed although it looked like one on file'],
  sent_for_buying: ['أُحيل إلى المشتريات للشراء', 'Sent to Procurement for buying'], sent_to_finance: ['أُحيلت التكلفة المعتمدة إلى المالية', 'Approved cost sent to Finance'],
  route_withdrawn: ['سُحبت الإحالة', 'Handoff withdrawn'], tenant_charged: ['حُمّل المستأجر التكلفة', 'Cost charged to the tenant'],
  repair_finished: ['أُنهي العمل', 'Work finished'],
  warranty_opened: ['فُتحت مطالبة ضمان', 'Warranty claim opened'], warranty_accepted: ['قبل الضامن المطالبة', 'Warranty accepted the claim'],
  warranty_refused: ['رفض الضامن المطالبة', 'Warranty refused the claim'], warranty_closed: ['أُغلقت مطالبة الضمان', 'Warranty claim closed'],
  shared_party_linked: ['رُبط بقائمة الموردين المشتركة', 'Linked to the shared supplier list'], shared_party_unlinked: ['فُك ربطه بالقائمة المشتركة', 'Unlinked from the shared list'],
  bill_corrected: ['صُحّحت الفاتورة وعُكس قيدها', 'Bill corrected, its entry reversed'],
  sent_to_legal: ['أُرسلت إلى الشؤون القانونية', 'Sent to Legal'],
  contract_request_created: ['بدأ طلب التعاقد', 'Contract request started'], contract_request_changed: ['نسخة جديدة من طلب التعاقد', 'New version of the contract request'],
  contract_request_signed: ['رُفعت النسخة الموقعة', 'Signed copy uploaded'], contract_request_declined: ['رفض المالك', 'Owner declined'],
  contract_request_approved: ['اعتُمد العقد ونُقلت البيانات', 'Contract approved and data moved'], contract_request_started: ['بدأت الإدارة', 'Management started'], contract_request_step: ['حُدّثت قائمة بدء الإدارة', 'Start checklist updated'],
  agreement_activated_from_request: ['فُعّلت من طلب التعاقد', 'Activated from the contract request'], legal_review_withdrawn: ['سُحبت المراجعة القانونية', 'Legal review withdrawn'],
  party_created: ['أُضيف الشخص', 'Person added'], party_added: ['أُضيف الشخص', 'Person added'], party_updated: ['عُدّل الشخص', 'Person changed'],
  party_archived: ['أُرشف الشخص', 'Person archived'], party_client_unlinked: ['فُك ربطه بعميل المبيعات', 'Unlinked from the Sales client'],
  portal_linked: ['رُبط بالبوابة', 'Portal sign-in linked'], portal_unlinked: ['فُك ربط البوابة', 'Portal sign-in unlinked'],
  agreement_created: ['أُنشئت الاتفاقية', 'Agreement drafted'], agreement_updated: ['عُدّلت الاتفاقية', 'Agreement changed'],
  agreement_activated: ['فُعّلت الاتفاقية', 'Agreement started'], agreement_ended: ['انتهت الاتفاقية', 'Agreement ended'], agreement_cancelled: ['أُلغيت الاتفاقية', 'Agreement cancelled'],
  terms_drafted: ['صيغت شروط', 'Terms drafted'], terms_approved: ['اعتُمدت شروط', 'Terms approved'], terms_rejected: ['رُفضت شروط', 'Terms rejected'],
  enquiry_created: ['أُضيف استفسار', 'Enquiry added'], enquiry_updated: ['عُدّل استفسار', 'Enquiry changed'], enquiry_from_client: ['استفسار من عميل المبيعات', 'Enquiry from a Sales client'],
  viewing_booked: ['حُجزت معاينة', 'Viewing booked'], application_submitted: ['قُدّم طلب', 'Application submitted'],
  lease_drafted: ['صيغ عقد', 'Lease drafted'], lease_started: ['بدأ العقد', 'Lease started'], lease_cancelled: ['أُلغي العقد', 'Lease cancelled'],
  amendment_drafted: ['صيغ تعديل على العقد', 'Lease amendment drafted'], version_submitted: ['قُدّمت نسخة للاعتماد', 'Version submitted'],
  version_approved: ['اعتُمدت نسخة', 'Version approved'], version_rejected: ['رُفضت نسخة', 'Version rejected'], version_edited: ['عُدّلت نسخة', 'Version changed'],
  moved_in: ['سكن المستأجر', 'Tenant moved in'], moved_out: ['خرج المستأجر', 'Tenant moved out'],
  lease_ended: ['انتهى العقد', 'Lease ended'], lease_terminated: ['أُنهي العقد مبكراً', 'Lease terminated early'],
  renewal_created: ['جُدِّد العقد', 'Lease renewed'], renewal_of: ['تجديد لعقد سابق', 'Renewal of an earlier lease'],
  moved_in_by_renewal: ['بدأ التجديد والمستأجر ساكن', 'Renewal started with the tenant still in'],
  move_out_task: ['سُلّمت الوحدة', 'Unit handed back'], move_in_task: ['استُلمت الوحدة', 'Unit taken over'], move_in_task_part: ['حُفظ جزء من الاستلام', 'Part of the move-in saved'], continued_by_renewal: ['استمر المستأجر بعقد جديد', 'Tenant continued under a new lease'], lease_cancelled_dues: ['أُلغيت الاستحقاقات غير المدفوعة', 'Unpaid dues cancelled'],
  due_cancelled: ['أُلغي استحقاق غير مدفوع', 'Unpaid due cancelled'], due_reduced_to_paid: ['خُفّض الاستحقاق إلى المدفوع منه', 'Due reduced to what was paid'], due_reduced_to_end: ['خُفّض الاستحقاق إلى أيام ما قبل إنهاء العقد', 'Due cut to the days before the lease ended'], ejar_ready_saved: ['استُكملت بيانات إيجار للعقد', 'Ejar details completed for the lease'], lease_ended_dues: ['عُدّلت الاستحقاقات بعد إنهاء العقد مبكراً', 'Dues adjusted after the lease ended early'],
  due_refund_review: ['استحقاق مدفوع بانتظار مراجعة الاسترداد', 'Paid due waiting for refund review'], due_refund_decided: ['قُرّر استرداد المدفوع', 'Refund decided'], due_fee_returned: ['أُعيدت أتعاب الإدارة للمالك', 'Management fee returned to the owner'], move_out_task_part: ['حُفظ جزء من التسليم', 'Part of the move-out saved'],
  ejar_details_saved: ['حُفظت بيانات إيجار', 'Ejar details saved'], ejar_office_saved: ['حُفظت بيانات المكتب في إيجار', 'Office Ejar details saved'],
  iban_added: ['أُضيف رقم آيبان', 'IBAN added'], iban_archived: ['أُرشف رقم آيبان', 'IBAN archived'],
  ejar_number_typed: ['أُدخل رقم إيجار', 'Ejar number typed'], ejar_requested: ['طُلبت خطوة إيجار', 'Ejar step requested'], ejar_capability_set: ['عُدّلت قدرة إيجار', 'Ejar capability changed'], ejar_status_read: ['قُرئت حالة العقد من إيجار', 'Contract status read from Ejar'],
  ejar_send_started: ['بدأ إرسال العقد إلى إيجار', 'Sending the lease to Ejar started'], ejar_send_running: ['يُستأنف إرسال العقد إلى إيجار', 'Sending the lease to Ejar resumed'],
  ejar_send_unknown: ['لم يُعرف بعد إن وصلت خطوة إلى إيجار', 'Not yet known whether a step reached Ejar'], ejar_send_refused: ['أوقف إيجار إرسال العقد', 'Ejar stopped the lease being sent'],
  ejar_send_failed: ['تعذّر الوصول إلى إيجار؛ لم يتغير شيء', 'Ejar could not be reached; nothing changed'], ejar_send_awaiting_parties: ['أُرسل العقد إلى إيجار وينتظر موافقة الأطراف', 'Sent to Ejar, waiting for the parties'],
  ejar_send_registered: ['وثّق إيجار العقد', 'Ejar registered the lease'], ejar_send_archived: ['أرشف إيجار مسودة العقد', 'Ejar archived the lease\'s draft'],
  ejar_send_cancelled: ['أُلغي إرسال العقد إلى إيجار', 'Sending the lease to Ejar cancelled'],
  ejar_contract_saved: ['حُفظ ملف عقد إيجار مع العقد', 'Ejar contract file kept on the lease'],
  inspection_started: ['بدأ فحص', 'Inspection started'], inspection_completed: ['اكتمل فحص', 'Inspection completed'], inspection_cancelled: ['أُلغي فحص', 'Inspection cancelled'],
  template_saved: ['حُفظ نموذج فحص', 'Inspection template saved'],
  request_created: ['أُنشئ طلب صيانة', 'Repair request created'], request_triaged: ['صُنّف طلب الصيانة', 'Repair triaged'], request_scheduled: ['جُدول العمل', 'Work scheduled'],
  request_completed: ['أُنجز العمل', 'Work completed'], request_closed: ['أُغلق الطلب', 'Repair closed'], request_reopened: ['أُعيد فتح الطلب', 'Repair reopened'],
  request_cancelled: ['أُلغي الطلب', 'Repair cancelled'], quote_added: ['أُضيف عرض سعر', 'Quote added'], quote_approved: ['اعتُمد عرض سعر', 'Quote approved'],
  quote_rejected: ['رُفض عرض سعر', 'Quote rejected'], quote_rejected_by_owner: ['رفض المالك عرض السعر', 'Quote rejected by the owner'],
  bill_made: ['أُنشئت فاتورة المورد', 'Supplier bill made'], bill_drafted: ['صيغت فاتورة', 'Bill drafted'], bill_posted: ['رُحّلت فاتورة', 'Bill posted'],
  bill_paid: ['سُددت فاتورة', 'Bill paid'], bill_cancelled: ['أُلغيت فاتورة', 'Bill cancelled'],
  receipt_recorded: ['سُجّل مقبوض', 'Receipt recorded'], receipt_verified: ['تُحقق من مقبوض', 'Receipt verified'], receipt_rejected: ['رُفض مقبوض', 'Receipt rejected'],
  receipt_reversed: ['عُكس مقبوض', 'Receipt reversed'], receipt_duplicate_ignored: ['تُجوهل مقبوض مكرر', 'Repeated receipt ignored'],
  dues_accrued: ['استُحقت مبالغ', 'Dues accrued'], credit_applied: ['طُبّق رصيد دائن', 'Credit applied'], promise_added: ['سُجّل وعد سداد', 'Promise to pay recorded'],
  dispute_added: ['سُجّل اعتراض', 'Dispute recorded'], adjustment_posted: ['رُحّل قيد تسوية', 'Adjustment posted'], schedule_made: ['أُعد جدول الدفعات', 'Payment schedule made'],
  settlement_proposed: ['اقتُرحت تسوية', 'Settlement proposed'], settlement_approved: ['اعتُمدت تسوية', 'Settlement approved'],
  settlement_recorded: ['سُجّلت تسوية', 'Settlement recorded'], settlement_cancelled: ['أُلغيت تسوية', 'Settlement cancelled'],
  opening_entered: ['أُدخل رصيد افتتاحي', 'Opening balance entered'], opening_signed_off: ['اعتُمد رصيد افتتاحي', 'Opening balance signed off'],
  period_closed: ['أُقفل الشهر', 'Month closed'], period_reopened: ['أُعيد فتح الشهر', 'Month reopened'], statement_issued: ['صدر كشف حساب', 'Statement issued'],
  deposit_proposed: ['اقتُرحت تسوية التأمين', 'Deposit settlement proposed'], deposit_approved: ['اعتُمدت تسوية التأمين', 'Deposit settlement approved'],
  deposit_disputed: ['اعتُرض على تسوية التأمين', 'Deposit settlement disputed'], deposit_settled: ['سُوّي التأمين', 'Deposit settled'], deposit_cancelled: ['أُلغيت تسوية التأمين', 'Deposit settlement cancelled'],
  import_previewed: ['عُرضت معاينة الاستيراد', 'Import previewed'], import_applied: ['طُبّق استيراد', 'Import applied'], import_reverted: ['تُراجع عن استيراد', 'Import undone'],
  settings_saved: ['حُفظت الإعدادات', 'Settings saved'],
};
/** A history action in words; one with none says that a change was recorded, never the code. */
export function historyWord(code: string | null | undefined, isAr: boolean): string {
  const known = code ? HISTORY_ACTIONS[code] : undefined;
  return known ? known[isAr ? 0 : 1] : (isAr ? 'تغيير مسجّل' : 'Recorded change');
}

/** Sentences the database stores in English for a person to read, in the person's language. */
export function storedText(value: string | null | undefined, isAr: boolean): string {
  const v = value ?? '';
  const sold = /^Sold: the buyer in Sales owns it from (\d{4}-\d{2}-\d{2})$/.exec(v);
  if (sold) return isAr ? `بيعت: يملكها المشتري في المبيعات من ${sold[1]}` : v;
  const corrected = /^Bill corrected, repair cancelled: ([\s\S]*)$/.exec(v);
  if (corrected) return isAr ? `صُحّحت الفاتورة، أُلغي طلب الصيانة: ${corrected[1]}` : v;
  const cancelled = /^Repair cancelled: ([\s\S]*)$/.exec(v);
  if (cancelled) return isAr ? `أُلغي طلب الصيانة: ${cancelled[1]}` : v;
  return v;
}

export const ALERTS: Words = {
  no_manager: ['بلا مسؤول', 'No manager'], no_owner: ['المالك غير مسجل', 'No owner recorded'], no_agreement: ['بلا اتفاقية', 'No agreement'],
  occupancy_unknown: ['الإشغال غير معروف', 'Occupancy unknown'], move_out_open: ['خروج لم يكتمل', 'Move-out open'], lease_past_end: ['عقد تجاوز نهايته', 'Lease past its end'],
  ejar_number_missing: ['رقم إيجار ناقص', 'Ejar number missing'], repair_open: ['صيانة مفتوحة', 'Open repair'],
};

/** Why a building or unit looks like one already on file (app_pm_property_matches). */
export const MATCH_WHY: Words = {
  building_number: ['رقم المبنى نفسه', 'Same building number'], name_district: ['الاسم نفسه، والحي نفسه أو غير مذكور', 'Same name, in the same district or with none given'],
  unit_number: ['رقم الوحدة نفسه في المبنى', 'Same unit number in the building'], unit_name: ['اسم الوحدة نفسه في المبنى نفسه', 'Same unit name in the same building'],
};

const ERRORS: Words = {
  sign_in_required: ['سجّل الدخول أولاً.', 'Sign in first.'],
  permission_required: ['لا تملك صلاحية هذا الإجراء.', 'You do not have permission for this.'],
  // Every property function's gate (app_private.pm_require) and the papers list (app_pm_papers), in other migrations.
  not_entitled: ['هذا الجزء ليس ضمن باقة شركتك. تواصل مع وصل لإضافته.', 'This is not part of your company\'s plan. Contact Wassel to add it.'],
  not_allowed: ['لا تملك صلاحية لهذا. اطلبها من مسؤول مساحة العمل.', 'You do not have permission for this. Ask the workspace administrator for it.'],
  unknown_action: ['إجراء غير معروف.', 'Unknown action.'],
  stale: ['غيّر شخص آخر هذه البيانات؛ حدّث الصفحة أولاً.', 'Someone else changed this; reload it first.'],
  reason_required: ['اكتب السبب.', 'Write the reason.'],
  date_order: ['تاريخ النهاية قبل البداية.', 'The end comes before the start.'],
  date_future: ['لا يمكن أن يكون التاريخ في المستقبل.', 'The date cannot be in the future.'],
  rent_off: ['الإيجارات وأموال الملاك متوقفة حتى يعتمد المحاسب القواعد.', 'Rent and owner money stay off until the accountant approves the rules.'],
  rent_rules_required: ['اكتب من اعتمد قواعد القيد ومتى قبل التشغيل.', 'Write who approved the posting rules, and when, before rent goes on.'],
  state_blocked: ['لا يمكن تغيير الحالة الآن.', 'This state cannot change yet.'],
  party_duplicate: ['يوجد شخص آخر بهذا الجوال أو رقم الهوية.', 'Another person has this phone or identity number.'],
  ownership_over: ['مجموع الحصص في يوم واحد يتجاوز 100%.', 'Shares on one day would add up to more than 100 percent.'],
  agreement_overlap: ['اتفاقية أخرى تغطي إحدى هذه الوحدات.', 'Another agreement covers one of these units.'],
  agreement_no_terms: ['اعتمد الشروط التي تبدأ مع الاتفاقية أولاً.', 'Approve the terms that start with the agreement first.'],
  terms_backdated: ['الشروط الجديدة تبدأ اليوم أو بعده.', 'New terms start today or later.'],
  lease_overlap: ['عقد آخر يشغل الوحدة في بعض هذه الأيام.', 'Another lease holds this unit on some of these days.'],
  no_lease_authority: ['لا توجد اتفاقية تجيز للمكتب توقيع العقود لهذه الوحدة.', 'No agreement lets the office sign leases for this unit.'],
  ejar_number_required: ['أدخل رقم عقد إيجار أولاً.', 'Type the Ejar contract number first.'],
  ejar_number: ['اكتب رقم العقد كما يظهر في إيجار.', 'Write the contract number as Ejar shows it.'],
  move_in_inspection_required: ['أكمل فحص الاستلام أولاً.', 'Complete the move-in inspection first.'],
  keys_required: ['سجّل الخروج عند استلام المفاتيح.', 'Record the move-out when the keys are back.'],
  inspection_incomplete: ['الفحص ناقص.', 'The inspection is not complete.'],
  completion_evidence: ['الإنجاز يحتاج صورة بعد العمل وملاحظة.', 'Completion needs an after photo and a note.'],
  over_office_limit: ['المبلغ يتجاوز صلاحية المكتب؛ يعتمده المالك.', 'Above the office\'s limit: the owner approves it.'],
  bill_over_approved: ['فواتير هذا الطلب معاً ستتجاوز عرض السعر المعتمد.', 'The repair\'s bills together would come to more than the approved quote.'],
  four_eyes: ['يعتمد شخص آخر ما أدخلته أنت.', 'Someone else approves what you entered.'],
  period_closed: ['هذا الشهر مقفل.', 'This month is closed.'],
  reconciliation_failed: ['أصلح ما تظهره المطابقة قبل الإقفال.', 'Fix what the reconciliation shows before closing.'],
  journal_unbalanced: ['المدين لا يساوي الدائن.', 'Debits and credits differ.'],
  credit_short: ['رصيد المستأجر الدائن لا يكفي.', 'The tenant\'s credit is not enough.'],
  payment_over: ['المبلغ أكبر من المتبقي.', 'The amount is more than what is left.'],
  vat_not_set: ['شروط الاتفاقية لا تحدد ضريبة الأتعاب.', 'The agreement\'s terms do not set the VAT on the fee.'],
  no_collection_authority: ['لا توجد اتفاقية تجيز للمكتب التحصيل.', 'No agreement lets the office collect rent.'],
  portal_closed: ['لا توجد بوابة لهذا الحساب.', 'There is no portal for this sign-in.'],
  portal_staff: ['هذا الحساب لموظف في الشركة.', 'This sign-in belongs to a staff member.'],
  ejar_operation_open: ['هذه الخطوة مفتوحة أو نتيجتها غير معروفة؛ سوّها أولاً.', 'This Ejar step is open or its outcome unknown; settle it first.'],
  ejar_connector_unavailable: ['لا يوجد ربط مع إيجار بعد؛ سجّل خطواتك على موقع إيجار.', 'There is no Ejar connection yet; record the steps you take on Ejar\'s site.'],
  // The office's Ejar link and Ejar fields (migration 20261122100000).
  ejar_link_open: ['المكتب مرتبط أو بانتظار إيجار؛ لا يتغير سجله وترخيصه الآن.', 'The office is linked or waiting for Ejar; its CR and licence cannot change now.'],
  workspace_not_found: ['لا توجد مساحة عمل لإدارة الأملاك.', 'There is no property management workspace.'],
  ejar_office_missing: ['احفظ السجل التجاري وترخيص فال للمكتب أولاً.', 'Save the office\'s CR and FAL licence first.'],
  // Raised by the office link and by Ejar steps; each sentence has its own words in ERROR_DETAILS.
  ejar_state: ['لا يمكن هذا التغيير في هذه المرحلة من إيجار.', 'This change is not possible at this stage in Ejar.'],
  ejar_field: ['لا يُحفظ هذا الحقل هنا.', 'This field cannot be saved here.'],
  ejar_format: ['قيمة ليست بالصيغة التي يطلبها إيجار.', 'A value is not in the format Ejar expects.'],
  ejar_entity: ['نوع سجل غير معروف.', 'Unknown record type.'],
  ejar_registered: ['اختر نعم أو لا.', 'Choose yes or no.'],
  ejar_verified: ['تحقق إيجار من هذا الشخص؛ لا تتغير بيانات هويته هنا.', 'Ejar has verified this person; their identity cannot change here.'],
  ejar_ready_record: ['هذا السجل لا يخص هذا العقد. أعد فتح المهمة من العقد.', 'This record is not this lease\'s. Reopen the task from the lease.'],
  ejar_ready_empty: ['لم يتغير شيء لحفظه.', 'Nothing changed to save.'],
  ejar_status_not_registered: ['تُقرأ الحالة من إيجار فقط لعقد موثّق فيه ومعه رقمه.', 'Only a contract registered on Ejar, with its number, can be checked there.'],
  ejar_status_reading: ['لم يرسل إيجار حالة العقد. حاول مرة أخرى.', 'Ejar sent no status for the contract. Try again.'],
  // Sending a lease to Ejar (migration *_pm_ejar_journey.sql) and the manual log in connected mode (A9).
  ejar_not_linked: ['المكتب غير مرتبط بإيجار بعد. أرسل طلب الربط من إعدادات إيجار.', 'The office is not linked to Ejar yet. Send the link request from Ejar settings.'],
  ejar_registered_by_hand: ['هذا العقد مسجّل، أو قيد التسجيل، يدوياً في سجل إيجار؛ لا يُرسل مرة ثانية.', 'This lease is registered, or being registered, by hand in the Ejar log; it is not sent a second time.'],
  ejar_already_on_ejar: ['لهذا العقد رقم إيجار بالفعل.', 'This lease already has its Ejar number.'],
  ejar_send_running: ['يُرسل هذا العقد إلى إيجار الآن. انتظر قليلاً ثم أعد المحاولة.', 'This lease is being sent to Ejar now. Wait a moment, then try again.'],
  ejar_fees_payer: ['اختر من يدفع رسوم إيجار.', 'Choose who pays Ejar\'s fee.'],
  ejar_not_ready: ['ينقص العقد بيانات يطلبها إيجار. أكملها ثم أرسل.', 'The lease still lacks details Ejar needs. Complete them, then send.'],
  ejar_property_not_on_ejar: ['المبنى أو الوحدة غير مسجلين في إيجار بعد. سجّل المبنى والوحدة في إيجار أولاً، ثم أرسل مرة أخرى.', 'The building or unit is not registered on Ejar yet. Register the building and unit on Ejar first, then send again.'],
  ejar_journey_not_found: ['هذا الإرسال إلى إيجار لم يعد متاحاً. أعد تحميل الصفحة لترى حالته الآن.', 'This send to Ejar is no longer available. Reload the page to see where it stands now.'],
  ejar_pdf: ['لم يُحفظ ملف العقد من إيجار. حاول مرة أخرى.', 'The contract file from Ejar was not kept. Try again.'],
  ejar_register_by_send: ['المكتب مرتبط بإيجار: أرسل العقد من وصل بدلاً من تسجيله يدوياً.', 'The office is linked to Ejar: send the lease from Wassel instead of recording it by hand.'],
  ejar_mode_manual: ['إيجار في الوضع اليدوي: سجّل الخطوات التي تتم على موقع إيجار في سجل إيجار.', 'Ejar is in manual mode: record the steps taken on Ejar\'s site in the Ejar log.'],
  ejar_lease_changed: ['تغيّر العقد بعد إنشاء المسودة في إيجار: ألغِ هذا الإرسال ثم أرسل مرة أخرى.', 'The lease changed after the draft was made on Ejar: cancel this send and send again.'],
  ejar_send_none: ['لا يوجد إرسال لهذا العقد إلى إيجار لإلغائه.', 'This lease has no send to Ejar to cancel.'],
  ejar_send_submitted: ['هذا العقد قُدّم إلى إيجار من قبل؛ يُسوّى في موقع إيجار: يوافق عليه أطرافه أو يرفضونه هناك، وأي تغيير يتم بتعديل العقد في إيجار.', 'This contract was already submitted to Ejar; settle it on Ejar\'s website: its parties approve or reject it there, and any change goes through Ejar\'s amendment.'],
  ejar_send_open: ['يُرسل هذا العقد إلى إيجار من وصل؛ لا يُسجَّل يدوياً أيضاً.', 'This lease is being sent to Ejar from Wassel; it cannot also be registered by hand.'],
  cr_required: ['أدخل رقم السجل التجاري أو الرقم الموحد.', 'Enter the CR number or the unified number.'],
  cr_format: ['رقم السجل التجاري 10 أرقام.', 'The CR number is 10 digits.'],
  unified_format: ['الرقم الموحد 10 أرقام يبدأ بـ 7.', 'The unified number is 10 digits starting with 7.'],
  fal_required: ['أدخل رقم ترخيص فال للمكتب.', 'Enter the office\'s FAL licence number.'],
  fal_expiry_required: ['أدخل تاريخ انتهاء ترخيص فال.', 'Enter the FAL licence\'s expiry date.'],
  phone_format: ['اكتب رقم الجوال أرقاماً فقط.', 'Enter the phone number as digits.'],
  bo_uuid_required: ['لم يرسل إيجار معرّف المكتب في رده.', 'Ejar\'s answer had no office ID.'],
  iban_format: ['الآيبان يبدأ بـ SA ويتبعه 22 رقماً.', 'The IBAN is SA followed by 22 digits.'],
  iban_holder: ['أدخل اسم صاحب الحساب البنكي.', 'Enter the account holder\'s name.'],
  iban_exists: ['هذا الآيبان مسجل لهذا الشخص.', 'This IBAN is already on file for this person.'],
  iban_not_found: ['هذا الآيبان غير متاح.', 'This IBAN is not available.'],
  import_errors: ['في الملف صفوف بها أخطاء.', 'The file has rows with errors.'],
  import_touched: ['تغيّرت بيانات منذ الاستيراد؛ لا يمكن التراجع.', 'Data changed since the import, so it cannot be undone.'],
  // The fixes of November 2026 (migration 20261110110000).
  possible_duplicate: ['يبدو أن هذا مسجّل من قبل؛ راجع ما يشبهه، واكتب لماذا هو جديد إن كان كذلك.', 'This looks like one already on file; check the matches, and write why it is new if it is.'],
  unit_no_manager: ['لا أحد مسؤول عن هذه الوحدة؛ اختر مسؤولاً أو مبنى له مسؤول، أو أكّد من سيراها.', 'Nobody is in charge of this unit; choose a manager or a building with one, or confirm who will see it.'],
  request_key_used: ['أرسل شخص آخر هذا الطلب نفسه؛ افتح النموذج من جديد.', 'Someone else already sent this request; open the form again.'],
  request_key: ['تعذّر التعرف على الطلب؛ افتح النموذج من جديد.', 'The request could not be recognised; open the form again.'],
  unit_duplicate: ['وحدة المطور هذه مُدارة من قبل.', 'This developer\'s unit is already managed.'],
  building_duplicate: ['في هذا المشروع مبنى بالرقم نفسه.', 'This project already has a building with this number.'],
  buyer_not_found: ['لا يوجد حجز مُباع في المبيعات يذكر مشترياً لهذه الوحدة.', 'No sold reservation in Sales names a buyer for this unit.'],
  client_out_of_scope: ['هذا العميل ليس من عملائك في المبيعات.', 'This client is not one of yours in Sales.'],
  client_linked: ['هذا العميل مرتبط بشخص آخر.', 'This client is already linked to another person.'],
  party_name: ['اكتب الاسم بالعربية أو الإنجليزية.', 'Write the name in Arabic or English.'],
  quote_not_approved: ['اعتمد عرض سعر أولاً.', 'Approve a quote first.'],
  repair_billed: ['فواتير هذا الطلب بلغت عرض السعر المعتمد. لعمل إضافي اطلب من الصيانة عرضاً جديداً بالسعر الكامل للطلب.', 'Bills on this repair already reach the approved quote. For more work, ask Maintenance for a new quote with the repair\'s whole price.'],
  assignee_not_found: ['اختر شخصاً نشطاً.', 'Choose an active person.'],
  request_not_found: ['هذا الطلب غير متاح.', 'This request is not available.'],
  unit_not_found: ['هذه الوحدة غير متاحة.', 'This unit is not available.'],
  manager_not_staff: ['اختر شخصاً يعمل في إدارة الأملاك.', 'Choose someone who works in property management.'],
  assignee_not_staff: ['اختر شخصاً يعمل في إدارة الأملاك ويستطيع فتح صفحة اليوم.', 'Choose someone who works in property management and can open the Today page.'],
  buyer_phone_on_file: ['يوجد في الأشخاص من يحمل جوال المشتري؛ حدّد هل هو المشتري نفسه.', 'Someone in People already has the buyer\'s phone; say whether they are the buyer.'],
  buyer_phone_linked: ['جوال المشتري مسجّل لشخص مرتبط بعميل آخر في المبيعات؛ أضف المشتري سجلاً مستقلاً.', 'The buyer\'s phone belongs to someone linked to another Sales client; add the buyer as a separate person.'],
  ownership_after_sale: ['مسجّل مالك يبدأ في تاريخ البيع أو بعده؛ أنهِ ملكيته أولاً.', 'An owner is recorded from the sale date or later; end that ownership first.'],
  bill_open_exists: ['لهذا الطلب فاتورة لم تُسدّد بعد: تُسدَّد المُرحّلة (وإن لم تعد مستحقة تُلغى الصيانة ثم تُصحَّح الفاتورة)، وتُرحَّل المسودة أو تُلغى، ثم يُفوتر ما تبقّى.', 'This repair already has a bill that is not paid: a posted one is paid (if it is no longer owed, the repair is cancelled and the bill corrected), a draft is posted or cancelled; then what is left is billed.'],
  quote_below_billed: ['العرض الجديد يحل محل السابق وهو السعر الكامل للطلب، فلا يقل عمّا فُوتر عليه.', 'A new quote replaces the old one and is the repair\'s whole price, so it cannot be less than what is already billed.'],
  quote_pending: ['عرض السعر الحالي لم يُعتمد بعد.', 'The current quote is not approved yet.'],
  ownership_ends_after_sale: ['لمالك سابق نهاية مسجّلة بعد تاريخ البيع؛ صحّح تلك الملكية أولاً.', 'An owner\'s recorded end falls after the sale date; correct that ownership first.'],
  // Units, buildings and people.
  party_not_found: ['هذا الشخص غير متاح.', 'This person is not available.'],
  party_kind: ['اختر فرداً أو جهة.', 'Choose a person or an organisation.'],
  party_phone: ['اكتب رقم جوال صحيحاً.', 'Write a valid phone number.'],
  party_identity: ['اختر نوع الهوية واكتب رقمها.', 'Choose the identity type and write its number.'],
  party_in_use: ['هذا الشخص ما زال مالكاً لوحدة أو طرفاً في عقد.', 'This person still owns a unit or holds a lease.'],
  client_not_found: ['اختر عميلاً موجوداً.', 'Choose an existing client.'],
  building_name: ['اكتب اسم المبنى.', 'Write the building\'s name.'],
  project_not_found: ['اختر مشروعاً.', 'Choose a project.'],
  manager_not_found: ['اختر شخصاً نشطاً.', 'Choose an active person.'],
  building_areas: ['لكل منطقة مشتركة اسم.', 'Each shared area needs a name.'],
  building_location: ['اكتب خط العرض وخط الطول معاً.', 'Write both the latitude and the longitude.'],
  building_not_found: ['هذا المبنى غير متاح.', 'This building is not available.'],
  building_in_use: ['انقل وحداته أو أرشفها أولاً.', 'Move or archive its units first.'],
  unit_identity: ['اربط وحدة من مخزون المطور أو اكتب اسم الوحدة.', 'Link a developer\'s unit or write the unit\'s name.'],
  // «مبنى جديد» in one save (app_pm_building_setup).
  setup_units: ['تعذّرت قراءة الوحدات؛ أعد المحاولة.', 'The units could not be read; try again.'],
  setup_unit_repeat: ['وحدتان في الجدول بالاسم نفسه أو الرقم نفسه؛ غيّر إحداهما.', 'Two rows of the grid have the same name or number; change one of them.'],
  setup_owner: ['اختر المالك قبل نصيبه في الوحدات أو الاتفاقية.', 'Choose the owner before their shares or the agreement.'],
  setup_agreement_units: ['تحتاج الاتفاقية وحدة يملكها المالك (نصيبه أكبر من صفر).', 'The agreement needs a unit the owner owns (a share above 0).'],
  inventory_unit_not_found: ['اختر وحدة من وحدات المطور.', 'Choose one of the developer\'s units.'],
  unit_facts: ['راجع المساحة وعدد الغرف.', 'Check the area and the number of bedrooms.'],
  unit_in_use: ['على هذه الوحدة عقد.', 'This unit has a lease.'],
  unit_has_draft: ['هذه الوحدة عليها عقد قيد الإعداد؛ افتحه من صفحة الوحدة.', 'This unit already has a lease being prepared; open it from the unit.'],
  unit_not_vacant: ['الوحدة ليست شاغرة؛ اختر وحدة شاغرة.', 'The unit is not vacant; choose a vacant unit.'],
  rent_above_ceiling: ['الإيجار السنوي أعلى من إيجار آخر عقد للوحدة، وقاعدة الإيجار في الإعدادات تمنع اعتماده. خفّض الإيجار إلى إيجار آخر عقد أو أقل.', 'The yearly rent is above the unit’s last lease rent, and the rent rule in Settings does not allow approving it. Lower it to the last lease rent or less.'],
  rent_ceiling_invalid: ['اختر ما تفعله القاعدة وأين تنطبق.', 'Choose what the rule does and where it applies.'],
  asking_rent_invalid: ['اكتب إيجاراً سنوياً موجباً بدقة هللة، أو اتركه فارغاً لإزالته.', 'Write a positive yearly rent with halala precision, or leave it empty to remove it.'],
  starts_before_free: ['الوحدة ما زالت مؤجرة في هذا التاريخ؛ اجعل بداية العقد يوم تفرغ الوحدة أو بعده.', 'The unit is still let on that day; start the lease on the day it is free or later.'],
  state_value: ['حالة غير معروفة.', 'Unknown state.'],
  marketing_state: ['لا يمكن هذا التغيير في حالة التسويق الحالية.', 'This change is not possible in the unit\'s current marketing state.'],
  ownership_share: ['الحصة أكبر من صفر وحتى 100%.', 'The share is more than 0 and at most 100 percent.'],
  ownership_not_found: ['هذه الملكية غير متاحة.', 'This ownership is not available.'],
  ownership_ended: ['انتهت هذه الملكية من قبل.', 'This ownership has already ended.'],
  file_not_found: ['ارفع الملف مرة أخرى.', 'Upload the file again.'],
  file_not_yours: ['أرفق ملفاً رفعته أنت.', 'Attach a file you uploaded yourself.'],
  // Repairs and their bills.
  request_place: ['اختر الوحدة أو المنطقة المشتركة.', 'Choose the unit or the shared area.'],
  request_title: ['اكتب ما يحتاج إلى إصلاح.', 'Say what needs fixing.'],
  request_fields: ['اختر نوع الصيانة ودرجة الأولوية.', 'Choose the kind of repair and how urgent it is.'],
  request_state: ['هذا الطلب مغلق، أو لا تسمح حالته بذلك.', 'This request is closed, or its state does not allow this.'],
  request_time: ['اختر موعد العمل.', 'Choose when the work happens.'],
  contractor_not_found: ['اختر مقاولاً.', 'Choose a contractor.'],
  quote_scope: ['اكتب ما يشمله العمل.', 'Write what the work covers.'],
  quote_state: ['لا يوجد عرض سعر بانتظار الاعتماد.', 'There is no quote waiting for approval.'],
  owner_not_owner: ['اختر أحد ملاك الوحدة.', 'Choose one of the unit\'s owners.'],
  approval_evidence: ['اكتب كيف وافق المالك ومتى.', 'Write how the owner approved, and when.'],
  not_emergency: ['لا يتجاوز حدَّ المكتب دون المالك إلا الطارئ.', 'Only an emergency can go past the limit without the owner.'],
  approval_route: ['اختر طريقة اعتماد العرض.', 'Choose how the quote was approved.'],
  photo_kind: ['اختر قبل العمل أو بعده أو إثباتاً.', 'Choose before, after or evidence.'],
  cost_bearer: ['لا يُفوتر على حساب الملاك إلا طلب يدفعه المالك أو المستأجر.', 'Only a repair the owner or the tenant pays is billed through the owners\' account.'],
  payment_amount: ['اكتب المبلغ بالريال بخانتين عشريتين على الأكثر.', 'Write the amount in SAR, with at most two decimals.'],
  bill_date: ['اختر تاريخ الفاتورة.', 'Choose the bill\'s date.'],
  bill_basis: ['اختر طريقة توزيع التكلفة.', 'Choose how the cost is split.'],
  bill_description: ['اكتب ما تخصه الفاتورة.', 'Write what the bill is for.'],
  bill_parts: ['اكتب حصة كل وحدة.', 'Write each unit\'s part.'],
  bill_parts_area: ['يحتاج التوزيع حسب المساحة إلى مساحة كل وحدة.', 'Every unit needs its area for a split by area.'],
  bill_parts_total: ['مجموع الحصص لا يساوي مبلغ الفاتورة.', 'The parts do not add up to the bill.'],
  bill_bearer: ['اختر من يتحمل الفاتورة: الملاك أو المكتب. فاتورة الصيانة تبقى على الملاك وطريقها.', 'Choose who bears the bill: the owners or the office. A repair\'s bill stays with the owners and its own route.'],
  note_audience: ['اختر لمن الملاحظة.', 'Choose who the note is for.'],
  note_body: ['اكتب الملاحظة.', 'Write the note.'],
  bill_not_found: ['هذه الفاتورة غير متاحة.', 'This bill is not available.'],
  bill_state: ['لا تسمح حالة الفاتورة بذلك.', 'The bill\'s state does not allow this.'],
  // Agreements and their terms.
  agreement_not_found: ['هذه الاتفاقية غير متاحة.', 'This agreement is not available.'],
  agreement_number: ['اكتب رقم الاتفاقية.', 'Write the agreement\'s number.'],
  agreement_dates: ['اختر تاريخ البداية، والنهاية بعده.', 'Choose the start date, and an end after it.'],
  agreement_units: ['اختر الوحدات التي تشملها.', 'Choose the units it covers.'],
  agreement_state: ['لا تُعدّل إلا المسودة.', 'Only a draft can be edited.'],
  agreement_duplicate: ['لاتفاقية أخرى الرقم نفسه.', 'Another agreement has this number.'],
  agreement_unit_owner: ['سجّل مالك كل وحدة أولاً.', 'Record who owns every unit first.'],
  terms_fee_basis: ['اختر طريقة حساب الأتعاب.', 'Choose how the fee is worked out.'],
  terms_fee_percent: ['الأتعاب من 0 إلى 100%.', 'The fee is 0 to 100 percent.'],
  terms_fee_fixed: ['اكتب الأتعاب الشهرية بالريال.', 'Write the monthly fee in SAR.'],
  terms_vat: ['الضريبة من 0 إلى 100%.', 'VAT is 0 to 100 percent.'],
  terms_limits: ['اكتب المبالغ بالريال بخانتين عشريتين على الأكثر.', 'Write the amounts in SAR, with at most two decimals.'],
  terms_date: ['تبدأ الشروط داخل مدة الاتفاقية.', 'The terms must start within the agreement.'],
  terms_not_found: ['هذه الشروط غير متاحة.', 'These terms are not available.'],
  terms_state: ['تقرّر أمر هذه الشروط من قبل.', 'These terms were already decided.'],
  terms_same_day: ['شروط معتمدة أخرى تبدأ في هذا اليوم.', 'Other approved terms start on this day.'],
  // Settings.
  settings_key: ['لا تُحفظ هنا إلا إعدادات إدارة الأملاك.', 'Only property settings can be saved.'],
  rules_switch: ['اختر نعم أو لا.', 'Choose yes or no.'],
  rules_reminder_days: ['أيام التذكير حتى ستة أرقام صحيحة من 0 إلى 60.', 'Reminder days are up to six whole numbers from 0 to 60.'],
  rules_notice_days: ['أيام الإشعار من 0 إلى 365.', 'Notice days are 0 to 365.'],
  rules_next_tenant_days: ['أيام عرض الوحدة قبل أن تفرغ من 0 إلى 365.', 'The days before a unit is free are 0 to 365.'],
  rules_enquiry_reply_minutes: ['دقائق الرد على استفسار الإيجار من 0 إلى 1440.', 'The minutes to answer a renting enquiry are 0 to 1440.'],
  // Deposits.
  lease_not_found: ['هذا العقد غير متاح.', 'This lease is not available.'],
  // Daily money (docs/pm-daily-money.md).
  contact_channel: ['اختر طريقة التواصل مع المستأجر.', 'Choose how you contacted the tenant.'],
  contact_note: ['اكتب ما قيل في التواصل.', 'Write what was said.'],
  contact_follow_up: ['اختر يوم متابعة من اليوم حتى 90 يوماً قادمة.', 'Choose a follow-up day from today to 90 days ahead.'],
  request_required: ['أعد المحاولة من الشاشة.', 'Try again from the screen.'],
  receipt_not_verified: ['يصدر سند القبض بعد التحقق من الدفعة.', 'A receipt is issued only after the payment is verified.'],
  move_out_open: ['يُسوّى التأمين بعد تسجيل خروج المستأجر.', 'The deposit is settled after the move-out.'],
  no_deposit: ['لا يوجد تأمين محتجز لهذا العقد.', 'No deposit is held for this lease.'],
  deposit_deductions: ['خصومات غير مفهومة.', 'The deductions could not be read.'],
  deduction_evidence: ['لكل خصم مبلغ وسبب وإثبات.', 'Each deduction needs an amount, a reason and its evidence.'],
  deduction_over: ['الخصومات أكبر من التأمين المحتجز.', 'The deductions are more than the deposit held.'],
  deposit_open: ['لهذا العقد تسوية تأمين قيد العمل.', 'This lease already has a deposit settlement in progress.'],
  deposit_not_found: ['هذه التسوية غير متاحة.', 'This settlement is not available.'],
  deposit_state: ['لا تسمح حالة التسوية بذلك.', 'The settlement\'s state does not allow this.'],
  payment_reference: ['اكتب مرجع التحويل.', 'Write the transfer\'s reference.'],
  // Routing by who pays, warranty claims and Legal's review (part 2 of the November 2026 fixes).
  not_company_paid: ['لا يُحال إلى المشتريات أو المالية إلا طلب تتحمّل الشركة تكلفته.', 'Only a repair the company pays goes to Procurement or Finance.'],
  repair_routed: ['أُحيل هذا الطلب إلى المشتريات أو المالية؛ اسحب تلك الإحالة أولاً.', 'This repair went to Procurement or Finance; withdraw that first.'],
  contractor_not_linked: ['اربط المقاول بقائمة الموردين المشتركة أولاً (صفحة الأشخاص). يربطه من يدير أشخاص الأملاك ويرى قائمة الموردين في المشتريات أو المالية.',
    'Link the contractor to the shared supplier list first (People page). Someone who manages Property\'s people and sees the supplier list in Procurement or Finance links it.'],
  handoff_not_found: ['هذه الإحالة غير متاحة.', 'This handoff is not available.'],
  vat_rate: ['نسبة الضريبة من 0 إلى 100%.', 'The VAT rate is 0 to 100 percent.'],
  shared_party_not_found: ['اختر جهة نشطة من القائمة المشتركة.', 'Choose an active party on the shared list.'],
  not_warranty: ['اجعل تكلفة الطلب على الضمان أولاً.', 'Set the cost to the warranty first.'],
  warranty_fields: ['أكمل بيانات مطالبة الضمان.', 'Complete the warranty claim.'],
  warranty_not_found: ['هذه المطالبة غير متاحة.', 'This claim is not available.'],
  warranty_state: ['لا تسمح حالة المطالبة بذلك.', 'The claim\'s state does not allow this.'],
  warranty_claim_open: ['مطالبة الضمان ما زالت مفتوحة؛ يتغيّر من يتحمّل التكلفة بعد أن يرفضها الضامن.', 'The warranty claim is still open; who pays changes once the warranty refuses it.'],
  bearer_billed: ['فُوتر هذا الطلب على حساب الملاك، فلا يصير على الشركة أو الضمان: تُلغى الفاتورة إن كانت مسودة، وتُسدَّد إن رُحّلت، وإن لم تعد مستحقة يُلغى الطلب ثم تُصحَّح. يبقى التبديل بين المالك والمستأجر ممكناً.',
    'This repair is billed through the owners\' account, so it does not become the company\'s or the warranty\'s: a draft bill is cancelled, a posted one is paid, and one no longer owed is corrected once the repair is cancelled. Owner and tenant can still be swapped.'],
  route_acted_on: ['تصرّفت الجهة المستلمة في هذه الإحالة؛ اطلب منها إلغاء ما أنشأته هناك، ثم عُد إليه هنا.', 'The receiving workspace already acted on it; ask them to cancel what they made there, then come back here.'],
  route_committed: ['التزمت الجهة المستلمة بما أنشأته، فيبقى الطلب كما هو: أكمله.', 'The receiving workspace has committed what it made, so the repair stays as it is: complete it.'],
  route_outside: ['سُجّل أنه تمّ خارج التطبيق، فلا يُسحب ولا يتغيّر من يدفع.', 'It was recorded as done outside the app, so it is not withdrawn and who pays stays as it is.'],
  route_withdraw_key: ['أُحيل هذا الطلب إلى المشتريات أو المالية؛ يلغيه من يملك صلاحية الإحالة، فتُسحب الإحالة معه.', 'This repair went to Procurement or Finance; someone who may send repairs there cancels it, so that is withdrawn with it.'],
  not_tenant_paid: ['لا يُحمَّل المستأجر إلا طلباً يتحمّل هو تكلفته.', 'Only a repair the tenant pays is charged to the tenant.'],
  no_lease: ['لا يوجد عقد إيجار للوحدة يُحمَّل عليه المبلغ.', 'The unit has no lease to charge.'],
  not_billed: ['أنشئ فاتورة المقاول أولاً.', 'Make the contractor\'s bill first.'],
  charge_over: ['المبلغ أكبر مما فُوتر على الطلب.', 'The charge is more than the repair was billed.'],
  legal_review_open: ['لم ترد الشؤون القانونية بعد؛ انتظر ردها أو اسحب الإحالة.', 'Legal has not answered yet; wait for it or withdraw the review.'],
  legal_review_stale: ['تغيّرت الاتفاقية أو شروطها بعد أن راجعتها الشؤون القانونية؛ أرسلها لها من جديد.', 'The agreement or its terms changed after Legal saw it; send it to Legal again.'],
  legal_changes_required: ['طلبت الشؤون القانونية تعديلات؛ عدّل الاتفاقية وأرسلها من جديد.', 'Legal asked for changes; change the agreement and send it again.'],
  legal_review_refused: ['رفضت الشؤون القانونية استلام المراجعة؛ أرسلها من جديد قبل التفعيل.', 'Legal refused to take the review on; send it again before activating.'],
  bill_not_correctable: ['لا تُصحَّح هنا إلا فاتورة مُرحّلة على صيانة أُلغيت.', 'Only a posted bill on a cancelled repair is corrected here.'],
  bill_partly_paid: ['سُدّد جزء من هذه الفاتورة، فلا تُصحَّح هنا: ما دُفع للمورد يُسوّى معه أولاً.', 'Part of this bill is paid already, so it is not corrected here: what the supplier was paid is settled with them first.'],
  bill_corrected: ['صُحّحت هذه الفاتورة وعُكس قيدها؛ لا تُسدَّد ولا تتغيّر.', 'This bill was corrected and its entry reversed; it is not paid or changed.'],
  evidence_recorder: ['سجّلتَ ردّ الشؤون القانونية بنفسك، فيفعّل الاتفاقية شخص آخر.', 'You recorded Legal\'s answer, so someone else activates the agreement.'],
};

/** The exact sentence behind a refusal code that the database raises for more than one reason. */
const ERROR_DETAILS: Record<string, Words> = {
  warranty_fields: {
    'Choose who gives the warranty': ['اختر من يعطي الضمان.', 'Choose who gives the warranty.'],
    'Name who gives the warranty, or write their reference': ['اختر الضامن أو اكتب مرجع المطالبة لديه.', 'Name who gives the warranty, or write their reference.'],
    'Say whether the warranty covers it': ['حدّد هل يغطيه الضمان.', 'Say whether the warranty covers it.'],
  },
  request_state: {
    'Reopen the finished work before a new quote': ['أعد فتح العمل المنجز قبل عرض سعر جديد.', 'Reopen the finished work before a new quote.'],
    'Complete the work first': ['سجّل إنجاز العمل أولاً، ثم أغلق الطلب.', 'Record the work as done first, then close the repair.'],
    'Only finished work can be reopened': ['لا يُعاد فتح إلا عمل مُنجز أو مُغلق.', 'Only finished or closed work is reopened.'],
  },
  agreement_state: {
    'Only a draft or an active agreement is reviewed': ['لا يُرسل إلى الشؤون القانونية إلا مسودة أو اتفاقية سارية.', 'Only a draft or an active agreement goes to Legal.'],
  },
  not_entitled: {
    property: ['إدارة الأملاك ليست ضمن باقة شركتك. تواصل مع وصل لإضافتها.', 'Property management is not part of your company\'s plan. Contact Wassel to add it.'],
  },
  not_allowed: {
    'Property papers need their permission': ['لا تملك صلاحية فتح أوراق الأملاك. اطلبها من مسؤول مساحة إدارة الأملاك.', 'You do not have permission to open property papers. Ask the Property Management workspace administrator for it.'],
  },
  // Ejar steps (migration *_property_management_ejar_portals.sql) and the office link (*_pm_ejar_connector_fields.sql).
  ejar_state: {
    'Only a requested step can be marked as submitted': ['لا تُسجَّل خطوة كمُرسلة إلا إن كانت جاهزة للإرسال.', 'Only a step that is ready to submit can be marked as submitted.'],
    'This step already has an outcome': ['سُجّلت نتيجة هذه الخطوة من قبل.', 'This Ejar step already has an outcome.'],
    'Only an open step is checked': ['لا يُسجَّل التحقق من إيجار إلا لخطوة مفتوحة تنتظر نتيجتها.', 'Only an open step still waiting for its outcome can be checked on Ejar.'],
    'Only a pending request gets an answer': ['طلب ربط المكتب بإيجار لا ينتظر رداً الآن.', 'The office\'s link request is not waiting for Ejar\'s answer now.'],
    'A registered contract stays registered': ['العقد موثّق في إيجار، ولا تتغير حالته هنا.', 'The contract is registered on Ejar; its state does not change here.'],
    'Only a contract Ejar registered has its PDF': ['يُحفظ ملف العقد بعد أن يوثّقه إيجار فقط.', 'The contract file is kept only after Ejar registers it.'],
    'Unknown activation status': ['لم يُفهم رد إيجار على طلب ربط المكتب، فلم يتغير شيء. راجع الطلب على موقع إيجار.', 'Ejar\'s answer to the office link request could not be read, so nothing changed. Check the request on Ejar\'s site.'],
  },
  ejar_link_open: {
    'A request is already open or linked': ['طلب ربط المكتب بإيجار مفتوح، أو المكتب مرتبط من قبل.', 'A request to link the office to Ejar is already open, or the office is already linked.'],
  },
  contractor_not_found: {
    'The quote names no contractor': ['لا يذكر العرض المعتمد مقاولاً؛ اختر مقاول الطلب أولاً.', 'The approved quote names no contractor; choose the repair\'s contractor first.'],
  },
  warranty_state: {
    'This claim was already answered': ['رُدّ على هذه المطالبة من قبل.', 'This claim was already answered.'],
    'Only a claim the warranty covers is closed this way': ['لا تُغلق هكذا إلا مطالبة يغطيها الضمان.', 'Only a claim the warranty covers is closed this way.'],
  },
};

/** The items a completion still needs (completion_evidence), in words. */
const MISSING_ITEMS: Words = { 'photo:after': ['صورة بعد العمل', 'an after photo'], note: ['ملاحظة بما أُنجز', 'a note of what was done'] };

export function word(words: Words, code: string | null | undefined, isAr: boolean): string {
  if (!code) return '—';
  return words[code]?.[isAr ? 0 : 1] ?? code;
}

/** A database refusal in the person's words; codes after the colon (blockers, missing items) are named too. */
/**
 * The refusals of the leasing, money, Ejar and portal functions and the history guards (property management
 * migrations), worded so no refusal reaches a person as the database wrote it (PROP-RV-2).
 */
const MORE_ERRORS: Words = {
  pm_log_immutable: ['سجل التغييرات لا يُعدَّل.', 'The change history cannot be changed.'],
  journal_immutable: ['القيد المرحَّل لا يُعدَّل؛ يُصحَّح بقيد جديد.', 'A posted entry is corrected by a new entry, never changed.'],
  lease_dates: ['اختر تاريخ البداية وتاريخ النهاية.', 'Choose the start and end dates.'],
  lease_rent: ['اكتب الإيجار السنوي بالريال، بخانتين عشريتين على الأكثر.', 'Write the yearly rent in SAR, with at most two decimals.'],
  lease_cycle: ['اختر كم مرة يُدفع الإيجار.', 'Choose how often rent is paid.'],
  lease_amounts: ['اكتب المبالغ بالريال، بخانتين عشريتين على الأكثر.', 'Write the amounts in SAR, with at most two decimals.'],
  lease_duplicate: ['عقد آخر يحمل هذا الرقم.', 'Another lease has this number.'],
  enquiry_source: ['اختر من أين جاء الاستفسار.', 'Choose where the enquiry came from.'],
  enquiry_not_found: ['هذا الاستفسار غير متاح.', 'This enquiry is not available.'],
  enquiry_status: ['اختر: تم التواصل أو فُقد.', 'Choose contacted or lost.'],
  viewing_time: ['اختر الوقت.', 'Choose the time.'],
  viewing_not_found: ['هذه المعاينة غير متاحة.', 'This viewing is not available.'],
  viewing_status: ['اختر ما حدث.', 'Choose what happened.'],
  viewing_state: ['سُجّلت هذه المعاينة من قبل.', 'This viewing was already recorded.'],
  application_not_found: ['هذا الطلب غير متاح.', 'This application is not available.'],
  application_state: ['قُرّر في هذا الطلب من قبل.', 'This application was already decided.'],
  application_decision: ['اختر: اعتماد أو رفض أو سحب.', 'Choose approve, reject or withdraw.'],
  lease_number: ['اكتب رقم العقد.', 'Write the lease number.'],
  application_used: ['لهذا الطلب عقد من قبل.', 'This application already has a lease.'],
  lease_state: ['لا يسمح وضع هذا العقد بهذه الخطوة.', 'This lease is not in a state that allows this step.'],
  version_state: ['لا توجد مسودة لإرسالها.', 'There is no draft to submit.'],
  ejar_duplicate: ['عقد آخر يحمل رقم إيجار هذا.', 'Another lease has this Ejar number.'],
  lease_number_taken: ['عقد آخر يحمل هذا الرقم؛ اكتب رقمًا آخر أو اتركه فارغًا ليُرقَّم تلقائيًا.', 'Another lease has this number; write another or leave it empty for an automatic one.'],
  lease_too_early: ['يبدأ العقد بعد أكثر من 30 يوماً من اليوم.', 'The lease starts more than 30 days from now.'],
  move_in_done: ['سُجّل دخول المستأجر من قبل.', 'The move-in was already recorded.'],
  move_out_done: ['سُجّل خروج المستأجر من قبل.', 'The move-out was already recorded.'],
  lease_party_role: ['اختر الشخص ودوره في العقد.', 'Choose the person and their role on the lease.'],
  inspection_not_found: ['هذا الفحص غير متاح.', 'This inspection is not available.'],
  inspection_kind: ['اختر نوع الفحص.', 'Choose the kind of inspection.'],
  inspection_exists: ['لهذا العقد هذا الفحص من قبل.', 'This lease already has this inspection.'],
  template_missing: ['لا توجد قائمة فحص لهذا النوع.', 'There is no checklist for this kind of inspection.'],
  template_items: ['لكل بند مفتاحه واسم بالعربية وآخر بالإنجليزية.', 'Each item needs its own key and an Arabic and an English name.'],
  inspection_state: ['هذا الفحص مغلق.', 'This inspection is closed.'],
  inspection_results: ['في الفحص نتيجة غير معروفة؛ اختر من النتائج المعروضة.', 'The inspection has an unknown result; choose one of the results shown.'],
  inspection_outcome: ['اختر ما تحتاجه الوحدة بعد الفحص.', 'Choose what the unit needs next.'],
  import_size: ['الاستيراد من صف واحد إلى 2000 صف.', 'An import has 1 to 2000 rows.'],
  import_name: ['اكتب اسم الملف.', 'Name the file.'],
  import_not_found: ['هذا الاستيراد غير متاح.', 'This import is not available.'],
  import_state: ['طُبّق هذا الاستيراد أو أُلغي من قبل.', 'This import was already applied or reverted.'],
  receipt_over_allocated: ['ما وُزّع أكثر من مبلغ الإيصال.', 'More was allocated than the receipt covers.'],
  due_over_allocated: ['ما وُزّع على الاستحقاق أكثر من مبلغه.', 'More was allocated than the due is.'],
  unknown_account: ['الحساب غير معروف في دليل الحسابات.', 'The account is not in the chart of accounts.'],
  no_owner_on_date: ['لا يوجد مالك مسجّل لهذه الوحدة في ذلك اليوم.', 'No owner is recorded for this unit on that day.'],
  due_not_found: ['أحد الاستحقاقات المختارة ليس على هذا العقد.', 'One of the chosen dues is not on this lease.'],
  not_moved_in: ['لم يسكن المستأجر هذه الوحدة، فلا تسليم لها.', 'The tenant never moved in, so there is nothing to hand back.'],
  lease_renewed: ['جُدِّد هذا العقد من قبل.', 'This lease was already renewed.'],
  renew_later_lease: ['عقد آخر يأتي بعد هذا العقد في الوحدة؛ لا يُجدَّد.', 'Another lease comes after this one on the unit, so it is not renewed.'],
  renew_too_late: ['غادر المستأجر، أو انتهى العقد قبل أكثر من 60 يوماً؛ أنشئ عقداً جديداً.', 'The tenant has left, or the lease ended more than 60 days ago; create a new lease.'],
  renew_state: ['يُجدَّد العقد المعتمد أو الساري أو المنتهي حديثاً فقط.', 'Only an approved, running or recently ended lease is renewed.'],
  deposit_with_renewal: ['يستمر المستأجر بعقد التجديد؛ يُسوّى التأمين عند مغادرته.', 'The tenant continues under the renewal; the deposit is settled when they leave.'],
  renewal_not_started: ['يبدأ التجديد في يومه الأول، لا قبله.', 'A renewal starts on its first day, not before.'],
  renew_amendment_waiting: ['تعديل على هذا العقد ينتظر الاعتماد؛ اعتمده أو ارفضه أولاً، ثم جدّد.', 'A change to this lease waits for approval; approve or reject it first, then renew.'],
  lease_continued: ['يستمر المستأجر بعقد التجديد؛ يُسجَّل خروجه وفحص التسليم من آخر عقد.', 'The tenant continues under the renewal; the move-out and its inspection are recorded on the last lease.'],
  deposit_split: ['التأمين محتجز على أكثر من عقد في هذه الإقامة؛ سوِّ كل جزء من صفحة عقده.', 'The deposit is held on more than one lease of this stay; settle each part from its lease page.'],
  other_lease_in: ['عقد آخر لهذه الوحدة ساري ومستأجره ساكن فيها؛ لا يُسجَّل التسليم.', 'Another lease on this unit is running with its tenant in; the move-out is not recorded.'],
  end_day: ['يوم الإنهاء من بداية العقد حتى اليوم.', 'The end day is from the lease’s start to today.'],
  move_out_fields: ['بيانات التسليم ناقصة. أغلق المهمة وافتحها من جديد.', 'The move-out details are incomplete. Close the task and open it again.'],
  move_in_fields: ['بيانات الاستلام ناقصة. أغلق المهمة وافتحها من جديد.', 'The move-in details are incomplete. Close the task and open it again.'],
  unit_occupied: ['مستأجر آخر ما زال ساكناً في الوحدة؛ سجّل خروجه أولاً.', 'Another tenant is still in this unit; record their move-out first.'],
  fee_refund_returned: ['رُدّ هذا السند للمستأجر، فلا يُعكس؛ اطلب تصحيحه ممن يدير مالية الأملاك.', 'This receipt was refunded to the tenant, so it cannot be reversed; ask whoever manages Property finance to correct it.'],
  refund_amount: ['مبلغ الرد يجب أن يكون أكبر من صفر ولا يزيد على المدفوع.', 'The refund must be more than 0 and no more than what was paid.'],
  refund_paid_on: ['اكتب يوم الرد للمستأجر، ولا يكون بعد اليوم.', 'Write the day the tenant was paid back, not after today.'],
  refund_reference: ['اكتب مرجع تحويل الرد.', 'Write the refund transfer’s reference.'],
  credit_note_required: ['تُعاد ضريبة مع هذا الرد؛ اكتب رقم الإشعار الدائن الذي أصدرته.', 'VAT goes back with this refund; write the number of the credit note you issued.'],
  refund_not_posted: ['مال هذا الاستحقاق غير مسجّل في الدفاتر؛ صحّحه في مالية الأملاك أولاً.', 'This due’s money is not in the books; correct it in Property finance first.'],
  refund_decided: ['قُرّر هذا الاسترداد من قبل.', 'This refund was already decided.'],
  refund_decision: ['اختر: تم الرد للمستأجر، أو يبقى للمالك.', 'Choose: refunded to the tenant, or kept for the owner.'],
  refund_not_flagged: ['هذا الاستحقاق ليس بانتظار مراجعة الاسترداد.', 'This due is not waiting for a refund review.'],
  lease_cancelled: ['العقد ملغى، فلا تُسجّل عليه دفعة.', 'The lease is cancelled, so no payment is recorded on it.'],
  allocation_amount: ['راجع المبالغ الموزعة.', 'Check the amounts allocated.'],
  receipt_not_found: ['هذا الإيصال غير متاح.', 'This receipt is not available.'],
  payment_date: ['اختر يوم الاستلام؛ لا يكون في المستقبل.', 'Choose the day it was received; it cannot be in the future.'],
  payment_method: ['اختر طريقة الدفع.', 'Choose how it was paid.'],
  receipt_state: ['لا يُتحقق إلا من إيصال ينتظر التحقق.', 'Only a receipt waiting for verification can be verified.'],
  nothing_due: ['لا شيء مستحق على هذا العقد.', 'Nothing is open on this lease.'],
  promise_fields: ['اكتب المبلغ واليوم الموعود.', 'Write the amount and the day promised.'],
  promise_state: ['هذا الوعد ليس مفتوحاً.', 'This promise is not open.'],
  promise_status: ['اختر: وُفي أو أُخلف أو أُلغي.', 'Choose kept, broken or cancelled.'],
  dispute_fields: ['اكتب المبلغ وما يعترض عليه المستأجر.', 'Write the amount and what the tenant disputes.'],
  dispute_state: ['هذا الاعتراض ليس مفتوحاً.', 'This dispute is not open.'],
  settlement_over: ['المبلغ أكبر مما يمكن دفعه للمالك الآن.', 'The amount is more than the owner can be paid now.'],
  settlement_not_found: ['هذه التسوية غير متاحة.', 'This settlement is not available.'],
  settlement_state: ['هذه الدفعة لم تعد تنتظر الاعتماد.', 'This payment is no longer waiting for approval.'],
  settlement_over_statement: ['المبلغ أكبر من الرصيد الختامي في كشف الحساب.', 'The amount is more than the statement closing balance.'],
  statement_not_found: ['كشف الحساب هذا غير متاح.', 'This statement is not available.'],
  statement_paid: ['لهذا الكشف دفعة قائمة. افتحها أو ألغها أولاً.', 'This statement already has a live payment. Open it, or cancel it first.'],
  opening_fields: ['اكتب المبلغ واليوم الذي كان فيه.', 'Write the amount and the day it stood.'],
  opening_kind: ['اختر نوع الرصيد.', 'Choose the kind of balance.'],
  opening_state: ['هذا الرصيد لا ينتظر الاعتماد.', 'This balance is not waiting for sign-off.'],
  period_value: ['اختر شهراً.', 'Choose a month.'],
  period_not_over: ['يُقفل الشهر بعد انتهائه.', 'A month closes after it ends.'],
  dues_not_accrued: ['أدخل استحقاقات الإيجار لهذا الشهر في الدفاتر أولاً.', 'Put the rent due in this month into the books first.'],
  period_state: ['هذا الشهر غير مقفل.', 'This month is not closed.'],
  capability_status: ['اختر الحالة.', 'Choose the status.'],
  capability_source: ['اذكر من أين جاءت هذه الإجابة (إيجار أو غيره).', 'Say where this answer comes from (Ejar or elsewhere).'],
  capability_not_found: ['عملية غير معروفة.', 'Unknown operation.'],
  ejar_operation: ['اختر خطوة إيجار.', 'Choose the Ejar step.'],
  ejar_operation_not_found: ['خطوة إيجار هذه غير متاحة.', 'This Ejar step is not available.'],
  ejar_outcome: ['اختر ما يظهر في إيجار.', 'Choose what Ejar shows.'],
  user_not_found: ['ادعُ الشخص أولاً.', 'Invite the person first.'],
  portal_audience: ['اختر: مالك أو مستأجر أو مقاول.', 'Choose owner, tenant or contractor.'],
  portal_linked: ['هذا الدخول مرتبط بشخص آخر.', 'This sign-in is linked to another person.'],
  portal_not_linked: ['لا يملك هذا الشخص دخولاً للبوابة.', 'This person has no portal sign-in.'],
  quote_fields: ['اكتب المبلغ وما يشمله العمل.', 'Write the amount and what the work covers.'],
  // Contract requests (20261205140000).
  request_shape: ['تحقق من المباني والوحدات في الطلب: لكل منها مفتاح خاص، ولكل وحدة مبنى من مباني الطلب.', 'Check the request’s buildings and units: each has its own key, and each unit’s building is one of the request’s.'],
  request_owner: ['اختر مالكاً مسجلاً أو اكتب اسم المالك الجديد.', 'Choose an owner on file or write the new owner’s name.'],
  request_owner_on_file: ['هذا المالك مسجل في الأشخاص؛ اختره بدلاً من كتابته من جديد.', 'This owner is already in People; choose them instead of typing them again.'],
  request_size: ['يتسع الطلب لعشرين مبنى ومئتي وحدة على الأكثر.', 'A request holds up to 20 buildings and 200 units.'],
  request_unit_state: ['اختر لكل وحدة: مؤجرة، أو شاغرة جاهزة، أو تحتاج تجهيزاً.', 'Choose for each unit: leased, vacant and ready, or needs preparation.'],
  contract_request_not_found: ['طلب التعاقد هذا غير متاح.', 'This contract request is not available.'],
  contract_request_state: ['هذا الطلب مغلق: اعتُمد أو رفضه المالك.', 'This request is closed: it was approved or the owner declined.'],
  request_change_note: ['اكتب ما الذي تغيّر في هذه النسخة.', 'Write what changed in this version.'],
  request_not_cleared: ['لم تعتمد الشؤون القانونية هذه النسخة بعد.', 'Legal has not cleared this version yet.'],
  request_responsibility_date: ['اختر تاريخ بدء مسؤولية المكتب.', 'Choose the date the office takes responsibility.'],
  request_not_signed: ['ارفع النسخة الموقعة من هذه النسخة أولاً.', 'Upload the signed copy of this version first.'],
  handoff_not_for_legal: ['هذه الإحالة ليست للشؤون القانونية.', 'This handoff is not for Legal.'],
  workspace_off: ['مساحة الشؤون القانونية غير مفعّلة بعد.', 'The Legal workspace is not switched on yet.'],
  file_required: ['أرفق الملف.', 'Attach the file.'],
  request_start_step: ['اختر خطوة البدء وهل تمت.', 'Choose a start step and whether it is done.'],
  rules_contract_clauses: ['البنود القياسية نص لا يتجاوز 20,000 حرف.', 'The standard clauses are text of up to 20,000 characters.'],
};

/** What any refusal without its own words says: what went wrong, what is safe, what to do. */
export const UNKNOWN_ERROR: [string, string] = ['تعذّر الاتصال. بياناتك لم تتغير. حاول مرة أخرى.', 'Could not reach the server. Nothing changed. Try again.'];
/** A coded refusal ("<code>: …") that has no words of its own yet: the database said no, and nothing was saved. */
export const REFUSED_ERROR: [string, string] = ['رفضت قاعدة البيانات هذا التغيير؛ لم يُحفظ شيء.', 'The database refused this change; nothing was saved.'];

/** Whether a refusal code has words of its own (the test that every migration code is worded reads this). */
export function hasWords(code: string): boolean {
  return Boolean(ERRORS[code] ?? MORE_ERRORS[code] ?? GROUNDWORK_ERRORS[code]);
}

export function pmError(e: unknown, isAr: boolean): string {
  const raw = e instanceof Error ? e.message : String(e);
  const code = raw.split(':')[0]?.trim() ?? '';
  const rest = raw.slice(raw.indexOf(':') + 1).trim();
  const known = ERRORS[code] ?? MORE_ERRORS[code];
  // A handoff or party refusal from the shared groundwork has its words there. Nothing is shown raw (W4, W5): a coded
  // refusal without words says the database refused it; anything else (a lost connection) says so and to try again.
  if (!known) return GROUNDWORK_ERRORS[code] ? groundworkError(e, isAr) : /^[a-z][a-z0-9_]*:/.test(raw) ? REFUSED_ERROR[isAr ? 0 : 1] : UNKNOWN_ERROR[isAr ? 0 : 1];
  const detail = ERROR_DETAILS[code]?.[rest];
  if (detail) return detail[isAr ? 0 : 1];
  if (code === 'state_blocked') return `${known[isAr ? 0 : 1]} ${rest.split(',').map((b) => word(BLOCKERS, b, isAr)).join(isAr ? '، ' : ', ')}`;
  if (code === 'completion_evidence') return `${known[isAr ? 0 : 1]} ${isAr ? 'ينقص' : 'Missing'}: ${rest.split(',').map((m) => word(MISSING_ITEMS, m.trim(), isAr)).join(isAr ? '، ' : ', ')}.`;
  if (code === 'inspection_incomplete') return `${known[isAr ? 0 : 1]} ${rest}`;
  if (code === 'route_committed') {
    if (rest.startsWith('Procurement')) {
      const order = /ordered it as (\S+),/.exec(rest)?.[1];
      const what = order && order !== 'an' ? order : '';
      return isAr ? `أصدرت المشتريات أمر الشراء${what ? ` ${what}` : ''}، فيبقى الطلب كما هو: أكمله.`
        : `Procurement has ordered it${what ? ` (order ${what})` : ''}, so the repair stays as it is: complete it.`;
    }
    if (rest.startsWith('Finance')) {
      // The bill's own number when Finance's bill has one (R26-U-5).
      const bill = /approved bill (.+?), so the repair/.exec(rest)?.[1];
      const named = bill && bill !== 'without a number' ? bill : '';
      return isAr ? `اعتمدت المالية الفاتورة${named ? ` ${named}` : ''}، فيبقى الطلب كما هو: أكمله.`
        : `Finance has approved the bill${named ? ` ${named}` : ''}, so the repair stays as it is: complete it.`;
    }
  }
  // The lease whose tenant is still in, named as route_committed names its order (BW-MI-2).
  if (code === 'unit_occupied') {
    const lease = /lease (\S+) is still in/.exec(rest)?.[1];
    if (lease) return isAr ? `مستأجر العقد ${lease} ما زال ساكناً في الوحدة؛ سجّل خروجه أولاً.` : `The tenant of lease ${lease} is still in this unit; record their move-out first.`;
  }
  if (code === 'route_acted_on') {
    const number = /acted on it as (\S+);/.exec(rest)?.[1];
    if (rest.startsWith('Procurement')) {
      const what = number && number !== 'a' ? number : '';
      return isAr ? `تصرّفت المشتريات في هذه الإحالة${what ? ` (طلب الشراء ${what})` : ''}؛ اطلب منهم إلغاءه هناك، ثم عُد إليه هنا.`
        : `Procurement already acted on it${what ? ` (request ${what})` : ''}; ask them to cancel it there, then come back here.`;
    }
    if (rest.startsWith('Finance')) {
      return isAr ? 'تصرّفت المالية في هذه الإحالة (سجّلت لها فاتورة)؛ اطلب منهم إلغاء الفاتورة هناك، ثم عُد إليه هنا.'
        : 'Finance already acted on it (it registered a bill); ask them to cancel the bill there, then come back here.';
    }
  }
  // The person already on file is named, so the user can tell whether it is the buyer.
  if (code === 'buyer_phone_on_file' || code === 'buyer_phone_linked') {
    const who = rest.split(' has this phone')[0]?.trim();
    return who && who !== 'Someone in People' ? `${known[isAr ? 0 : 1]} (${who})` : known[isAr ? 0 : 1];
  }
  // The amounts after the colon: the repair's bills together, and the approved quote or what is billed.
  const amounts = [...rest.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]);
  if (code === 'bill_over_approved' && amounts.length >= 2) {
    return `${known[isAr ? 0 : 1]} ${isAr ? `(المجموع ${amounts[0]}، والمعتمد ${amounts[1]}\u00a0ر.س\u061c)` : `(together SAR\u00a0${amounts[0]}, approved SAR\u00a0${amounts[1]})`}`;
  }
  if (code === 'bill_partly_paid' && amounts.length >= 1) {
    return `${known[isAr ? 0 : 1]} ${isAr ? `(مدفوع ${amounts[0]}\u00a0ر.س\u061c)` : `(paid SAR\u00a0${amounts[0]})`}`;
  }
  if (code === 'charge_over' && amounts.length >= 1) {
    return `${known[isAr ? 0 : 1]} ${isAr ? `(فُوتر ${amounts[0]}\u00a0ر.س\u061c)` : `(billed SAR\u00a0${amounts[0]})`}`;
  }
  if (code === 'quote_below_billed' && amounts.length >= 1) {
    return `${known[isAr ? 0 : 1]} ${isAr ? `(فُوتر ${amounts[0]}\u00a0ر.س\u061c)` : `(billed SAR\u00a0${amounts[0]})`}`;
  }
  return known[isAr ? 0 : 1];
}
