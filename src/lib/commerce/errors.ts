/**
 * The database refuses with a stable code before a colon ("payment_over: …",
 * WS4xx, migrations 20261102200000-200200). This puts the refusal in the
 * person's language. A message with no known code is shown as it came, so a
 * refusal is never hidden or reworded into something it is not.
 */
const WORDS: Record<string, [string, string]> = {
  sign_in_required: ['سجّل الدخول أولاً.', 'Sign in first.'],
  permission_required: ['لا تملك صلاحية هذا الإجراء.', 'You do not have permission for this.'],
  unknown_action: ['إجراء غير معروف.', 'Unknown action.'],
  unknown_window: ['عرض غير معروف.', 'Unknown view.'],
  stale: ['غيّر شخص آخر هذه البيانات؛ حدّث الصفحة أولاً.', 'Someone else changed this; reload it first.'],
  reason_required: ['اكتب السبب.', 'Write the reason.'],
  date_future: ['لا يمكن أن يكون التاريخ في المستقبل.', 'The date cannot be in the future.'],
  // Brokers and registrations
  broker_name: ['اكتب اسم الوسيط.', 'Write the broker’s name.'],
  broker_company: ['اسم الشركة طويل جداً.', 'The company name is too long.'],
  broker_phone: ['اكتب رقم جوال صحيحاً.', 'Write a valid phone number.'],
  broker_licence: ['رقم رخصة فال طويل جداً.', 'The FAL licence number is too long.'],
  broker_status: ['اختر حالة الوسيط.', 'Choose the broker’s status.'],
  broker_commission: ['العمولة من ٠ إلى ١٠٠٪.', 'The commission is 0 to 100 percent.'],
  broker_duplicate: ['يوجد وسيط آخر بهذا الجوال أو برقم رخصة فال نفسه.', 'Another broker has this phone or FAL licence number.'],
  broker_not_found: ['هذا الوسيط لم يعد موجوداً.', 'This broker no longer exists.'],
  broker_not_active: ['هذا الوسيط غير نشط.', 'This broker is not active.'],
  client_not_found: ['اختر عميلاً موجوداً.', 'Choose an existing client.'],
  project_not_found: ['اختر مشروعاً.', 'Choose a project.'],
  client_out_of_scope: ['هذا العميل ليس من عملائك.', 'This client is not one of yours.'],
  already_registered: ['هذا الوسيط سجّل هذا العميل لهذا المشروع من قبل.', 'This broker already has this client for this project.'],
  client_has_broker: ['هذا العميل مسجّل لدى وسيط آخر.', 'This client is already registered with another broker.'],
  registration_not_found: ['هذا التسجيل لم يعد موجوداً.', 'This registration no longer exists.'],
  registration_ended: ['انتهى هذا التسجيل من قبل.', 'This registration has already ended.'],
  rules_valid_days: ['مدة التسجيل من ١ إلى ٣٦٥٠ يوماً.', 'A registration stays valid for 1 to 3650 days.'],
  rules_multiple_brokers: ['حدد هل يمكن أن يكون للعميل أكثر من وسيط.', 'Choose whether a client can have more than one broker.'],
  rules_commission: ['العمولة الافتراضية من ٠ إلى ١٠٠٪.', 'The default commission is 0 to 100 percent.'],
  // Commissions
  commission_not_found: ['هذه العمولة لم تعد موجودة.', 'This commission no longer exists.'],
  commission_state: ['لا يمكن تنفيذ هذا الإجراء في حالة العمولة الحالية.', 'This cannot be done in the commission’s current state.'],
  // Schedules
  deal_not_found: ['هذه الصفقة غير متاحة.', 'This deal is not available.'],
  confirm_first: ['أكّد الحجز أولاً.', 'Confirm the reservation first.'],
  reservation_closed: ['هذا الحجز ملغي أو منتهٍ.', 'This reservation is cancelled or expired.'],
  no_deal_value: ['لا توجد قيمة صفقة على هذا الحجز.', 'The reservation has no deal value.'],
  no_plan: ['لا توجد خطة دفع لهذه الوحدة؛ أدخل الجدول يدوياً.', 'This unit has no payment plan; enter the schedule by hand.'],
  plan_not_found: ['اختر إحدى خطط الدفع للوحدة.', 'Choose one of the unit’s payment plans.'],
  plan_not_100: ['يجب أن يكون مجموع نسب الخطة ١٠٠٪.', 'The plan’s percentages must add up to 100.'],
  plan_counts: ['عدد الدفعات من ١ إلى ١٢٠.', 'The number of instalments is 1 to 120.'],
  handover_date_required: ['اختر تاريخ التسليم.', 'Choose the handover date.'],
  fee_exceeds_deal: ['رسوم الحجز تغطي قيمة الصفقة كلها.', 'The reservation fee covers the whole deal.'],
  schedule_rows: ['الجدول من ١ إلى ٢٤٠ دفعة.', 'A schedule has 1 to 240 instalments.'],
  schedule_source: ['حدد طريقة إنشاء الجدول.', 'Choose how the schedule was made.'],
  schedule_amount: ['كل دفعة تحتاج مبلغاً بالريال، بخانتين عشريتين كحد أقصى.', 'Each instalment needs an amount in SAR, with at most two decimals.'],
  schedule_date: ['كل دفعة تحتاج تاريخ استحقاق.', 'Each instalment needs a due date.'],
  amount_below_paid: ['لا يمكن أن تقل الدفعة عما سُدّد منها.', 'An instalment cannot be less than what was paid on it.'],
  row_has_payments: ['لا يمكن حذف دفعة عليها مبالغ مسجلة.', 'An instalment with payments cannot be removed.'],
  // Payments
  instalment_not_found: ['هذه الدفعة لم تعد موجودة.', 'This instalment no longer exists.'],
  instalment_settled: ['هذه الدفعة مسددة أو معفاة.', 'This instalment is already settled.'],
  instalment_not_waived: ['هذه الدفعة غير معفاة.', 'This instalment is not waived.'],
  payment_amount: ['اكتب المبلغ بالريال، بخانتين عشريتين كحد أقصى.', 'Write the amount in SAR, with at most two decimals.'],
  payment_date: ['اختر تاريخ الدفع.', 'Choose the payment date.'],
  payment_method: ['اختر طريقة الدفع.', 'Choose how it was paid.'],
  payment_reference: ['طريقة الدفع هذه تحتاج رقماً مرجعياً.', 'This payment method needs a reference.'],
  payment_voided: ['عُكست هذه الدفعة من قبل.', 'This payment was already reversed.'],
  receipt_missing: ['ارفع الإيصال مرة أخرى.', 'Upload the receipt again.'],
  // Collection rules
  rules_grace: ['أيام السماح من ٠ إلى ٩٠.', 'Grace days are 0 to 90.'],
  rules_interval: ['الفاصل من ١ إلى ٢٤ شهراً.', 'The interval is 1 to 24 months.'],
  rules_switch: ['اختر نعم أو لا.', 'Choose yes or no.'],
  rules_methods: ['كل طريقة دفع تحتاج اسماً بالعربية والإنجليزية، ومن ١ إلى ١٢ طريقة.', 'Keep 1 to 12 payment methods, each with an Arabic and an English name.'],
  rules_reminder_days: ['أيام التذكير أعداد صحيحة من ٠ إلى ٣٦٥، بحد أقصى ستة.', 'Reminder days are up to six whole numbers from 0 to 365.'],
};

/** Refusals that carry numbers from SQL: the database's figures, in the person's words. */
const FIGURES: Record<string, (n: string[], isAr: boolean) => string> = {
  schedule_total: (n, isAr) => (isAr ? `مجموع الدفعات ${n[0]} والصفقة تحتاج ${n[1]}.` : `The instalments add up to ${n[0]}, and the deal needs ${n[1]}.`),
  payment_over: (n, isAr) => (isAr ? `المبلغ أكبر من المتبقي على هذه الدفعة (${n[0]}).` : `The payment is more than what is left on this instalment (${n[0]}).`),
};

export function commerceError(e: unknown, isAr: boolean): string {
  const raw = e instanceof Error ? e.message : String(e);
  const at = raw.indexOf(':');
  if (at <= 0) return raw;
  const code = raw.slice(0, at).trim();
  const rest = raw.slice(at + 1);
  const figures = FIGURES[code];
  if (figures) return figures(rest.match(/\d[\d.,]*\d|\d/g) ?? [], isAr);
  const word = WORDS[code];
  return word ? word[isAr ? 0 : 1] : raw;
}
