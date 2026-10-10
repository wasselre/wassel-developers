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

const APPOINTMENT_BOOKED: FollowUpOutcomeConfig = {
  // Owned by the Appointment Created workflow (W3). The Workspace requires an
  // Appointment record to be created+linked; it does NOT move the client here.
  value: 'appointment_booked',
  requires: { ...REQ_ACTUAL, appointment_created: true },
  next_action_preview: { kind: 'book_appointment', note_en: 'Create appointment → confirmation follow-ups', note_ar: 'إنشاء موعد → متابعات تأكيد' },
};

// ── stages (Arabic values, ordered along the lifecycle) ──────────────────────

const STAGES: SalesStageConfig[] = [
  { value: 'جديد', label_ar: 'جديد', label_en: 'New', order: 0, color: '#3B82F6', followup_types: ['appointment_booking_call'] },
  { value: 'مهتم', label_ar: 'مهتم', label_en: 'Interested', order: 1, color: '#C09B5F', followup_types: ['appointment_booking_call', 'whatsapp_follow_up', 'offer_follow_up'] },
  { value: 'موعد زيارة', label_ar: 'تم حجز موعد', label_en: 'Appointment Booked', order: 2, color: '#10B981', followup_types: ['appointment_confirmation_call', 'same_day_appointment_confirmation', 'no_show_recovery_call'] },
  { value: 'زيارة', label_ar: 'زار المشروع', label_en: 'Visited', order: 3, color: '#10B981', followup_types: ['follow_up_call_after_visit', 'offer_follow_up'] },
  { value: 'طلب حجز', label_ar: 'طلب حجز', label_en: 'Requested Reservation', order: 4, color: '#C09B5F', followup_types: ['reservation_payment_follow_up'] },
  { value: 'حجز', label_ar: 'حجز', label_en: 'Reservation', order: 5, color: '#10B981', followup_types: ['reservation_payment_follow_up'] },
  { value: 'تمويل', label_ar: 'تمويل', label_en: 'Financing', order: 6, color: '#C09B5F', followup_types: ['financing_follow_up'] },
  { value: 'الإفراغ', label_ar: 'الإفراغ', label_en: 'Ownership Transfer', order: 7, color: '#C09B5F', followup_types: ['ownership_transfer_follow_up'] },
  { value: 'مغلق ناجح', label_ar: 'مغلق ناجح', label_en: 'Closed Won', order: 8, color: '#10B981', followup_types: [] },
  { value: 'غير مؤهل', label_ar: 'غير مؤهل', label_en: 'Unqualified', order: 10, color: '#6B7280', followup_types: [] },
  { value: 'خاسر', label_ar: 'خاسر', label_en: 'Lost', order: 11, color: '#8E4E3A', followup_types: [] },
  // Terminal — client wants a rental we don't offer. No follow-up type maps here.
  { value: 'يريد إيجار', label_ar: 'يريد إيجار', label_en: 'Wants Rent', order: 12, color: '#8E4E3A', followup_types: [] },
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
    allowed_outcomes: [
      APPOINTMENT_BOOKED,
      {
        value: 'interested',
        requires: { ...REQ_ACTUAL },
        client_update_preview: { stage: 'مهتم', status: 'مهتم' },
        next_action_preview: { kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay_days: 1 },
      },
      noAnswer('appointment_booking_call', 1),
      recontactLater('appointment_booking_call'),
      notInterested('غير مؤهل'),
      wantsRent(),
      unansweredRequest(),
      { value: 'invalid_number', requires: { ...REQ_ACTUAL, lost_reason: true }, client_update_preview: { stage: 'غير مؤهل', status: 'رقم خاطئ' }, is_terminal: true },
      { value: 'duplicate', requires: { ...REQ_ACTUAL, lost_reason: true }, client_update_preview: { stage: 'غير مؤهل', status: 'مكرر' }, is_terminal: true },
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
        value: 'request_offer',
        requires: { ...REQ_ACTUAL },
        client_update_preview: { status: 'تم طلب عرض سعر' },
        next_action_preview: { kind: 'none', note_en: 'Create the quotation separately; issuing it creates its follow-up', note_ar: 'أنشئ عرض السعر بشكل منفصل؛ إصداره ينشئ متابعته' },
      },
      {
        // Client replied "recontact later" — only offered after the client has
        // actually responded (gated in the OutcomePanel to the reply phase).
        value: 'recontact_later',
        requires: { ...REQ_ACTUAL, reschedule_contact_date: true },
        client_update_preview: { status: 'إعادة تواصل لاحقًا' },
        next_action_preview: { kind: 'schedule_recontact', create_followup_type: 'whatsapp_follow_up', use_field: 'reschedule_contact_date' },
      },
      notInterested('غير مؤهل'),
      wantsRent(),
      unansweredRequest(),
      {
        // The rep deliberately did NOT send a message. A pre-reply action (shown
        // before any customer response). Requires a reason (notes) + the next
        // contact date; the workflow schedules the next WhatsApp on that date.
        // 'wrong_time' was removed from WhatsApp — this is its honest replacement
        // for "not the right moment to message".
        value: 'no_message_sent',
        requires: { ...REQ_ACTUAL, outcome_notes: true, reschedule_contact_date: true },
        next_action_preview: { kind: 'schedule_recontact', create_followup_type: 'whatsapp_follow_up', use_field: 'reschedule_contact_date', note_en: 'No message sent — schedule the next WhatsApp on the chosen date', note_ar: 'لم تُرسل رسالة — جدولة متابعة واتساب في التاريخ المحدد' },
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
      notInterested('غير مؤهل'),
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
      notInterested('غير مؤهل'),
      noAnswer('no_show_recovery_call', 1),
      recontactLater('no_show_recovery_call'),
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
    context_blocks: ['visited_project', 'visit_date', 'visited_units', 'customer_feedback', 'budget', 'objections', 'offer_readiness'],
    preference_summary_fields: ['budget', 'preferred_unit_type'],
    allowed_outcomes: [
      { value: 'request_offer', requires: { ...REQ_ACTUAL, outcome_notes: true }, client_update_preview: { status: 'تم طلب عرض سعر' }, next_action_preview: { kind: 'create_offer', note_en: 'Create/open offer + offer follow-up', note_ar: 'إنشاء/فتح عرض سعر + متابعة العرض' } },
      { value: 'still_interested', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'مهتم' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'follow_up_call_after_visit', delay_days: 2 } },
      { value: 'needs_financing_info', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'يحتاج معلومات تمويل' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'follow_up_call_after_visit', delay_days: 2, note_en: 'Send financing info on WhatsApp', note_ar: 'إرسال معلومات التمويل عبر واتساب' } },
      { value: 'family_discussion', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'نقاش عائلي' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'follow_up_call_after_visit', delay_days: 3 } },
      // Wants to come again → re-enter the booking cycle (a fresh booking call).
      { value: 'requested_another_visit', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'مهتم' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'appointment_booking_call', delay_days: 0, note_en: 'Arrange another visit; keep the sales stage', note_ar: 'ترتيب زيارة أخرى مع الإبقاء على المرحلة' } },
      // Visited a different project → at-risk; NOT auto-lost. A Sales-Manager
      // review task gives the at-risk lead an explicit owner (assignment is set
      // in the workflow + editable via the Studio assignments overlay).
      { value: 'visited_other_project', requires: { ...REQ_ACTUAL, outcome_notes: true }, client_update_preview: { status: 'زار مشروعًا آخر — للمراجعة' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'follow_up_call_after_visit', delay_days: 1, note_en: 'Manager review task (keep nurturing)', note_ar: 'مهمة مراجعة للمدير (الاستمرار في المتابعة)' } },
      // Call later → reschedule the after-visit call to the chosen date.
      { value: 'recontact_later', requires: { ...REQ_ACTUAL, reschedule_contact_date: true }, client_update_preview: { status: 'إعادة تواصل لاحقًا' }, next_action_preview: { kind: 'schedule_recontact', create_followup_type: 'follow_up_call_after_visit', use_field: 'reschedule_contact_date' } },
      // Wrong number / unreachable → terminal (unqualified).
      { value: 'invalid_number', requires: { ...REQ_ACTUAL, lost_reason: true }, client_update_preview: { stage: 'غير مؤهل', status: 'رقم خاطئ' }, is_terminal: true },
      notInterested('خاسر'),
      noAnswer('follow_up_call_after_visit', 1),
    ],
  },
  {
    type: 'offer_follow_up',
    label_ar: 'متابعة عرض السعر',
    label_en: 'Offer Follow-up',
    objective_ar: 'تحويل العرض إلى دفعة حجز',
    objective_en: 'Convert the offer into a reservation payment',
    primary_channel: 'call',
    // Quotations are an activity, not a client sales stage.
    context_blocks: ['offer_details', 'preference_summary'],
    preference_summary_fields: ['budget'],
    allowed_outcomes: [
      { value: 'offer_accepted', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'تم قبول العرض' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'offer_follow_up', delay_days: 1, note_en: 'Prepare the reservation record when the client proceeds', note_ar: 'تجهيز سجل الحجز عند رغبة العميل بالمضي' } },
      { value: 'waiting_decision', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'بانتظار القرار' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'offer_follow_up', delay_days: 2 } },
      { value: 'needs_financing_info', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'يحتاج معلومات تمويل' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'offer_follow_up', delay_days: 2 } },
      { value: 'offer_rejected', requires: { ...REQ_ACTUAL, lost_reason: true }, client_update_preview: { stage: 'خاسر', status: 'تم رفض العرض' }, is_terminal: true },
      noAnswer('offer_follow_up', 1),
      recontactLater('offer_follow_up'),
    ],
  },
  {
    type: 'reservation_payment_follow_up',
    label_ar: 'متابعة الحجز',
    label_en: 'Reservation Follow-up',
    objective_ar: 'متابعة الحجز وتأكيده يدويًا ثم بدء التمويل عند الحاجة',
    objective_en: 'Follow up the reservation, confirm it manually, and start financing when needed',
    primary_channel: 'call',
    stage: 'حجز',
    context_blocks: ['offer_details'],
    preference_summary_fields: [],
    allowed_outcomes: [
      { value: 'payment_received', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'تم استلام دفعة الحجز' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'reservation_payment_follow_up', delay_days: 1, note_en: 'Payment recorded; confirmation and financing remain separate agent actions', note_ar: 'تم تسجيل الدفعة؛ تأكيد الحجز وبدء التمويل إجراءان منفصلان للموظف' } },
      { value: 'payment_pending', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'بانتظار دفعة الحجز' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'reservation_payment_follow_up', delay_days: 2 } },
      noAnswer('reservation_payment_follow_up', 1),
      recontactLater('reservation_payment_follow_up'),
    ],
  },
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
    allowed_outcomes: [
      { value: 'documents_pending', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'البنك' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'financing_follow_up', delay_days: 2 } },
      { value: 'payment_received', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'التقييم' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'financing_follow_up', delay_days: 3 } },
      { value: 'waiting_decision', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'البنك' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'financing_follow_up', delay_days: 2 } },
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
      notInterested('غير مؤهل'),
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
    context_blocks: ['offer_details'],
    preference_summary_fields: [],
    allowed_outcomes: [
      { value: 'documents_pending', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'بانتظار دفعة الحجز' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'reservation_document_follow_up', delay_days: 1 } },
      { value: 'payment_received', requires: { ...REQ_ACTUAL }, client_update_preview: { status: 'تم استلام دفعة الحجز' }, next_action_preview: { kind: 'create_followup', create_followup_type: 'reservation_payment_follow_up', delay_days: 1, note_en: 'Documents in — confirm the reservation manually', note_ar: 'وصلت المستندات — أكّد الحجز يدوياً' } },
      noAnswer('reservation_document_follow_up', 1),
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
];

// Alkhoyool uses the inherited catalog, with source-only property search removed
// from new interactions. Historical outcome labels remain in outcomes.ts.
for (const type of FOLLOWUP_TYPES) {
  type.allowed_outcomes = type.allowed_outcomes.filter(o => o.value !== 'unanswered_request');
  if (type.script) {
    type.script.en = (type.script.en ?? []).map(s => s.replace('use Project Finder, and send a better option', 'review project information and units when useful'));
    type.script.ar = (type.script.ar ?? []).map(s => s.replace('استخدم الباحث، وأرسل خياراً أنسب', 'راجع معلومات المشاريع والوحدات عند الحاجة'));
  }
  for (const outcome of type.allowed_outcomes) {
    if (outcome.value === 'request_offer') outcome.next_action_preview = { kind: 'create_followup', create_followup_type: 'offer_follow_up', delay_days: 0, note_en: 'Open an offer preparation task; no offer or price is invented.', note_ar: 'إنشاء مهمة إعداد عرض السعر — دون إنشاء سعر افتراضي.' };
    if (type.type === 'appointment_confirmation_call' && outcome.value === 'no_answer') {
      outcome.client_update_preview = undefined;
      outcome.next_action_preview = { kind: 'none', note_en: 'Keep the appointment and same-day confirmation. Reminder delivery requires the messaging capability.', note_ar: 'الإبقاء على الموعد وتأكيد نفس اليوم. إرسال التذكير يتطلب تفعيل الرسائل.' };
    }
    // Level Zero Phase 3: the special no-answer branches that used to live in
    // the database trigger are now data here (and editable in settings).
    if (type.type === 'appointment_booking_call' && outcome.value === 'no_answer') {
      // Campaign-day leads and calls escalated from WhatsApp silence go back to WhatsApp.
      outcome.next_action_preview = {
        ...outcome.next_action_preview!,
        variants: [
          { when: { field: 'campaign_day', present: true }, create_followup_type: 'whatsapp_follow_up' },
          { when: { field: 'escalation_reason', equals: 'whatsapp_no_response_5d' }, create_followup_type: 'whatsapp_follow_up' },
        ],
      };
      // Wassel's cap: after 10 unanswered booking calls in a row, continue on WhatsApp.
      outcome.max_attempts = 10;
      outcome.on_max_attempts = {
        status: 'لا يوجد رد',
        next_action: { kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay_days: 1 },
        note_en: 'No answer after the maximum attempts — continue on WhatsApp', note_ar: 'لا يوجد رد بعد الحد الأقصى من المحاولات — المتابعة عبر واتساب',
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
      next_action_preview: { kind: 'create_followup', create_followup_type: 'whatsapp_follow_up', delay_days: 0, carry: ['first_whatsapp_sent_at'] },
      on_max_attempts: {
        next_action: { kind: 'create_followup', create_followup_type: 'appointment_booking_call', delay_days: 0, set: { escalation_reason: 'whatsapp_no_response_5d' } },
      },
    }];
  }
}

// What record events (appointments, visits, offers, reservations, financing,
// transfer, customer replies) cancel and create. Stage/status moves for these
// events stay in the database engine; the tasks, their timing and what they
// supersede are data. A task without `at_time` uses config.default_contact_time.
const ACQUISITION: FollowUpTypeKey[] = ['appointment_booking_call', 'whatsapp_follow_up', 'no_show_recovery_call', 'appointment_confirmation_call', 'same_day_appointment_confirmation'];
const MILESTONES: Partial<Record<MilestoneKey, MilestoneConfig>> = {
  appointment_booked: {
    label_en: 'Appointment booked or moved', label_ar: 'حجز موعد أو تغييره',
    supersedes: ACQUISITION,
    creates: [
      { type: 'appointment_confirmation_call', key: 'before', delay: { value: -1, unit: 'at_time' }, only_if_future: true, not_before_now: true, link: 'appointment_id' },
      { type: 'same_day_appointment_confirmation', key: 'same', delay: { value: 0, unit: 'at_time' }, only_if_future: true, not_before_now: true, link: 'appointment_id' },
    ],
  },
  appointment_no_show: {
    label_en: 'Appointment missed', label_ar: 'لم يحضر الموعد',
    supersedes: ['appointment_confirmation_call', 'same_day_appointment_confirmation'],
    creates: [{ type: 'no_show_recovery_call', delay_days: 0, link: 'appointment_id' }],
  },
  appointment_cancelled: {
    label_en: 'Appointment cancelled', label_ar: 'إلغاء الموعد',
    supersedes: ['appointment_confirmation_call', 'same_day_appointment_confirmation', 'no_show_recovery_call'],
    creates: [{ type: 'appointment_booking_call', delay_days: 0 }],
  },
  visit_recorded: {
    label_en: 'Visit recorded', label_ar: 'تسجيل زيارة',
    supersedes: ACQUISITION,
    creates: [{ type: 'follow_up_call_after_visit', delay_days: 1, only_before_stage_order: 4, link: 'visit' }],
  },
  offer_issued: {
    label_en: 'Price offer issued', label_ar: 'إصدار عرض سعر',
    supersedes: ['offer_follow_up'],
    creates: [{ type: 'offer_follow_up', delay_days: 1, only_before_stage_order: 4 }],
  },
  reservation_created: {
    label_en: 'Reservation requested or confirmed', label_ar: 'طلب حجز أو تأكيده',
    supersedes: [...ACQUISITION, 'follow_up_call_after_visit', 'offer_follow_up', 'reservation_payment_follow_up'],
    creates: [{ type: 'reservation_payment_follow_up', delay_days: 1, only_before_stage_order: 6 }],
  },
  reservation_closed: {
    label_en: 'Reservation cancelled or expired', label_ar: 'إلغاء الحجز أو انتهاؤه',
    supersedes: ['reservation_payment_follow_up'],
  },
  financing_started: {
    label_en: 'Financing started or updated', label_ar: 'بدء التمويل أو تحديثه',
    supersedes: ['appointment_booking_call', 'whatsapp_follow_up', 'follow_up_call_after_visit', 'offer_follow_up', 'reservation_payment_follow_up'],
    creates: [{ type: 'financing_follow_up', delay_days: 1, only_on_insert: true, only_before_stage_order: 7 }],
  },
  financing_completed: {
    label_en: 'Financing completed', label_ar: 'اكتمال التمويل',
    supersedes: ['financing_follow_up', 'reservation_payment_follow_up', 'offer_follow_up'],
    creates: [{ type: 'ownership_transfer_follow_up', delay_days: 0 }],
  },
  transfer_started: {
    label_en: 'Ownership transfer started', label_ar: 'بدء الإفراغ',
    supersedes: ['financing_follow_up', 'reservation_payment_follow_up', 'offer_follow_up'],
    creates: [{ type: 'ownership_transfer_follow_up', delay_days: 1, only_on_insert: true }],
  },
  transfer_completed: {
    label_en: 'Ownership transfer completed', label_ar: 'اكتمال الإفراغ',
    supersedes: 'all',
  },
  customer_reply: {
    label_en: 'Customer replied on WhatsApp', label_ar: 'رد العميل عبر واتساب',
    // Sequence steps (Phase 4) are listed here so a reply ends them.
    supersedes: [],
  },
};

export const DEFAULT_SALES_PROCESS: SalesProcessConfig = {
  stages: STAGES,
  followup_types: FOLLOWUP_TYPES,
  milestones: MILESTONES,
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
