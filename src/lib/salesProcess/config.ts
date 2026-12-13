// DEFAULT_SALES_PROCESS — the authoritative sales-process recipe.
//
// This is a hardcoded TS constant in v1 (reviewable in PRs, diff-able, and
// type-gated: every stage/status literal below is checked against the generated
// Arabic unions, so a typo is a build error — correction #7's build-time half).
// `getSalesProcessConfig()` is the single accessor a future persisted/Studio-
// editable layer slots into. The config previews what each outcome will do; the
// bound workflows (Phase 5/7) actually execute it — never a second write path.

import type {
  SalesProcessConfig,
  FollowUpTypeConfig,
  FollowUpOutcomeConfig,
  SalesStageConfig,
  FollowUpTypeKey,
  MilestoneConfig,
  MilestoneKey,
  SequenceConfig,
  AppointmentReminder,
} from './types';
import type { OutcomeValue } from './outcomes';
import type { ClientStageValue, ClientStatusValue } from './arabicEnums.generated';
import type { SalesProcessOverride } from '@/types';

// ── small builders for the outcomes that recur with the same shape ───────────

const REQ_ACTUAL = { actual_datetime: true } as const;

/** No-answer retry: same type, +delay days. */
function noAnswer(nextType: FollowUpTypeKey, delayDays = 1): FollowUpOutcomeConfig {
  return {
    value: 'no_answer',
    requires: { ...REQ_ACTUAL },
    client_update_preview: { status: 'لا يوجد رد', note_en: 'No answer — schedule retry', note_ar: 'لا يوجد رد — جدولة محاولة' },
    next_action_preview: { kind: 'create_followup', create_followup_type: nextType, delay_days: delayDays },
  };
}

/**
 * Recontact later: the client is open in principle but not now — for ANY
 * reason. Requires reschedule_contact_date; the rep picks when. Reschedules the
 * same activity.
 *
 * This ABSORBED the retired `wrong_time` outcome on 2026-07-30. The two were
 * indistinguishable in practice: both required a reschedule date and both fired
 * the identical `schedule_recontact` action, so the only difference reaching the
 * client was a status string. Reps did not split them consistently — in a
 * 50-call audit of real completed follow-ups, «اتصل بي بعد نص ساعة، أنا في
 * اجتماع» was filed as recontact_later while «برجع لك» was filed as wrong_time,
 * i.e. exactly backwards from the definitions. Collapsing them removed 4 of 7
 * classification errors outright (86% → 94% agreement with the human label).
 *
 * `wrong_time` is NOT deleted from OUTCOME_CATALOG — ~43 historical follow-ups
 * still carry it and must keep rendering a label. It is simply no longer
 * offered to a rep.
 */
function recontactLater(nextType: FollowUpTypeKey): FollowUpOutcomeConfig {
  return {
    value: 'recontact_later',
    requires: { ...REQ_ACTUAL, reschedule_contact_date: true },
    client_update_preview: { status: 'إعادة تواصل لاحقًا' },
    next_action_preview: { kind: 'schedule_recontact', create_followup_type: nextType, use_field: 'reschedule_contact_date' },
  };
}

/** Terminal not-interested with a required lost reason. */
function notInterested(stage: ClientStageValue, status: ClientStatusValue = 'غير مهتم'): FollowUpOutcomeConfig {
  return {
    value: 'not_interested',
    requires: { ...REQ_ACTUAL, lost_reason: true, outcome_notes: true },
    client_update_preview: { stage, status },
    is_terminal: true,
  };
}

/**
 * Reasons that mean the person was never a real buyer: «غير مهتم» with one of them is «غير مؤهل».
 * Any other reason, a company's own included, is a lost sale: «خاسر» (owner, 13 Dec 2026).
 */
export const NOT_QUALIFIED_REASONS = ['not_serious', 'invalid_number', 'duplicate'] as const;

/** Before a visit the reason decides: a real reason is a lost sale, the others were never a buyer. */
function notInterestedByReason(): FollowUpOutcomeConfig {
  const lost = notInterested('خاسر');
  return {
    ...lost,
    client_update_preview: { ...lost.client_update_preview, stage_by_lost_reason: Object.fromEntries(NOT_QUALIFIED_REASONS.map((reason) => [reason, 'غير مؤهل' as const])) },
  };
}

/**
 * Terminal 'wants rent' — the client wants a RENTAL, which Wassel does not
 * currently offer. Classifies the client into its own «يريد إيجار» stage/status
 * and creates NO further follow-up (like not_interested), but stays a distinct,
 * countable group. No lost_reason required — it's a product mismatch, not a loss.
 */
function wantsRent(): FollowUpOutcomeConfig {
  return {
    value: 'wants_rent',
    requires: { ...REQ_ACTUAL },
    client_update_preview: { stage: 'يريد إيجار', status: 'يريد إيجار' },
    is_terminal: true,
  };
}

/**
 * 'Unanswered request' — the client is interested but wants something Wassel
 * does not have. NOT a loss: the gap is ours, and the client is unmet demand.
 *
 * It SUSPENDS ordinary follow-up rather than ending the relationship — the four
 * task-engine functions treat «طلب غير مجاب» like a terminal stage so no
 * follow-up is armed, but `recalc_client_derived_data` deliberately maps it to
 * lifecycle 'searching', NOT 'closed', so the client keeps counting as live
 * demand (buildActiveClientDemand excludes 'closed').
 *
 * The search file is the CLIENT'S SAVED PREFERENCES, not free text
 * (2026-10-05): `client_request_ready` blocks the outcome until the client has a
 * unit type, an included district and a budget (requestReadiness.ts). The
 * request-creating workflow still copies `outcome_notes` into
 * `request_notes`, but only as the rep's internal note — it is never sent to
 * offices — so notes are no longer hard-required.
 *
 * is_terminal here means "creates no follow-up" — the replacement work is a
 * `sales_tasks` search task, opened by the request-created workflow.
 */
function unansweredRequest(): FollowUpOutcomeConfig {
  return {
    value: 'unanswered_request',
    requires: { ...REQ_ACTUAL, client_request_ready: true },
    client_update_preview: {
      stage: 'طلب غير مجاب',
      status: 'يتم البحث',
      note_en: 'Opens a search request — no further follow-up until we find something',
      note_ar: 'يفتح طلب بحث — تتوقف المتابعة المعتادة حتى نجد خياراً',
    },
    is_terminal: true,
  };
}

/**
 * A financing problem (bank rejection, valuation below the price): the next
 * step is a required choice — another bank (financing continues), switch to
 * cash (ownership transfer), or cancel the purchase (cancel the reservation
 * and handle any refund in the reservation tool).
 */
function financingProblem(value: 'financing_rejected' | 'valuation_below_price', status: ClientStatusValue): FollowUpOutcomeConfig {
  return {
    value,
    requires: { ...REQ_ACTUAL },
    client_update_preview: { status },
    choice: { field: 'financing_next_step', options: ['other_bank', 'switch_to_cash', 'cancel'], required: true },
    next_action_preview: {
      kind: 'create_followup', create_followup_type: 'financing_follow_up', delay_ref: 'financing.checkpoint_days',
      variants: [
        { when: { field: 'financing_next_step', equals: 'switch_to_cash' }, create_followup_type: 'ownership_transfer_follow_up', delay: { value: 1, unit: 'days' },
          note_en: 'Cash purchase: continue to the ownership transfer', note_ar: 'شراء نقدي: الانتقال إلى الإفراغ' },
        // The reservation document follow-up (Reservation process) carries the
        // cancellation and any refund; reservation_payment_follow_up is retired.
        { when: { field: 'financing_next_step', equals: 'cancel' }, create_followup_type: 'reservation_document_follow_up', delay: { value: 0, unit: 'days' },
          note_en: 'Cancel the reservation and handle any refund in the reservation tool', note_ar: 'ألغِ الحجز وعالج أي استرداد من أداة الحجز' },
      ],
    },
  };
}

const APPOINTMENT_BOOKED: FollowUpOutcomeConfig = {
  // Owned by the Appointment Created workflow (W3). The Workspace requires an
  // Appointment record to be created+linked; it does NOT move the client here.
  value: 'appointment_booked',
  requires: { ...REQ_ACTUAL, appointment_created: true },
  next_action_preview: { kind: 'book_appointment', note_en: 'Create appointment → confirmation follow-ups', note_ar: 'إنشاء موعد → متابعات تأكيد' },
};

/** First-call interest (booking call and a registered incoming call): the
 *  same recipe, built fresh for each type so per-type edits never leak. */
function interestedFirstCall(): FollowUpOutcomeConfig {
  return {
    value: 'interested',
    requires: { ...REQ_ACTUAL },
    client_update_preview: { stage: 'مهتم', status: 'مهتم' },
    // A salesperson establishes interest → WhatsApp after two days. When
    // customer service (not the owner) records it, the owner introduces
    // themselves by phone in the first sales period the same day.
    next_action_preview: {
      kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay: { value: 2, unit: 'days' },
      variants: [
        { when: { recorded_by_role: 'customer_service', recorded_by_owner: false }, create_followup_type: 'evening_intro_call', delay: { value: 0, unit: 'next_open' }, coverage: 'sales',
          note_en: 'Evening introduction call by the salesperson, first sales period', note_ar: 'مكالمة تعريف مسائية من مسؤول المبيعات في أول فترة مبيعات' },
      ],
    },
  };
}

// ── stages (Arabic values, ordered along the lifecycle) ──────────────────────

const STAGES: SalesStageConfig[] = [
  { value: 'جديد', label_ar: 'جديد', label_en: 'New', order: 0, color: '#3B82F6', followup_types: ['appointment_booking_call'] },
  { value: 'مهتم', label_ar: 'مهتم', label_en: 'Interested', order: 1, color: '#B8734F', followup_types: ['appointment_booking_call', 'whatsapp_follow_up'] },
  { value: 'موعد زيارة', label_ar: 'تم حجز موعد', label_en: 'Appointment Booked', order: 2, color: '#10B981', followup_types: ['appointment_confirmation_call', 'same_day_appointment_confirmation', 'no_show_recovery_call', 'appointment_reminder'] },
  { value: 'زيارة', label_ar: 'زار المشروع', label_en: 'Visited', order: 3, color: '#10B981', followup_types: ['follow_up_call_after_visit'] },
  { value: 'طلب حجز', label_ar: 'طلب حجز', label_en: 'Requested Reservation', order: 4, color: '#B8734F', followup_types: ['reservation_document_follow_up', 'cancelled_reservation_follow_up'] },
  { value: 'حجز', label_ar: 'حجز', label_en: 'Reservation', order: 5, color: '#10B981', followup_types: ['reservation_document_follow_up', 'cancelled_reservation_follow_up'] },
  { value: 'تمويل', label_ar: 'تمويل', label_en: 'Financing', order: 6, color: '#B8734F', followup_types: ['financing_follow_up'] },
  { value: 'الإفراغ', label_ar: 'الإفراغ', label_en: 'Ownership Transfer', order: 7, color: '#B8734F', followup_types: ['ownership_transfer_follow_up'] },
  { value: 'مغلق ناجح', label_ar: 'مغلق ناجح', label_en: 'Closed Won', order: 8, color: '#10B981', followup_types: [] },
  { value: 'غير مؤهل', label_ar: 'غير مؤهل', label_en: 'Unqualified', order: 10, color: '#6B7280', followup_types: [] },
  { value: 'خاسر', label_ar: 'خاسر', label_en: 'Lost', order: 11, color: '#6B4226', followup_types: [] },
  // Terminal — client wants a rental we don't offer. No follow-up type maps here.
  { value: 'يريد إيجار', label_ar: 'يريد إيجار', label_en: 'Wants Rent', order: 12, color: '#6B4226', followup_types: [] },
  // SUSPENDED, not terminal — the client is still live demand; we are the ones
  // searching. No follow-up type maps here because the replacement work is a
  // `sales_tasks` search task, not a follow-up.
  { value: 'طلب غير مجاب', label_ar: 'طلب غير مجاب', label_en: 'Unanswered Request', order: 13, color: '#8B5CF6', followup_types: [], is_suspended: true },
];

// ── follow-up types with their per-type outcome matrix ───────────────────────

const FOLLOWUP_TYPES: FollowUpTypeConfig[] = [
  {
    type: 'appointment_booking_call',
    label_ar: 'مكالمة حجز موعد',
    label_en: 'Appointment Booking Call',
    objective_ar: 'حجز موعد زيارة للمشروع',
    objective_en: 'Book a project visit',
    primary_channel: 'call',
    stage: 'مهتم',
    // Lead source (shown when set) + the client's interested project. Budget /
    // area / unit type live in the editable PreferenceSummary right below;
    // attempt count is in the MissionHeader; prior calls are in the Timeline —
    // so they're intentionally NOT repeated here. `campaign` has no field in the
    // live clients model, so it is not offered.
    context_blocks: ['lead_source', 'preferred_project'],
    preference_summary_fields: ['budget', 'location', 'preferred_unit_type', 'preferred_area', 'preferred_language'],
    script: {
      ar: ['ما المنطقة التي تهمك؟', 'ما نطاق الميزانية المناسب لك؟', 'هل البحث للاستخدام الشخصي أم للاستثمار؟', 'هل يناسبك تحديد موعد زيارة قريبًا؟'],
      en: ['Which area interests you?', 'What budget range are you considering?', 'Personal use or investment?', 'Could we schedule a project visit soon?'],
    },
    // Level Zero Phase 4 — qualification: Interested / Appointment booked /
    // Contact later / No answer / Not interested are the main buttons; wants
    // rent, invalid number and duplicate stay as closing secondary outcomes.
    allowed_outcomes: [
      interestedFirstCall(),
      APPOINTMENT_BOOKED,
      recontactLater('appointment_booking_call'),
      noAnswer('appointment_booking_call', 1),
      notInterestedByReason(),
      { ...wantsRent(), secondary: true },
      unansweredRequest(),
      { value: 'invalid_number', requires: { ...REQ_ACTUAL, lost_reason: true }, client_update_preview: { stage: 'غير مؤهل', status: 'رقم خاطئ' }, is_terminal: true, secondary: true },
      { value: 'duplicate', requires: { ...REQ_ACTUAL, lost_reason: true }, client_update_preview: { stage: 'غير مؤهل', status: 'مكرر' }, is_terminal: true, secondary: true },
    ],
  },
  {
    type: 'whatsapp_follow_up',
    label_ar: 'متابعة واتساب',
    label_en: 'WhatsApp Follow-up',
    // This is a reply-CHECKPOINT / continuation task, NOT a "send the first
    // project" task — the project is normally already sent during/right after
    // the first call. The rep checks whether the client replied and continues.
    objective_ar: 'متابعة رد العميل على المشروع',
    objective_en: "Follow up on the client's response to the project",
    primary_channel: 'whatsapp',
    stage: 'مهتم',
    // The reply-checkpoint state (did we send / are we waiting) + the project in
    // play. Preferences are in PreferenceSummary; the project/option already sent
    // and the prior call are surfaced by OptionsBrief + the Timeline. `latest_whatsapp`
    // / `suggested_template` are not wired to a synchronous source yet, and
    // `preference_summary` / `next_recommended` render nothing, so they're dropped.
    context_blocks: ['whatsapp_status', 'preferred_project'],
    preference_summary_fields: ['budget', 'preferred_unit_type', 'preferred_language'],
    script: {
      ar: [
        'أُرسل المشروع للعميل بعد المكالمة — تحقّق أولاً إن كان قد ردّ.',
        'إن ردّ: أكمل المحادثة وسجّل النتيجة على هذه المهمة.',
        'إن لم يردّ: أرسل رسالة تفقّد — مثال: «السلام عليكم، وش رأيك بالمشروع؟».',
        'إن أعطى تفضيلات جديدة: حدّث تفضيلاته، استخدم الباحث، وأرسل خياراً أنسب.',
      ],
      en: [
        'The project was already sent after the call — first check whether the client replied.',
        'If they replied: continue the conversation and record the outcome on this task.',
        'If not: send a check-in — e.g. "Hi, what did you think of the project?".',
        'If preferences changed: update them, use Project Finder, and send a better option.',
      ],
    },
    // FOLLOWUP_3: sending a WhatsApp is an ACTION (the Workspace puts the
    // follow-up into a waiting state — whatsapp_state='message_sent_waiting_response'),
    // NOT an outcome. These are the REAL customer-response outcomes the rep
    // records after a reply. `message_sent`/`message_replied` are no longer
    // selectable (message_sent is reused as the whatsapp_state send marker);
    // `no_response` is written by the escalation workflow, not picked here.
    allowed_outcomes: [
      {
        value: 'interested',
        requires: { ...REQ_ACTUAL },
        client_update_preview: { stage: 'مهتم', status: 'مهتم' },
        next_action_preview: { kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay_days: 5 },
      },
      APPOINTMENT_BOOKED,
      {
        // Client replied "recontact later" — only offered after the client has
        // actually responded (gated in the OutcomePanel to the reply phase).
        value: 'recontact_later',
        requires: { ...REQ_ACTUAL, reschedule_contact_date: true },
        client_update_preview: { status: 'إعادة تواصل لاحقًا' },
        next_action_preview: { kind: 'schedule_recontact', create_followup_type: 'whatsapp_follow_up', use_field: 'reschedule_contact_date' },
      },
      notInterestedByReason(),
      wantsRent(),
      unansweredRequest(),
      {
        // The rep deliberately did NOT send a message. A pre-reply action (shown
        // before any customer response). Requires a reason (notes); the next
        // WhatsApp is on the date the rep picks, or by default in their next
        // shift period (Level Zero: every client keeps a next action). On a
        // sequence step the sequence simply continues with its next step.
        // 'wrong_time' was removed from WhatsApp — this is its honest replacement
        // for "not the right moment to message".
        value: 'no_message_sent',
        requires: { ...REQ_ACTUAL, outcome_notes: true },
        next_action_preview: {
          kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', use_field: 'reschedule_contact_date', delay: { value: 0, unit: 'next_period' },
          note_en: 'No message sent — the next WhatsApp is on the chosen date, else in the next shift period', note_ar: 'لم تُرسل رسالة — متابعة واتساب في التاريخ المحدد، وإلا في الفترة التالية',
          variants: [{ when: { field: 'sequence_run_id', present: true }, kind: 'continue_sequence' }],
        },
      },
    ],
  },
  {
    type: 'appointment_confirmation_call',
    label_ar: 'مكالمة تأكيد الموعد',
    label_en: 'Appointment Confirmation Call',
    objective_ar: 'ضمان حضور العميل للموعد',
    objective_en: 'Ensure the client attends the appointment',
    primary_channel: 'call',
    stage: 'موعد زيارة',
    context_blocks: ['appointment', 'project_location', 'appointment_status', 'sales_rep', 'previous_confirmations'],
    preference_summary_fields: ['preferred_language'],
    script: {
      ar: ['تأكيد تاريخ ووقت الموعد', 'تأكيد اسم المشروع وموقعه', 'هل تحتاج إلى الاتجاهات؟'],
      en: ['Confirm the appointment date and time', 'Confirm the project name and location', 'Do you need directions?'],
    },
    allowed_outcomes: [
      { value: 'attendance_confirmed', requires: { ...REQ_ACTUAL, appointment_id: true }, client_update_preview: { status: 'تم تأكيد الحضور' }, next_action_preview: { kind: 'none' }, waiting: 'appointment', appointment_status: 'confirmed' },
      {
        value: 'no_answer',
        requires: { ...REQ_ACTUAL, appointment_id: true },
        waiting: 'appointment',
        client_update_preview: { status: 'لا يوجد رد' },
        next_action_preview: { kind: 'create_followup', create_followup_type: 'appointment_confirmation_call', delay_days: 0, note_en: 'WhatsApp reminder + retry if not same-day', note_ar: 'تذكير واتساب + إعادة محاولة إن لم يكن نفس اليوم' },
      },
      {
        value: 'rescheduled',
        requires: { ...REQ_ACTUAL, appointment_id: true, new_appointment_datetime: true },
        client_update_preview: { status: 'تمت إعادة الجدولة' },
        next_action_preview: { kind: 'book_appointment', use_field: 'new_appointment_datetime', note_en: 'Update appointment + new confirmations', note_ar: 'تحديث الموعد + متابعات تأكيد جديدة' },
        appointment_status: 'rescheduled',
      },
      {
        value: 'appointment_cancelled_rebook',
        requires: { ...REQ_ACTUAL, appointment_id: true, outcome_notes: true },
        client_update_preview: { status: 'تم إلغاء الموعد' },
        appointment_status: 'cancelled',
        next_action_preview: { kind: 'create_followup', create_followup_type: 'appointment_booking_call', delay_days: 0 },
      },
      recontactLater('appointment_confirmation_call'),
      notInterestedByReason(),
    ],
  },
  {
    // Same-day confirmation shares the confirmation outcome set.
    type: 'same_day_appointment_confirmation',
    label_ar: 'تأكيد الموعد في نفس اليوم',
    label_en: 'Same-Day Appointment Confirmation',
    objective_ar: 'تأكيد الحضور في يوم الموعد',
    objective_en: 'Confirm attendance on the appointment day',
    primary_channel: 'call',
    stage: 'موعد زيارة',
    context_blocks: ['appointment', 'project_location', 'appointment_status', 'sales_rep'],
    preference_summary_fields: [],
    allowed_outcomes: [
      { value: 'attendance_confirmed', requires: { ...REQ_ACTUAL, appointment_id: true }, client_update_preview: { status: 'تم تأكيد الحضور' }, next_action_preview: { kind: 'none' }, waiting: 'appointment', appointment_status: 'confirmed' },
      { value: 'no_answer', requires: { ...REQ_ACTUAL, appointment_id: true }, client_update_preview: { status: 'لا يوجد رد' }, next_action_preview: { kind: 'none', note_en: 'Same-day — keep appointment, flag risk', note_ar: 'نفس اليوم — إبقاء الموعد مع الإشارة للخطورة' }, waiting: 'appointment' },
      { value: 'rescheduled', requires: { ...REQ_ACTUAL, appointment_id: true, new_appointment_datetime: true }, client_update_preview: { status: 'تمت إعادة الجدولة' }, next_action_preview: { kind: 'book_appointment', use_field: 'new_appointment_datetime' }, appointment_status: 'rescheduled' },
      { value: 'appointment_cancelled_rebook', requires: { ...REQ_ACTUAL, appointment_id: true, outcome_notes: true }, client_update_preview: { status: 'تم إلغاء الموعد' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'appointment_booking_call', delay_days: 0 }, appointment_status: 'cancelled' },
    ],
  },
  {
    type: 'no_show_recovery_call',
    label_ar: 'مكالمة استرجاع بعد عدم الحضور',
    label_en: 'No-Show Recovery Call',
    objective_ar: 'استرجاع العملاء الذين فاتهم الموعد',
    objective_en: 'Recover clients who missed the appointment',
    primary_channel: 'call',
    stage: 'موعد زيارة',
    context_blocks: ['missed_appointment_date', 'appointment', 'previous_confirmations', 'reschedule_suggestion'],
    preference_summary_fields: ['budget'],
    allowed_outcomes: [
      { value: 'rescheduled', requires: { ...REQ_ACTUAL, new_appointment_datetime: true }, client_update_preview: { status: 'تمت إعادة الجدولة' }, next_action_preview: { kind: 'book_appointment', use_field: 'new_appointment_datetime' }, appointment_status: 'rescheduled' },
      { value: 'still_interested', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'مهتم' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'appointment_booking_call', delay_days: 0 } },
      recontactLater('no_show_recovery_call'),
      noAnswer('no_show_recovery_call', 1),
      notInterestedByReason(),
    ],
  },
  {
    type: 'follow_up_call_after_visit',
    label_ar: 'مكالمة متابعة بعد الزيارة',
    label_en: 'After-Visit Follow-up',
    objective_ar: 'متابعة قرار العميل بعد الزيارة وتجهيز الحجز عند الطلب',
    objective_en: 'Understand the decision after the visit and prepare a reservation when requested',
    primary_channel: 'call',
    stage: 'زيارة',
    context_blocks: ['visited_project', 'visit_date', 'visited_units', 'customer_feedback', 'budget', 'objections'],
    preference_summary_fields: ['budget', 'preferred_unit_type'],
    // Level Zero Phase 4 — three main outcomes after a visit. Interested
    // carries an optional reason that picks the next action (the old
    // still_interested / needs_financing_info / family_discussion /
    // requested_another_visit / visited_other_project outcomes are now these
    // reasons; their values stay in OUTCOME_CATALOG for historical records).
    // Requested reservation is recorded by the reservation tool itself: the
    // draft reservation is the request.
    allowed_outcomes: [
      {
        value: 'interested',
        requires: { ...REQ_ACTUAL },
        client_update_preview: { status: 'مهتم' },
        choice: { field: 'interest_reason', options: ['still_interested', 'needs_financing_info', 'family_discussion', 'requested_another_visit', 'visited_other_project'] },
        next_action_preview: {
          kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay: { value: 2, unit: 'days' },
          variants: [
            { when: { field: 'interest_reason', equals: 'needs_financing_info' }, create_followup_type: 'follow_up_call_after_visit', delay: { value: 2, unit: 'days' }, client_status: 'يحتاج معلومات تمويل',
              note_en: 'Send financing info on WhatsApp, then call', note_ar: 'إرسال معلومات التمويل عبر واتساب ثم الاتصال' },
            { when: { field: 'interest_reason', equals: 'family_discussion' }, create_followup_type: 'follow_up_call_after_visit', delay: { value: 3, unit: 'days' }, client_status: 'نقاش عائلي' },
            // Wants to come again → re-enter the booking cycle (a fresh booking call).
            { when: { field: 'interest_reason', equals: 'requested_another_visit' }, create_followup_type: 'appointment_booking_call', delay: { value: 0, unit: 'days' },
              note_en: 'Arrange another visit; keep the sales stage', note_ar: 'ترتيب زيارة أخرى مع الإبقاء على المرحلة' },
            // Visited a different project → at risk, not lost: keep nurturing.
            { when: { field: 'interest_reason', equals: 'visited_other_project' }, create_followup_type: 'follow_up_call_after_visit', delay: { value: 1, unit: 'days' }, client_status: 'زار مشروعًا آخر — للمراجعة',
              note_en: 'At risk: review and keep nurturing', note_ar: 'عميل معرّض للخسارة: مراجعة واستمرار المتابعة' },
          ],
        },
      },
      // Another visit, booked from this call (owner, 2026-10-19; migration 20261019100000).
      {
        value: 'appointment_booked',
        requires: { ...REQ_ACTUAL, appointment_created: true },
        next_action_preview: { kind: 'book_appointment', note_en: 'Book another visit → confirmation follow-ups', note_ar: 'حجز زيارة أخرى → متابعات تأكيد' },
      },
      {
        value: 'reservation_requested',
        requires: { ...REQ_ACTUAL, reservation_id: true },
        waiting: 'existing_work',
        next_action_preview: { kind: 'none', note_en: 'Open the reservation tool: the draft reservation is the request and creates the document checkpoints', note_ar: 'افتح أداة الحجز: مسودة الحجز هي الطلب وتنشئ متابعات المستندات' },
      },
      notInterested('خاسر'),
      // Call later → reschedule the after-visit call to the chosen date.
      { value: 'recontact_later', requires: { ...REQ_ACTUAL, reschedule_contact_date: true }, client_update_preview: { status: 'إعادة تواصل لاحقًا' }, next_action_preview: { kind: 'schedule_recontact', create_followup_type: 'follow_up_call_after_visit', use_field: 'reschedule_contact_date' }, secondary: true },
      // A main result, not under «نتائج أخرى» (owner, 2026-10-20; migration 20261020100000).
      noAnswer('follow_up_call_after_visit', 1),
      // Wrong number / unreachable → terminal (unqualified).
      { value: 'invalid_number', requires: { ...REQ_ACTUAL, lost_reason: true }, client_update_preview: { stage: 'غير مؤهل', status: 'رقم خاطئ' }, is_terminal: true, secondary: true },
    ],
  },
  // Price offers are no longer part of the sales journey (owner decision,
  // 2026-10-10): offer_follow_up and reservation_payment_follow_up are retired
  // (migration 20261010200000). Their keys stay in FollowUpTypeKey and their
  // outcome values in OUTCOME_CATALOG for historical records only.
  {
    type: 'financing_follow_up',
    label_ar: 'متابعة التمويل',
    label_en: 'Financing Follow-up',
    objective_ar: 'متابعة مراحل التمويل البنكي حتى الإفراغ',
    objective_en: 'Track financing stages toward title transfer',
    primary_channel: 'call',
    stage: 'تمويل',
    context_blocks: ['preference_summary'],
    preference_summary_fields: [],
    // Level Zero Phase 4: every financing status on the record creates the next
    // checkpoint (catalog financing.checkpoint_days, per status). A bank
    // rejection or a valuation below the price needs an explicit next step.
    allowed_outcomes: [
      { value: 'documents_pending', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'البنك' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'financing_follow_up', delay_ref: 'financing.checkpoint_days' } },
      { value: 'payment_received', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'التقييم' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'financing_follow_up', delay_ref: 'financing.checkpoint_days', note_en: 'Payment recorded; the sale is closed only by “Sale completed”', note_ar: 'تم تسجيل الدفعة؛ لا تُغلق الصفقة إلا بتسجيل «تم إتمام البيع»' } },
      { value: 'waiting_decision', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'البنك' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'financing_follow_up', delay_ref: 'financing.checkpoint_days' } },
      financingProblem('financing_rejected', 'رفض التمويل'),
      financingProblem('valuation_below_price', 'التقييم أقل من السعر'),
      noAnswer('financing_follow_up', 1),
      recontactLater('financing_follow_up'),
    ],
  },
  {
    type: 'ownership_transfer_follow_up',
    label_ar: 'متابعة الإفراغ',
    label_en: 'Ownership Transfer Follow-up',
    objective_ar: 'إتمام نقل الملكية (الإفراغ) وإغلاق الصفقة',
    objective_en: 'Complete the title transfer and close the deal',
    primary_channel: 'call',
    stage: 'الإفراغ',
    context_blocks: ['preference_summary'],
    preference_summary_fields: [],
    allowed_outcomes: [
      { value: 'documents_pending', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'تم إصدار نموذج الإفراغ' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'ownership_transfer_follow_up', delay_days: 2 } },
      { value: 'sale_completed', requires: { ...REQ_ACTUAL, outcome_notes: true }, client_update_preview: { stage: 'مغلق ناجح', status: 'تم الإفراغ' }, is_terminal: true },
      { value: 'payment_received', requires: { ...REQ_ACTUAL }, next_action_preview: { kind: 'create_followup', create_followup_type: 'ownership_transfer_follow_up', delay_days: 1, note_en: 'Payment recorded; explicitly record Sale completed to close', note_ar: 'تم تسجيل الدفعة؛ سجّل إتمام البيع لإغلاق الصفقة' } },
      noAnswer('ownership_transfer_follow_up', 1),
    ],
  },
  // Level Zero (docs/level-zero.md). Neither type moves the client's stage or
  // status: callers and promised answers can belong to any stage, including
  // closed and lost clients.
  {
    type: 'missed_call_callback',
    label_ar: 'معاودة اتصال فائت',
    label_en: 'Missed-call callback',
    objective_ar: 'معاودة الاتصال بعميل لم يُرد على مكالمته خلال المهلة',
    objective_en: 'Call back a customer whose call was missed, within the deadline',
    primary_channel: 'call',
    context_blocks: ['previous_attempts', 'latest_call_summary', 'preference_summary'],
    preference_summary_fields: [],
    allowed_outcomes: [
      { value: 'callback_reached', requires: { ...REQ_ACTUAL }, next_action_preview: { kind: 'none', note_en: 'Record any new sales outcome on the client’s own task', note_ar: 'سجّل أي نتيجة بيع جديدة على مهمة العميل نفسها' }, waiting: 'existing_work' },
      { value: 'no_answer', requires: { ...REQ_ACTUAL }, next_action_preview: { kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay_days: 0, note_en: 'Callback unanswered — follow up on WhatsApp', note_ar: 'لم يرد على معاودة الاتصال — متابعة عبر واتساب' } },
      { value: 'recontact_later', requires: { ...REQ_ACTUAL, reschedule_contact_date: true }, next_action_preview: { kind: 'schedule_recontact', create_followup_type: 'missed_call_callback', use_field: 'reschedule_contact_date' } },
    ],
  },
  // Register call result (owner, 2026-10-13; docs/call-result.md): an incoming
  // Maqsam call with no open task to land on. The person first says who called
  // (Calls section, app_call_result_save): a supplier, contractor or other
  // caller, a client asking for maintenance (closed as an owner), or a client
  // interested in buying. Only the last stays open, and its result is recorded
  // here like a first booking call. The classifications are system outcomes:
  // the engine records them, nobody picks them as buttons.
  {
    type: 'register_call_result',
    label_ar: 'تسجيل نتيجة المكالمة',
    label_en: 'Register call result',
    objective_ar: 'تحديد المتصل ثم تسجيل نتيجة المكالمة والإجراء التالي',
    objective_en: 'Identify the caller, then record the call result and the next action',
    primary_channel: 'call',
    context_blocks: ['lead_source', 'preferred_project'],
    preference_summary_fields: ['budget', 'location', 'preferred_unit_type', 'preferred_area', 'preferred_language'],
    allowed_outcomes: [
      interestedFirstCall(),
      APPOINTMENT_BOOKED,
      recontactLater('appointment_booking_call'),
      notInterestedByReason(),
      { ...wantsRent(), secondary: true },
    ],
    system_outcomes: [
      { value: 'maintenance_owner', requires: { ...REQ_ACTUAL }, client_update_preview: { stage: 'مغلق ناجح', status: 'تم الإفراغ' }, is_terminal: true },
      { value: 'caller_supplier', requires: { ...REQ_ACTUAL }, is_terminal: true },
      { value: 'caller_contractor', requires: { ...REQ_ACTUAL }, is_terminal: true },
      { value: 'caller_other', requires: { ...REQ_ACTUAL }, is_terminal: true },
      { value: 'caller_unreached', requires: { ...REQ_ACTUAL }, is_terminal: true },
    ],
  },
  {
    type: 'promised_answer',
    label_ar: 'رد موعود للعميل',
    label_en: 'Promised answer',
    objective_ar: 'العودة للعميل بالرد الذي وُعد به في الموعد المحدد',
    objective_en: 'Get back to the customer with the answer you promised, on time',
    primary_channel: 'whatsapp',
    // A promise to the customer: its time is never moved into coverage.
    keep_due: true,
    context_blocks: ['latest_whatsapp', 'preference_summary'],
    preference_summary_fields: [],
    allowed_outcomes: [
      { value: 'answer_given', requires: { ...REQ_ACTUAL }, next_action_preview: { kind: 'none' }, waiting: 'existing_work' },
      { value: 'recontact_later', requires: { ...REQ_ACTUAL, reschedule_contact_date: true }, next_action_preview: { kind: 'schedule_recontact', create_followup_type: 'promised_answer', use_field: 'reschedule_contact_date' } },
    ],
  },
  // The task records the result. Neither
  // type moves the client's stage or status.
  {
    type: 'sales_request',
    label_ar: 'طلب موظف مبيعات',
    label_en: 'Sales request',
    objective_ar: 'الرد على العميل الذي طلب موظف مبيعات خلال المهلة، ثم تسجيل النتيجة',
    objective_en: 'Reply to the customer who asked for a salesperson, within the deadline, then record the result',
    primary_channel: 'whatsapp',
    context_blocks: ['latest_whatsapp', 'preference_summary'],
    preference_summary_fields: [],
    allowed_outcomes: [
      { value: 'callback_reached', requires: { ...REQ_ACTUAL }, next_action_preview: { kind: 'none', note_en: 'Record the sales outcome on the client’s own task', note_ar: 'سجّل نتيجة البيع على مهمة العميل نفسها' }, waiting: 'existing_work' },
      { value: 'no_answer', requires: { ...REQ_ACTUAL }, next_action_preview: { kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay_days: 0, note_en: 'No answer — follow up on WhatsApp', note_ar: 'لم يرد — متابعة عبر واتساب' } },
      { value: 'recontact_later', requires: { ...REQ_ACTUAL, reschedule_contact_date: true }, next_action_preview: { kind: 'schedule_recontact', create_followup_type: 'sales_request', use_field: 'reschedule_contact_date' } },
    ],
  },
  {
    type: 'maintenance_request',
    label_ar: 'طلب صيانة',
    label_en: 'Maintenance request',
    objective_ar: 'متابعة طلب الصيانة أو الاستفسار الذي أرسله العميل',
    objective_en: 'Follow up the maintenance request or inquiry the customer sent',
    primary_channel: 'whatsapp',
    context_blocks: ['latest_whatsapp'],
    preference_summary_fields: [],
    allowed_outcomes: [
      { value: 'answer_given', requires: { ...REQ_ACTUAL }, next_action_preview: { kind: 'none' }, waiting: 'existing_work' },
      { value: 'recontact_later', requires: { ...REQ_ACTUAL, reschedule_contact_date: true }, next_action_preview: { kind: 'schedule_recontact', create_followup_type: 'maintenance_request', use_field: 'reschedule_contact_date' } },
    ],
  },
  // Level Zero next-action engine (Phase 3). Registered as Sales task types so
  // their roles and outcomes are configured in Settings → Workspaces → Sales;
  // the journey that creates them is configured in Phase 4.
  {
    type: 'evening_intro_call',
    label_ar: 'مكالمة تعريف مسائية',
    label_en: 'Evening introduction call',
    objective_ar: 'تعريف العميل بمسؤول المبيعات بعد اهتمامه، في أول فترة مبيعات',
    objective_en: 'Introduce the salesperson to an interested customer in the first sales period',
    primary_channel: 'call',
    stage: 'مهتم',
    context_blocks: ['lead_source', 'preferred_project', 'latest_call_summary'],
    preference_summary_fields: ['budget', 'preferred_unit_type', 'preferred_area'],
    allowed_outcomes: [
      APPOINTMENT_BOOKED,
      { value: 'interested', requires: { ...REQ_ACTUAL }, client_update_preview: { stage: 'مهتم', status: 'مهتم' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay_days: 1 } },
      { value: 'no_answer', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'لا يوجد رد' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay_days: 1, note_en: 'No answer — WhatsApp the next day', note_ar: 'لا يوجد رد — متابعة واتساب في اليوم التالي' } },
      recontactLater('evening_intro_call'),
      notInterestedByReason(),
    ],
  },
  {
    type: 'reservation_document_follow_up',
    label_ar: 'متابعة مستندات الحجز',
    label_en: 'Reservation documents follow-up',
    objective_ar: 'الحصول على نموذج الحجز الموقّع وإثبات الدفع',
    objective_en: 'Collect the signed reservation form and the payment evidence',
    primary_channel: 'call',
    stage: 'طلب حجز',
    context_blocks: [],
    preference_summary_fields: [],
    // Level Zero Phase 4: a checkpoint every catalog reservation.followup_days
    // while the reservation waits for the signed form and payment evidence.
    // Recording payment here confirms nothing: the evidence is attached to the
    // reservation and an authorised person confirms it.
    allowed_outcomes: [
      { value: 'documents_pending', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'بانتظار دفعة الحجز' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'reservation_document_follow_up', delay_ref: 'reservation.followup_days' } },
      { value: 'payment_received', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'تم استلام دفعة الحجز' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'reservation_document_follow_up', delay_ref: 'reservation.followup_days', note_en: 'Attach the payment evidence to the reservation; an authorised person confirms it', note_ar: 'أرفق إثبات الدفع بالحجز؛ يؤكد الحجزَ شخص مخوّل' } },
      { ...noAnswer('reservation_document_follow_up', 1), next_action_preview: { kind: 'create_followup', create_followup_type: 'reservation_document_follow_up', delay_ref: 'reservation.followup_days' } },
      recontactLater('reservation_document_follow_up'),
    ],
  },
  {
    type: 'quality_review',
    label_ar: 'مراجعة الجودة',
    label_en: 'Quality review',
    objective_ar: 'مراجعة مكالمة أو محادثة وفق معايير الجودة وتسجيل التصحيحات',
    objective_en: 'Review a call or conversation against the quality rubric and record corrections',
    primary_channel: 'manual',
    context_blocks: ['latest_call_summary', 'latest_whatsapp'],
    preference_summary_fields: [],
    allowed_outcomes: [
      { value: 'review_completed', requires: { ...REQ_ACTUAL, outcome_notes: true }, next_action_preview: { kind: 'none', note_en: 'The review is recorded; the client keeps their own follow-up', note_ar: 'تم تسجيل المراجعة؛ يبقى للعميل متابعته الخاصة' }, waiting: 'existing_work' },
    ],
  },
  // Level Zero Phase 4: a WhatsApp reminder on the appointment day (catalog
  // appointment.reminders, task mode). The appointment itself is the next step.
  {
    type: 'appointment_reminder',
    label_ar: 'تذكير الموعد عبر واتساب',
    label_en: 'Appointment reminder (WhatsApp)',
    objective_ar: 'تذكير العميل بموعد زيارته برسالة واتساب',
    objective_en: 'Remind the client of the visit with a WhatsApp message',
    primary_channel: 'whatsapp',
    stage: 'موعد زيارة',
    context_blocks: ['appointment', 'project_location', 'appointment_status'],
    preference_summary_fields: [],
    allowed_outcomes: [
      { value: 'reminder_sent', requires: { ...REQ_ACTUAL, appointment_id: true }, next_action_preview: { kind: 'none' }, waiting: 'appointment' },
      { value: 'no_message_sent', requires: { ...REQ_ACTUAL, outcome_notes: true }, next_action_preview: { kind: 'none', note_en: 'No reminder sent; the appointment stays', note_ar: 'لم يُرسل تذكير؛ يبقى الموعد قائماً' }, waiting: 'appointment' },
    ],
  },
  {
    // A cancelled or expired reservation (owner decision, 2026-10-10): the
    // client stays in the reservation stage (status «حجز ملغي» / «حجز منتهي»)
    // and the owner calls the next day. Created by the reservation_closed
    // milestone; the after-visit call is no longer used for this.
    type: 'cancelled_reservation_follow_up',
    label_ar: 'متابعة حجز ملغي',
    label_en: 'Cancelled reservation follow-up',
    objective_ar: 'معرفة رغبة العميل بعد إلغاء الحجز أو انتهائه: وحدة أخرى أو لاحقاً أو لا',
    objective_en: 'Find out what the client wants after the reservation was cancelled or expired: another unit, later, or no',
    primary_channel: 'call',
    stage: 'حجز',
    context_blocks: ['previous_attempts', 'latest_call_summary', 'preference_summary'],
    preference_summary_fields: ['budget', 'preferred_unit_type'],
    allowed_outcomes: [
      {
        // Recorded by the reservation tool itself: the new draft reservation is
        // the request and completes this task (like "Requested reservation").
        value: 'wants_another_unit',
        requires: { ...REQ_ACTUAL, reservation_id: true },
        waiting: 'existing_work',
        next_action_preview: { kind: 'none', note_en: 'Open the reservation tool: the new draft reservation is the request and creates the document checkpoints', note_ar: 'افتح أداة الحجز: مسودة الحجز الجديدة هي الطلب وتنشئ متابعات المستندات' },
      },
      {
        value: 'interested_later',
        requires: { ...REQ_ACTUAL },
        next_action_preview: { kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay: { value: 2, unit: 'days' },
          note_en: 'Keep in touch on WhatsApp', note_ar: 'متابعة عبر واتساب' },
      },
      notInterested('خاسر'),
      {
        ...noAnswer('cancelled_reservation_follow_up', 1),
        max_attempts: 3,
        on_max_attempts: {
          next_action: { kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay: { value: 1, unit: 'days' } },
          note_en: 'Three unanswered calls — continue on WhatsApp', note_ar: 'ثلاث مكالمات بلا رد — المتابعة عبر واتساب',
        },
      },
      { ...recontactLater('cancelled_reservation_follow_up'), secondary: true },
    ],
  },
  {
    // A reminder of an instalment (owner decision, 2026-11-01;
    // docs/sales/brokers-and-collections.md). Created by the collection reminder
    // step at the times set in the workspace. It is deliberately in no stage's
    // list: instalments can outlive a closed stage. The client's status is left
    // alone, and nothing is sent to the client automatically.
    type: 'instalment_collection_follow_up',
    label_ar: 'متابعة تحصيل دفعة',
    label_en: 'Instalment collection follow-up',
    objective_ar: 'تذكير العميل بالدفعة ومعرفة موعد السداد. لا يُرسل للعميل شيء تلقائياً.',
    objective_en: 'Remind the client of the instalment and find out when it will be paid. Nothing is sent to the client automatically.',
    primary_channel: 'call',
    stage: 'حجز',
    context_blocks: ['previous_attempts', 'latest_call_summary'],
    preference_summary_fields: [],
    allowed_outcomes: [
      {
        value: 'instalment_promised',
        requires: { ...REQ_ACTUAL, reschedule_contact_date: true },
        next_action_preview: { kind: 'schedule_recontact', create_followup_type: 'instalment_collection_follow_up', use_field: 'reschedule_contact_date' },
      },
      {
        value: 'instalment_paid_reported',
        requires: { ...REQ_ACTUAL },
        waiting: 'existing_work',
        next_action_preview: { kind: 'none', note_en: 'Whoever records payments enters it in the deal\'s schedule', note_ar: 'يسجّلها المسؤول عن الدفعات في جدول الصفقة' },
      },
      {
        value: 'no_answer',
        requires: { ...REQ_ACTUAL },
        next_action_preview: { kind: 'create_followup', create_followup_type: 'instalment_collection_follow_up', delay_days: 1 },
        max_attempts: 3,
        on_max_attempts: {
          next_action: { kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay: { value: 1, unit: 'days' } },
          note_en: 'Three unanswered calls — continue on WhatsApp', note_ar: 'ثلاث مكالمات بلا رد — المتابعة عبر واتساب',
        },
        secondary: true,
      },
      {
        value: 'recontact_later',
        requires: { ...REQ_ACTUAL, reschedule_contact_date: true },
        next_action_preview: { kind: 'schedule_recontact', create_followup_type: 'instalment_collection_follow_up', use_field: 'reschedule_contact_date' },
        secondary: true,
      },
    ],
  },
];

// The inherited catalog, with source-only property search removed
// from new interactions. Historical outcome labels remain in outcomes.ts.
for (const type of FOLLOWUP_TYPES) {
  type.allowed_outcomes = type.allowed_outcomes.filter(o => o.value !== 'unanswered_request');
  if (type.script) {
    type.script.en = (type.script.en ?? []).map(s => s.replace('use Project Finder, and send a better option', 'review project information and units when useful'));
    type.script.ar = (type.script.ar ?? []).map(s => s.replace('استخدم الباحث، وأرسل خياراً أنسب', 'راجع معلومات المشاريع والوحدات عند الحاجة'));
  }
  for (const outcome of type.allowed_outcomes) {
    if (type.type === 'appointment_confirmation_call' && outcome.value === 'no_answer') {
      outcome.client_update_preview = undefined;
      outcome.next_action_preview = { kind: 'none', note_en: 'Keep the appointment and same-day confirmation. Reminder delivery requires the messaging capability.', note_ar: 'الإبقاء على الموعد وتأكيد نفس اليوم. إرسال التذكير يتطلب تفعيل الرسائل.' };
    }
    // Level Zero Phase 3: the special no-answer branches that used to live in
    // the database trigger are now data here (and editable in settings).
    if (type.type === 'appointment_booking_call' && outcome.value === 'no_answer') {
      // Level Zero Phase 4: an unanswered qualification call is retried in the
      // next shift period (any coverage). Campaign-day leads and calls
      // escalated from WhatsApp silence go back to WhatsApp; an interested
      // client who stops answering starts the interested-and-silent sequence.
      outcome.next_action_preview = {
        kind: 'create_followup', create_followup_type: 'appointment_booking_call', delay: { value: 0, unit: 'next_period' }, coverage: 'any',
        note_en: 'No answer — call again in the next shift period', note_ar: 'لا يوجد رد — معاودة الاتصال في الفترة التالية',
        variants: [
          { when: { field: 'campaign_day', present: true }, create_followup_type: 'whatsapp_follow_up', delay: { value: 1, unit: 'days' } },
          { when: { field: 'escalation_reason', equals: 'whatsapp_no_response_5d' }, create_followup_type: 'whatsapp_follow_up', delay: { value: 1, unit: 'days' } },
          { when: { client_stage: 'مهتم' }, kind: 'start_sequence', sequence: 'interested_silent' },
        ],
      };
      // After two unanswered calls in a row: an introduction from the
      // salesperson, then weekly WhatsApp (sequence unknown_interest).
      outcome.max_attempts = 2;
      outcome.on_max_attempts = {
        status: 'لا يوجد رد',
        next_action: { kind: 'start_sequence', sequence: 'unknown_interest',
          variants: [{ when: { client_stage: 'مهتم' }, kind: 'start_sequence', sequence: 'interested_silent' }] },
        note_en: 'Two unanswered calls — introduction message, then weekly WhatsApp', note_ar: 'مكالمتان بلا رد — رسالة تعريف ثم واتساب أسبوعي',
      };
    }
    if (type.type === 'follow_up_call_after_visit' && outcome.value === 'no_answer') {
      // Was config.after_visit_attempt_cap with no next task; the client now
      // keeps a next action (Level Zero invariant): WhatsApp after two days.
      outcome.max_attempts = 3;
      outcome.on_max_attempts = {
        status: 'تعذّر التواصل بعد الزيارة',
        next_action: { kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay: { value: 2, unit: 'days' } },
        note_en: 'After-visit calls stop at the attempt limit — continue on WhatsApp', note_ar: 'تتوقف مكالمات ما بعد الزيارة عند الحد — المتابعة عبر واتساب',
      };
    }
  }
  // WhatsApp silence: the sweep records `no_response` when the wait expires.
  // First silence → another WhatsApp attempt; second → a booking call.
  if (type.type === 'whatsapp_follow_up') {
    type.system_outcomes = [{
      value: 'no_response',
      attempt_field: 'whatsapp_attempt_number',
      max_attempts: 2,
      // A sequence step that got no reply continues the sequence instead.
      next_action_preview: { kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay_days: 0, carry: ['first_whatsapp_sent_at'],
        variants: [{ when: { field: 'sequence_run_id', present: true }, kind: 'continue_sequence' }] },
      on_max_attempts: {
        next_action: { kind: 'create_followup', create_followup_type: 'appointment_booking_call', delay_days: 0, set: { escalation_reason: 'whatsapp_no_response_5d' } },
      },
    }];
  }
}

// What record events (appointments, visits, reservations, financing,
// transfer, customer replies) cancel and create. Stage/status moves for these
// events stay in the database engine; the tasks, their timing and what they
// supersede are data. A task without `at_time` uses config.default_contact_time.
const ACQUISITION: FollowUpTypeKey[] = ['appointment_booking_call', 'whatsapp_follow_up', 'no_show_recovery_call', 'appointment_confirmation_call', 'same_day_appointment_confirmation'];
const RESERVATION_WORK: FollowUpTypeKey[] = [...ACQUISITION, 'follow_up_call_after_visit', 'reservation_document_follow_up'];
const MILESTONES: Partial<Record<MilestoneKey, MilestoneConfig>> = {
  appointment_booked: {
    label_en: 'Appointment booked or moved', label_ar: 'حجز موعد أو تغييره',
    supersedes: ACQUISITION,
    ends_sequences: true,
    // The calls and the WhatsApp reminder come from `appointment.reminders`.
    creates: [],
  },
  appointment_no_show: {
    label_en: 'Appointment missed', label_ar: 'لم يحضر الموعد',
    supersedes: ['appointment_confirmation_call', 'same_day_appointment_confirmation', 'appointment_reminder'],
    // Recovery call for the owner in their next shift period.
    creates: [{ type: 'no_show_recovery_call', delay: { value: 0, unit: 'next_period' }, link: 'appointment_id' }],
  },
  appointment_cancelled: {
    label_en: 'Appointment cancelled', label_ar: 'إلغاء الموعد',
    supersedes: ['appointment_confirmation_call', 'same_day_appointment_confirmation', 'no_show_recovery_call', 'appointment_reminder'],
    creates: [{ type: 'appointment_booking_call', delay_days: 0 }],
  },
  visit_recorded: {
    label_en: 'Visit recorded', label_ar: 'تسجيل زيارة',
    supersedes: [...ACQUISITION, 'appointment_reminder'],
    ends_sequences: true,
    creates: [{ type: 'follow_up_call_after_visit', delay_days: 1, only_before_stage_order: 4, link: 'visit' }],
  },
  reservation_created: {
    label_en: 'Reservation requested', label_ar: 'طلب حجز',
    supersedes: RESERVATION_WORK,
    ends_sequences: true,
    creates: [{ type: 'reservation_document_follow_up', key: 'documents', delay_ref: 'reservation.followup_days', only_before_stage_order: 6 }],
  },
  reservation_sent: {
    label_en: 'Reservation form sent', label_ar: 'إرسال نموذج الحجز',
    supersedes: ['reservation_document_follow_up'],
    creates: [{ type: 'reservation_document_follow_up', key: 'sent', delay_ref: 'reservation.followup_days', only_before_stage_order: 6 }],
  },
  reservation_confirmed: {
    label_en: 'Reservation confirmed', label_ar: 'تأكيد الحجز',
    supersedes: RESERVATION_WORK,
    ends_sequences: true,
    // Cash buyers skip financing and go straight to the ownership transfer;
    // without a payment method the document follow-up asks for it.
    creates: [
      { type: 'financing_follow_up', key: 'financing', when: { field: 'payment_method', equals: 'financing' }, delay_ref: 'financing.checkpoint_days', only_before_stage_order: 6 },
      { type: 'ownership_transfer_follow_up', key: 'cash', when: { field: 'payment_method', equals: 'cash' }, delay_days: 1, only_before_stage_order: 7 },
      { type: 'reservation_document_follow_up', key: 'unknown', when: { field: 'payment_method', present: false }, delay_days: 1, only_before_stage_order: 6 },
    ],
  },
  reservation_closed: {
    label_en: 'Reservation cancelled or expired', label_ar: 'إلغاء الحجز أو انتهاؤه',
    supersedes: ['reservation_document_follow_up', 'financing_follow_up'],
    // The client stays in the reservation stage (status «حجز ملغي» / «حجز
    // منتهي»); the owner calls the next day at the contact time, inside their
    // schedule. Never the after-visit call (owner decision, 2026-10-10).
    creates: [{ type: 'cancelled_reservation_follow_up', key: 'closed', delay: { value: 1, unit: 'days' } }],
  },
  financing_started: {
    label_en: 'Financing started or updated', label_ar: 'بدء التمويل أو تحديثه',
    // Every status update replaces the open checkpoint with the next one.
    supersedes: ['appointment_booking_call', 'whatsapp_follow_up', 'follow_up_call_after_visit', 'reservation_document_follow_up', 'financing_follow_up'],
    ends_sequences: true,
    creates: [{ type: 'financing_follow_up', key: 'checkpoint', delay_ref: 'financing.checkpoint_days', only_before_stage_order: 7 }],
  },
  financing_completed: {
    label_en: 'Financing completed', label_ar: 'اكتمال التمويل',
    supersedes: ['financing_follow_up', 'reservation_document_follow_up'],
    creates: [{ type: 'ownership_transfer_follow_up', delay_days: 0 }],
  },
  transfer_started: {
    label_en: 'Ownership transfer started', label_ar: 'بدء الإفراغ',
    supersedes: ['financing_follow_up', 'reservation_document_follow_up'],
    creates: [{ type: 'ownership_transfer_follow_up', delay_days: 1, only_on_insert: true }],
  },
  transfer_completed: {
    label_en: 'Ownership transfer completed', label_ar: 'اكتمال الإفراغ',
    supersedes: 'all',
    ends_sequences: true,
  },
  customer_reply: {
    label_en: 'Customer replied (WhatsApp or answered call)', label_ar: 'رد العميل (واتساب أو مكالمة مُجابة)',
    // The remaining sequence steps end; the reply task is created as usual.
    supersedes: [],
    ends_sequences: true,
  },
};

// Level Zero Phase 4 — timed outreach. Each step is a WhatsApp task for the
// owner with a suggested message ("task" mode, the only active mode), or a
// held automatic message ("auto" mode: written to app_customer_outbox with
// status held_capability_off and never sent until messaging is activated).
const UNANSWERED_END = 'غير متجاوب';
const step = (day: number, template_key: string, message_ar: string, message_en: string) =>
  ({ day, channel: 'whatsapp' as const, mode: 'task' as const, template_key, message_ar, message_en });
// The assistant's own rounds: held rows the assistant sends when its checks allow it (docs/whatsapp/project-agent-build.md).
const autoStep = (day: number, template_key: string, message_ar: string, message_en: string) =>
  ({ day, channel: 'whatsapp' as const, mode: 'auto' as const, template_key, message_ar, message_en });
const ASSISTANT_AR = 'السلام عليكم، ما زلنا في خدمتك في {{company}}. هل ما زلت تبحث عن عقار؟';
const ASSISTANT_EN = 'Hello from {{company}}. Are you still looking for a home? We are here to help.';
const CHECK_IN_AR = 'السلام عليكم، معك {{salesperson}} من {{company}}. هل ما زلت تبحث عن عقار؟ يسعدني مساعدتك.';
const CHECK_IN_EN = 'Hello, this is {{salesperson}} from {{company}}. Are you still looking for a property? Happy to help.';
const SEQUENCES: Record<string, SequenceConfig> = {
  assistant_follow_up: {
    label_en: 'The assistant follows up', label_ar: 'متابعة المساعد',
    task_type: 'whatsapp_follow_up',
    steps: [
      autoStep(1, 'assistant_check_in', ASSISTANT_AR, ASSISTANT_EN),
      autoStep(4, 'assistant_check_in', ASSISTANT_AR, ASSISTANT_EN),
      autoStep(11, 'assistant_last_check_in', 'السلام عليكم، هذه آخر رسالة متابعة منّا. إن احتجت أي مساعدة فنحن هنا.', 'Hello, this is our last follow-up message. We are here whenever you need us.'),
    ],
    end_status: UNANSWERED_END,
    end_after_days: 2,
  },
  unknown_interest: {
    label_en: 'Never reached: introduction, then weekly WhatsApp', label_ar: 'لم نتمكن من الوصول: تعريف ثم واتساب أسبوعي',
    task_type: 'whatsapp_follow_up',
    steps: [
      step(0, 'salesperson_introduction', 'السلام عليكم، معك {{salesperson}} من {{company}}، حاولنا التواصل معك بخصوص طلبك. متى يناسبك الاتصال؟', 'Hello, this is {{salesperson}} from {{company}}. We tried to reach you about your enquiry. When is a good time to call?'),
      step(7, 'weekly_check_in', CHECK_IN_AR, CHECK_IN_EN),
      step(14, 'weekly_check_in', CHECK_IN_AR, CHECK_IN_EN),
      step(21, 'weekly_check_in', CHECK_IN_AR, CHECK_IN_EN),
      step(28, 'last_check_in', 'السلام عليكم، هذه آخر رسالة متابعة منّا. إن احتجت أي مساعدة فنحن هنا.', 'Hello, this is our last follow-up message. We are here whenever you need us.'),
    ],
    end_status: UNANSWERED_END,
    end_after_days: 2,
  },
  interested_silent: {
    label_en: 'Interested, stopped answering', label_ar: 'مهتم وتوقف عن الرد',
    task_type: 'whatsapp_follow_up',
    steps: [
      step(0, 'interested_check_in', 'السلام عليكم، حاولت الاتصال بك. هل ما زال المشروع يناسبك؟', 'Hello, I tried to call you. Is the project still of interest?'),
      step(3, 'interested_check_in', CHECK_IN_AR, CHECK_IN_EN),
      step(7, 'weekly_check_in', CHECK_IN_AR, CHECK_IN_EN),
      step(14, 'weekly_check_in', CHECK_IN_AR, CHECK_IN_EN),
      step(21, 'weekly_check_in', CHECK_IN_AR, CHECK_IN_EN),
      step(28, 'last_check_in', 'السلام عليكم، هذه آخر رسالة متابعة منّا. إن احتجت أي مساعدة فنحن هنا.', 'Hello, this is our last follow-up message. We are here whenever you need us.'),
    ],
    end_status: UNANSWERED_END,
    end_after_days: 2,
  },
};

// Appointment reminders, relative to the appointment. The day-before
// confirmation call stays on (today's behaviour); the WhatsApp reminder on the
// day replaces the same-day call by default (switchable).
const APPOINTMENT_REMINDERS: AppointmentReminder[] = [
  { key: 'day_before_call', type: 'appointment_confirmation_call', delay: { value: -1, unit: 'at_time' }, enabled: true, channel: 'call', mode: 'task' },
  { key: 'same_day_call', type: 'same_day_appointment_confirmation', delay: { value: 0, unit: 'at_time' }, enabled: false, channel: 'call', mode: 'task' },
  // Off until the company switches it on in Settings (owner, 2026-10-18; migration 20261018120000).
  { key: 'day_whatsapp', type: 'appointment_reminder', delay: { value: 0, unit: 'at_time' }, at_time: '09:00', enabled: false, channel: 'whatsapp', mode: 'task', template_key: 'appointment_reminder',
    message_ar: 'السلام عليكم، نذكّرك بموعد زيارتك اليوم في {{project}} الساعة {{time}}. بانتظارك.', message_en: 'Hello, a reminder of your visit to {{project}} today at {{time}}. See you there.' },
];

export const DEFAULT_SALES_PROCESS: SalesProcessConfig = {
  stages: STAGES,
  followup_types: FOLLOWUP_TYPES,
  milestones: MILESTONES,
  sequences: SEQUENCES,
  appointment: { reminders: APPOINTMENT_REMINDERS },
  reservation: { followup_days: 1 },
  financing: {
    checkpoint_days: 3,
    statuses: {
      documents_required: { client_status: 'تم بدء التمويل' },
      bank_submitted: { client_status: 'البنك' },
      valuation: { client_status: 'التقييم' },
      approval: { client_status: 'موافقة التمويل' },
      checks: { client_status: 'إصدار الشيكات' },
      contract: { client_status: 'توقيع العقد' },
      rejected: { client_status: 'رفض التمويل', checkpoint_days: 1 },
      valuation_below_price: { client_status: 'التقييم أقل من السعر', checkpoint_days: 1 },
    },
  },
};

// ── accessors ────────────────────────────────────────────────────────────────

/** The single seam a future persisted/Studio-editable config slots into. */
export function getSalesProcessConfig(): SalesProcessConfig {
  return DEFAULT_SALES_PROCESS;
}

/**
 * Parse a newline-separated call-guidance override into trimmed bullet lines.
 * Returns undefined for a null/blank override so the caller falls back to the
 * hardcoded default script (a partial override never blanks the guidance).
 */
function parseScriptOverride(raw: string | null | undefined): string[] | undefined {
  if (typeof raw !== 'string') return undefined;
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.length ? lines : undefined;
}

/**
 * Merge manager-edited instruction overrides over the hardcoded config — the
 * objective text (mission Goal) AND the call-guidance script (Call Guidance
 * panel) per follow-up type. A null/blank override field falls back to the
 * default, so a partially-filled override never blanks the instruction. Keyed
 * by override.id === FollowUpTypeConfig.type. Returns the base unchanged when
 * there are no overrides (cheap common case).
 */
export function applyOverridesToConfig(
  overrides: SalesProcessOverride[] | undefined,
  base: SalesProcessConfig = DEFAULT_SALES_PROCESS,
): SalesProcessConfig {
  if (!overrides || overrides.length === 0) return base;
  const byType = new Map(overrides.map((o) => [o.id, o]));
  return {
    ...base,
    followup_types: base.followup_types.map((t) => {
      const o = byType.get(t.type);
      if (!o) return t;
      const scriptAr = parseScriptOverride(o.script_ar);
      const scriptEn = parseScriptOverride(o.script_en);
      const script =
        scriptAr || scriptEn
          ? { ar: scriptAr ?? t.script?.ar ?? [], en: scriptEn ?? t.script?.en ?? [] }
          : t.script;
      return {
        ...t,
        objective_ar: o.objective_ar?.trim() ? o.objective_ar : t.objective_ar,
        objective_en: o.objective_en?.trim() ? o.objective_en : t.objective_en,
        script,
      };
    }),
  };
}

/** Localized label for a follow-up primary channel. */
export function channelLabel(channel: string | undefined, isAr: boolean): string {
  const map: Record<string, { ar: string; en: string }> = {
    call: { ar: 'مكالمة', en: 'Call' },
    whatsapp: { ar: 'واتساب', en: 'WhatsApp' },
    manual: { ar: 'يدوي', en: 'Manual' },
  };
  const e = channel ? map[channel] : undefined;
  return e ? (isAr ? e.ar : e.en) : (channel ?? '');
}

export function getFollowUpTypeConfig(
  type: string | null | undefined,
  config: SalesProcessConfig = DEFAULT_SALES_PROCESS,
): FollowUpTypeConfig | undefined {
  if (!type) return undefined;
  return config.followup_types.find((t) => t.type === type);
}

export function getOutcomeConfig(
  type: string | null | undefined,
  outcomeValue: string | null | undefined,
  config: SalesProcessConfig = DEFAULT_SALES_PROCESS,
): FollowUpOutcomeConfig | undefined {
  if (!outcomeValue) return undefined;
  return getFollowUpTypeConfig(type, config)?.allowed_outcomes.find((o) => o.value === outcomeValue);
}

export function getStageConfig(
  stage: string | null | undefined,
  config: SalesProcessConfig = DEFAULT_SALES_PROCESS,
): SalesStageConfig | undefined {
  if (!stage) return undefined;
  return config.stages.find((s) => s.value === stage);
}

/**
 * Every stage/status/outcome value the config references — fed to
 * assertSalesProcessEnums() so a drift between the config and the live model
 * options fails loudly (correction #7's runtime half).
 */
export function collectConfigEnumRefs(config: SalesProcessConfig = DEFAULT_SALES_PROCESS): {
  stages: ClientStageValue[];
  statuses: ClientStatusValue[];
  outcomes: OutcomeValue[];
} {
  const stages = new Set<ClientStageValue>();
  const statuses = new Set<ClientStatusValue>();
  const outcomes = new Set<OutcomeValue>();
  for (const stage of config.stages) stages.add(stage.value);
  for (const type of config.followup_types) {
    for (const outcome of type.allowed_outcomes) {
      outcomes.add(outcome.value);
      if (outcome.client_update_preview?.stage) stages.add(outcome.client_update_preview.stage);
      if (outcome.client_update_preview?.status) statuses.add(outcome.client_update_preview.status);
    }
  }
  return { stages: [...stages], statuses: [...statuses], outcomes: [...outcomes] };
}
