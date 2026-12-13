import { money } from '@/components/ui/standard/format';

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
  basis_review_required: ['راجع أساس العمولة قبل اعتمادها.', 'Review the commission’s basis before approving it.'],
  basis_value: ['قيمة الصفقة يجب أن تكون أكبر من صفر.', 'The deal value must be above zero.'],
  basis_percent: ['العمولة من ٠ إلى ١٠٠٪.', 'The commission is 0 to 100 percent.'],
  recovery_state: ['لا يوجد قرار استرداد بانتظار هذه العمولة.', 'This commission has no recovery decision waiting.'],
  recovery_outcome: ['اختر: تُسترد من الوسيط أو تبقى مصروفة.', 'Choose to recover it from the broker or keep it paid.'],
  // Broker portal: mandates, links, files
  mandate_dates: ['اختر يوم انتهاء لم يمضِ، خلال سنتين من البداية.', 'Choose an end day that has not passed, within two years of the start.'],
  mandate_prices: ['حدد هل تظهر الأسعار، وأن يكون آخر يوم لها ضمن مدة التفويض.', 'Choose whether prices show, and keep their last day within the mandate.'],
  mandate_not_found: ['هذا التفويض لم يعد موجوداً.', 'This mandate no longer exists.'],
  mandate_ended: ['انتهى هذا التفويض من قبل.', 'This mandate has already ended.'],
  no_mandate: ['أعطِ الوسيط مشروعاً أولاً.', 'Give the broker a project first.'],
  link_days: ['مدة الرابط من ١ إلى ٣٦٥ يوماً.', 'A link lasts 1 to 365 days.'],
  link_not_found: ['هذا الرابط لم يعد موجوداً.', 'This link no longer exists.'],
  link_revoked: ['سُحب هذا الرابط من قبل.', 'This link was already withdrawn.'],
  file_section: ['اختر أين يظهر الملف.', 'Choose where the file shows.'],
  file_not_in_project: ['هذا الملف ليس من ملفات المشروع.', 'This file is not one of the project’s files.'],
  file_not_shareable: ['هذا الملف مؤرشف أو مقيّد أو ممنوع إرساله.', 'This file is archived, restricted or marked not for sending.'],
  file_approved: ['هذا الملف معتمد من قبل.', 'This file is already approved.'],
  file_not_found: ['هذا الاعتماد لم يعد موجوداً.', 'This approval no longer exists.'],
  // Registration requests
  request_not_found: ['هذا الطلب لم يعد موجوداً.', 'This request no longer exists.'],
  request_decided: ['تم البتّ في هذا الطلب من قبل.', 'This request has already been decided.'],
  request_pending: ['لدى هذا الوسيط طلب ينتظر المراجعة لهذا العميل والمشروع.', 'This broker already has a request waiting for this client and project.'],
  conflict_resolution_required: ['للعميل وسيط آخر: اختر استبدال تسجيله أو ارفض هذا الطلب.', 'Another broker has this client: choose to replace that registration or reject this request.'],
  client_name: ['اكتب اسم العميل.', 'Write the client’s name.'],
  client_phone: ['اكتب رقم جوال صحيحاً للعميل.', 'Write a valid phone number for the client.'],
  // Paying a commission
  commission_not_due: ['لم تُستحق هذه العمولة بعد: الإفراغ لم يكتمل.', 'This commission is not due yet: the title transfer is not done.'],
  payment_proof: ['اكتب مرجع الصرف أو أرفق الإيصال.', 'Write the payment reference or attach the receipt.'],
  rules_commission_due: ['اختر متى تُستحق العمولة.', 'Choose when a commission is due.'],
  // Campaign results
  report_period: ['اختر فترة لا تتجاوز سنة.', 'Choose a period of up to a year.'],
  report_model: ['اختر أول تواصل أو آخر تواصل.', 'Choose first or last touch.'],
  record_not_found: ['اختر زيارة أو حجزاً.', 'Choose a visit or a reservation.'],
  campaign_not_found: ['اختر حملة.', 'Choose a campaign.'],
  meta_campaign: ['اكتب رقم حملة ميتا.', 'Write a Meta campaign number.'],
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
  void_settled: ['هذا المبلغ مُسترد أو محتجز أو بانتظار الاعتماد؛ ارفض الخطوة أو اعكسها أولاً.', 'This money was already refunded or kept, or is waiting; reject or reverse that step first.'],
  // A cancelled deal's money (docs/sales/deal-money.md)
  money_decision_required: ['في هذه الصفقة مبلغ مدفوع. قرّر أولاً: استرداد المبلغ، أو عدم الاسترداد مع السبب.', 'This deal has money paid. Decide first: refund it, or keep it with the reason.'],
  money_decision: ['اختر ما يحدث للمبلغ.', 'Choose what happens to the money.'],
  money_decided: ['سبق أن تقرر مصير مبلغ هذه الصفقة؛ حدّث الصفحة.', 'This deal’s money was already decided on; reload it.'],
  money_nothing: ['لا يوجد مبلغ متبقٍ لتقرير مصيره.', 'There is nothing left to decide on.'],
  money_amount: ['اكتب المبلغ بالريال، بخانتين عشريتين كحد أقصى.', 'Write the amount in SAR, with at most two decimals.'],
  money_state: ['تغيّرت حالة هذه الخطوة؛ حدّث الصفحة.', 'This step’s status has changed; reload it.'],
  money_history: ['الخطوات المسجلة لا تُعدَّل ولا تُحذف؛ اعكسها مع السبب.', 'Recorded steps are not edited or deleted; reverse them with a reason.'],
  move_not_ready: ['نقل المبلغ إلى وحدة أخرى غير متاح بعد.', 'Moving money to another unit is not available yet.'],
  move_target: ['اختر حجزاً آخر للعميل نفسه.', 'Choose another reservation of the same client.'],
  move_target_closed: ['هذا الحجز لم يعد مفتوحاً؛ اختر غيره.', 'That reservation is no longer open; choose another one.'],
  move_transfer: ['الوحدتان في مشروعين مختلفين؛ اكتب مرجع التحويل البنكي بين حسابيهما.', 'The two units are in different projects; write the reference of the bank transfer between their accounts.'],
  move_choose: ['اختر أولاً الصفقة التي ينتقل إليها المبلغ.', 'Choose the deal this money goes to first.'],
  move_in_use: ['هذا المبلغ عربون لحجز مؤكد؛ ألغِ ذلك الحجز أولاً.', 'This money is the deposit of a confirmed reservation; cancel that one first.'],
  move_spent: ['هذا المبلغ مُسترد أو محتجز أو منقول في الصفقة الأخرى، أو بانتظار إجراء فيها.', 'This money was already refunded, kept or moved on the other deal, or waits there.'],
  payment_moved: ['جاء هذا المبلغ من صفقة أخرى؛ اعكس النقل من هناك.', 'This money came from another deal; reverse the move there.'],
  deduction_type: ['اختر سبب الخصم.', 'Choose what the deduction is for.'],
  received_amount: ['اكتب المبلغ الذي وصل فعلاً، من صفر إلى سعر الصفقة.', 'Write how much really arrived, from 0 to the deal’s price.'],
  received_note: ['اكتب كيف عرفت المبلغ الذي وصل؛ سيراجعه زميل آخر.', 'Write how you know the amount that arrived; a colleague checks it.'],
  deposit_waiting: ['يلزم أولاً أن يوافق زميل على المبلغ الذي وصل.', 'A colleague has to agree to the amount that arrived first.'],
  reversal_waiting: ['في هذه الصفقة دفعة معكوسة؛ يوافق زميل على عكسها أو تُسجَّل من جديد أولاً.', 'A payment was reversed on this deal; a colleague agrees to that, or it is recorded again, first.'],
  two_people_reversal: ['أنت من عكس هذه الدفعة أو قرّر مبلغ الصفقة؛ يوافق زميل آخر.', 'You reversed this payment or decided on the deal’s money; a colleague agrees to it.'],
  record_again: ['سجّل الدفعة المعكوسة من جديد بمبلغها نفسه.', 'Record the reversed payment again at its own amount.'],
  payee_refund: ['المستفيد للاسترداد فقط.', 'Only a refund has a payee.'],
  payee_reason: ['اكتب من يستلم المبلغ ولماذا ليس العميل.', 'Write who receives the money and why it is not the client.'],
  payee_fixed: ['اعتُمد المستفيد مع الطلب؛ لتغييره ارفض الطلب وقدّم طلباً جديداً.', 'Who receives the money was approved with the request; for somebody else, reject it and ask again.'],
  deposit_confirmed: ['أُكّد هذا العربون مع الحجز.', 'This deposit was confirmed with the reservation.'],
  deposit_used: ['خطوات هذه الصفقة تستخدم أكثر من ذلك؛ ارفضها أو اعكسها أولاً.', 'This deal’s steps already use more than that; reject or reverse them first.'],
  deal_open: ['ألغِ الحجز أولاً.', 'Cancel the reservation first.'],
  step_not_found: ['هذه الخطوة لم تعد موجودة.', 'This step no longer exists.'],
  not_yours: ['لا يسحب الطلب إلا من قدّمه.', 'Only the person who asked can withdraw it.'],
  two_people_request: ['أنت من طلب هذا؛ يعتمده زميل آخر.', 'You asked for this; a colleague approves it.'],
  two_people_pay: ['أنت من اعتمد هذا الاسترداد؛ يسجّل صرفه زميل آخر.', 'You approved this refund; a colleague records the payout.'],
  refund_two_people: ['اختر هل يلزم شخصان.', 'Choose whether two people are needed.'],
  request_required: ['حدّث الصفحة ثم حاول مرة أخرى.', 'Reload the page and try again.'],
  request_reused: ['سُجّل شيء آخر بهذا الطلب؛ حدّث الصفحة.', 'This request already recorded something else; reload the page.'],
  use_deal_money: ['الاسترداد أصبح في بطاقة مبلغ العميل؛ حدّث الصفحة.', 'Refunds are on the client’s money card now; reload the page.'],
  // Collection rules
  rules_grace: ['أيام السماح من ٠ إلى ٩٠.', 'Grace days are 0 to 90.'],
  rules_interval: ['الفاصل من ١ إلى ٢٤ شهراً.', 'The interval is 1 to 24 months.'],
  rules_switch: ['اختر نعم أو لا.', 'Choose yes or no.'],
  rules_methods: ['كل طريقة دفع تحتاج اسماً بالعربية والإنجليزية، ومن ١ إلى ١٢ طريقة.', 'Keep 1 to 12 payment methods, each with an Arabic and an English name.'],
  rules_reminder_days: ['أيام التذكير أعداد صحيحة من ٠ إلى ٣٦٥، بحد أقصى ستة.', 'Reminder days are up to six whole numbers from 0 to 365.'],
};

/** Refusals that carry numbers from SQL: the database's figures, in the person's words. */
/** An amount the database wrote inside its refusal, in the app's shared format. */
const sum = (figure: string | undefined, isAr: boolean) => money(Number((figure ?? '').replace(/,/g, '')), isAr ? 'ar' : 'en');
const FIGURES: Record<string, (n: string[], isAr: boolean) => string> = {
  schedule_total: (n, isAr) => (isAr ? `مجموع الدفعات ${n[0]} والصفقة تحتاج ${n[1]}.` : `The instalments add up to ${n[0]}, and the deal needs ${n[1]}.`),
  payment_over: (n, isAr) => (isAr ? `المبلغ أكبر من المتبقي على هذه الدفعة (${n[0]}).` : `The payment is more than what is left on this instalment (${n[0]}).`),
  move_over: (n, isAr) => (isAr ? `المبلغ أكبر مما تحتاجه تلك الصفقة (${sum(n[0], isAr)}).` : `The amount is more than what that deal still needs (${sum(n[0], isAr)}).`),
  money_over: (n, isAr) => (isAr ? `المبلغ أكبر من المتاح (${sum(n[0], isAr)}).` : `The amount is more than what is available (${sum(n[0], isAr)}).`),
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
