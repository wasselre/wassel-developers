// Sales-process OUTCOME CATALOG — the single source of truth for every
// `call_result` (follow-up outcome) value the sales operating system can save.
//
// WHY THIS FILE EXISTS
//   The custom Follow-up Workspace, the sales-process config (DEFAULT_SALES_PROCESS),
//   the validators, and the model's `call_result` dropdown options must ALL agree
//   on the same set of outcome values. This catalog is that set. The Phase-1
//   migration appends every value here to the live `followups.call_result` options,
//   and `assertSalesProcessEnums()` fails loudly if the config ever references an
//   outcome that isn't in this catalog (and therefore can't be stored). Append-only:
//   the `value` strings are stable API names — never rename one that records use.
//
// Tone drives the outcome-button color in the Workspace (positive = green,
// neutral = gold, negative = red), matching the Wassel design system.

export type OutcomeTone = 'positive' | 'neutral' | 'negative';

export interface OutcomeCatalogEntry {
  /** Stable API value stored on `followups.call_result`. snake_case, never renamed. */
  value: string;
  label_ar: string;
  label_en: string;
  tone: OutcomeTone;
}

export const OUTCOME_CATALOG: readonly OutcomeCatalogEntry[] = [
  // --- existing live values (already in the model's call_result options) ---
  { value: 'interested', label_ar: 'مهتم', label_en: 'Interested', tone: 'positive' },
  { value: 'not_interested', label_ar: 'غير مهتم', label_en: 'Not Interested', tone: 'negative' },
  { value: 'no_answer', label_ar: 'لا يوجد رد', label_en: 'No Answer', tone: 'neutral' },
  // RETIRED 2026-07-30 — folded into `recontact_later`, which requires the same
  // reschedule date and fires the same `schedule_recontact` action. No longer in
  // any type's `allowed_outcomes`, so a rep cannot pick it; kept here (append-
  // only rule) because ~43 historical follow-ups still store it and the table,
  // the generic form, and reporting all need a label for those rows.
  { value: 'wrong_time', label_ar: 'الوقت غير مناسب', label_en: 'Wrong Time', tone: 'neutral' },
  { value: 'appointment_booked', label_ar: 'تم حجز موعد', label_en: 'Appointment Booked', tone: 'positive' },
  { value: 'rescheduled', label_ar: 'تمت إعادة الجدولة', label_en: 'Rescheduled', tone: 'neutral' },
  { value: 'attendance_confirmed', label_ar: 'تم تأكيد الحضور', label_en: 'Attendance Confirmed', tone: 'positive' },
  { value: 'appointment_cancelled', label_ar: 'تم إلغاء الموعد', label_en: 'Appointment Cancelled', tone: 'negative' },
  { value: 'recontact_later', label_ar: 'إعادة تواصل لاحقًا', label_en: 'Recontact Later', tone: 'neutral' },
  // --- new values appended by the Phase-1 migration ---
  { value: 'invalid_number', label_ar: 'رقم خاطئ', label_en: 'Invalid Number', tone: 'negative' },
  { value: 'duplicate', label_ar: 'مكرر', label_en: 'Duplicate', tone: 'negative' },
  { value: 'message_sent', label_ar: 'تم إرسال الرسالة', label_en: 'Message Sent', tone: 'neutral' }, // legacy — no longer a selectable outcome (see whatsapp_state)
  { value: 'message_replied', label_ar: 'تم الرد', label_en: 'Message Replied', tone: 'positive' }, // legacy — replaced by the real response outcomes
  { value: 'no_response', label_ar: 'لا يوجد رد', label_en: 'No Response', tone: 'neutral' }, // auto-set by the WhatsApp no-response escalation workflow
  { value: 'request_offer', label_ar: 'طلب عرض سعر', label_en: 'Request Offer', tone: 'positive' },
  { value: 'still_interested', label_ar: 'لا يزال مهتمًا', label_en: 'Still Interested', tone: 'positive' },
  { value: 'needs_financing_info', label_ar: 'يحتاج معلومات تمويل', label_en: 'Needs Financing Info', tone: 'neutral' },
  { value: 'family_discussion', label_ar: 'نقاش عائلي', label_en: 'Family Discussion', tone: 'neutral' },
  { value: 'offer_accepted', label_ar: 'قبول العرض', label_en: 'Offer Accepted', tone: 'positive' },
  { value: 'offer_rejected', label_ar: 'رفض العرض', label_en: 'Offer Rejected', tone: 'negative' },
  { value: 'waiting_decision', label_ar: 'بانتظار القرار', label_en: 'Waiting Decision', tone: 'neutral' },
  { value: 'payment_pending', label_ar: 'بانتظار الدفع', label_en: 'Payment Pending', tone: 'neutral' },
  { value: 'payment_received', label_ar: 'تم استلام الدفعة', label_en: 'Payment Received', tone: 'positive' },
  { value: 'sale_completed', label_ar: 'تم إتمام البيع', label_en: 'Sale Completed', tone: 'positive' },
  { value: 'documents_pending', label_ar: 'بانتظار المستندات', label_en: 'Documents Pending', tone: 'neutral' },
  { value: 'appointment_cancelled_rebook', label_ar: 'إلغاء الموعد - إعادة حجز', label_en: 'Cancelled — Rebook', tone: 'neutral' },
  { value: 'appointment_cancelled_lost', label_ar: 'إلغاء الموعد - خسارة', label_en: 'Cancelled — Lost', tone: 'negative' },
  // --- after-visit cycle outcomes (appended by the 2026-06-21 migration) ---
  { value: 'requested_another_visit', label_ar: 'طلب زيارة أخرى', label_en: 'Requested Another Visit', tone: 'positive' },
  { value: 'visited_other_project', label_ar: 'زار مشروعًا آخر', label_en: 'Visited Another Project', tone: 'negative' },
  // --- WhatsApp: the rep deliberately did NOT send a message (reason + next date required) ---
  { value: 'no_message_sent', label_ar: 'لم تُرسل رسالة', label_en: 'No Message Sent', tone: 'neutral' },
  // --- 'wants rent' terminal classification (2026-09-03): the client wants a
  // RENTAL, which Wassel does not currently offer. Classifies + stops all
  // follow-up (like not_interested), but as its own status so rent-seekers stay
  // countable and re-engageable if rentals ever launch. ---
  { value: 'wants_rent', label_ar: 'يريد إيجار', label_en: 'Wants Rent', tone: 'negative' },
  // --- 'unanswered request' (2026-09-20): the client is interested but wants
  // something we do NOT have. Not a loss — it is unmet demand, and the failure
  // is ours. Recording it suspends ordinary follow-up and opens a search file
  // (an `unanswered_requests` record) plus a recurring search task. Neutral
  // tone on purpose: a rep must not read it as either a win or a write-off.
  { value: 'unanswered_request', label_ar: 'طلب غير مجاب', label_en: 'Unanswered Request', tone: 'neutral' },
  // --- Level Zero (docs/level-zero.md): missed-call callbacks and promised answers ---
  { value: 'callback_reached', label_ar: 'تم التواصل مع العميل', label_en: 'Reached the client', tone: 'positive' },
  { value: 'answer_given', label_ar: 'تم تزويد العميل بالرد', label_en: 'Answer given', tone: 'positive' },
  // --- Level Zero next-action engine (Phase 3): quality reviews ---
  { value: 'review_completed', label_ar: 'تمت المراجعة', label_en: 'Review completed', tone: 'positive' },
  // --- Level Zero sales journey (Phase 4): requested reservation after a
  // visit, bank outcomes that need a next-step choice, appointment reminders ---
  { value: 'reservation_requested', label_ar: 'طلب حجز', label_en: 'Requested reservation', tone: 'positive' },
  { value: 'financing_rejected', label_ar: 'رفض البنك التمويل', label_en: 'Bank rejected the financing', tone: 'negative' },
  { value: 'valuation_below_price', label_ar: 'التقييم أقل من السعر', label_en: 'Valuation below the price', tone: 'negative' },
  { value: 'reminder_sent', label_ar: 'تم إرسال التذكير', label_en: 'Reminder sent', tone: 'positive' },
  // --- Cancelled or expired reservation follow-up (owner decision, 2026-10-10) ---
  { value: 'wants_another_unit', label_ar: 'يريد وحدة أخرى', label_en: 'Wants another unit', tone: 'positive' },
  { value: 'interested_later', label_ar: 'مهتم لاحقاً', label_en: 'Interested later', tone: 'neutral' },
  // --- Instalment collection follow-up (owner, 2026-11-01) ---
  { value: 'instalment_promised', label_ar: 'وعد بالسداد', label_en: 'Promised to pay', tone: 'positive' },
  { value: 'instalment_paid_reported', label_ar: 'أفاد بأنه سدّد', label_en: 'Says it is paid', tone: 'positive' },
  // --- Register call result (owner, 2026-10-13): who called, recorded by the engine ---
  { value: 'maintenance_owner', label_ar: 'عميل مالك — صيانة', label_en: 'Owner — maintenance', tone: 'positive' },
  { value: 'caller_supplier', label_ar: 'مورد', label_en: 'Supplier', tone: 'neutral' },
  { value: 'caller_contractor', label_ar: 'مقاول', label_en: 'Contractor', tone: 'neutral' },
  { value: 'caller_other', label_ar: 'متصل آخر', label_en: 'Other caller', tone: 'neutral' },
  { value: 'caller_unreached', label_ar: 'تعذّر الوصول للمتصل', label_en: 'Caller not reached', tone: 'negative' },
] as const;

/** Labels of outcome choices that are not outcomes themselves (a choice's
 *  options may also be outcome values, labelled by OUTCOME_CATALOG). */
export const CHOICE_LABELS: Record<string, { label_ar: string; label_en: string }> = {
  other_bank: { label_ar: 'التقديم لبنك آخر', label_en: 'Try another bank' },
  switch_to_cash: { label_ar: 'التحول إلى الدفع النقدي', label_en: 'Switch to cash' },
  cancel: { label_ar: 'إلغاء الشراء', label_en: 'Cancel the purchase' },
};

/** Label of a choice option (an outcome value or a CHOICE_LABELS key). */
export function choiceLabel(value: string, isAr: boolean): string {
  const c = CHOICE_LABELS[value] ?? OUTCOME_CATALOG.find((o) => o.value === value);
  return c ? (isAr ? c.label_ar : c.label_en) : value;
}

export type OutcomeValue = (typeof OUTCOME_CATALOG)[number]['value'];

/** Set of every catalog value, for fast membership / superset checks. */
export const OUTCOME_VALUES: readonly string[] = OUTCOME_CATALOG.map((o) => o.value);

const OUTCOME_BY_VALUE = new Map(OUTCOME_CATALOG.map((o) => [o.value, o]));

export function getOutcome(value: string | null | undefined): OutcomeCatalogEntry | undefined {
  if (!value) return undefined;
  return OUTCOME_BY_VALUE.get(value);
}
