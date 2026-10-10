// Sales-process configuration TYPES.
//
// The config (config.ts) is the typed recipe that drives the Follow-up Workspace
// and Sales Process Studio: which outcomes a follow-up type allows, what fields
// each outcome requires, and what the workflow engine will then do (previewed to
// the human, executed by the engine — never a second write path). Stage/status
// values are the canonical live Arabic strings (arabicEnums.generated.ts);
// outcome values are the OUTCOME_CATALOG values (outcomes.ts).

import type { OutcomeValue } from './outcomes';
import type { ClientStageValue, ClientStatusValue } from './arabicEnums.generated';

/** The ten follow-up activity types the sales process supports. */
export type FollowUpTypeKey =
  | 'appointment_booking_call'
  | 'whatsapp_follow_up'
  | 'appointment_confirmation_call'
  | 'same_day_appointment_confirmation'
  | 'no_show_recovery_call'
  | 'follow_up_call_after_visit'
  | 'offer_follow_up'
  | 'reservation_payment_follow_up'
  | 'financing_follow_up'
  | 'ownership_transfer_follow_up'
  // Level Zero response engine (docs/level-zero.md).
  | 'missed_call_callback'
  | 'promised_answer'
  // Level Zero next-action engine (docs/level-zero.md, Phase 3).
  | 'evening_intro_call'
  | 'reservation_document_follow_up'
  | 'quality_review';

export type PrimaryChannel = 'call' | 'whatsapp' | 'manual';

/** Context blocks the Workspace can render above the outcome panel, per type. */
export type ContextBlockId =
  | 'lead_source'
  | 'campaign'
  | 'preferred_project'
  | 'budget'
  | 'preferred_area'
  | 'preferred_unit_type'
  | 'previous_attempts'
  | 'latest_call_summary'
  | 'latest_whatsapp'
  | 'whatsapp_status'
  | 'appointment'
  | 'project_location'
  | 'appointment_status'
  | 'sales_rep'
  | 'previous_confirmations'
  | 'suggested_template'
  | 'preference_summary'
  | 'next_recommended'
  | 'visited_project'
  | 'visit_date'
  | 'visited_units'
  | 'customer_feedback'
  | 'objections'
  | 'offer_readiness'
  | 'missed_appointment_date'
  | 'reschedule_suggestion'
  | 'offer_details';

/**
 * Hard-required fields per outcome. `appointment_created` is special — it means
 * the outcome cannot be saved unless an Appointment record was created and linked
 * (correction #8: Appointment Booked is owned by Appointment creation).
 */
export interface OutcomeRequires {
  actual_datetime?: boolean;
  appointment_id?: boolean;
  appointment_created?: boolean;
  visit?: boolean;
  reschedule_contact_date?: boolean;
  new_appointment_datetime?: boolean;
  lost_reason?: boolean;
  outcome_notes?: boolean;
  /**
   * The CLIENT's saved preferences must be complete enough to be a search
   * request (unit type, an included district, a budget — see
   * `src/lib/clients/requestReadiness.ts`). Not a follow-up field: the
   * validator checks it against `clientData`.
   */
  client_request_ready?: boolean;
}

/**
 * What the client record will look like after the workflow runs. Shown to the
 * rep as a preview BEFORE save; the actual write happens in the bound workflow
 * (single source of truth for automation). Omitting both stage and status means
 * "no client move for this outcome" (e.g. appointment_booked is owned by W3).
 */
export interface ClientUpdatePreview {
  stage?: ClientStageValue;
  status?: ClientStatusValue;
  note_ar?: string;
  note_en?: string;
}

export type NextActionKind =
  | 'create_followup'
  | 'book_appointment'
  | 'schedule_recontact'
  | 'create_offer'
  | 'none';

/** Delay units the next-action engine resolves inside the assignee's covered
 *  time (docs/level-zero.md, Phase 3). */
export type DelayUnit = 'minutes' | 'hours' | 'days' | 'next_period' | 'next_open' | 'at_time';

export interface NextActionDelay {
  value: number;
  unit: DelayUnit;
}

/** owner (the client's owner), responder (whoever completed the task) or
 *  `role:<workspace role key>`. */
export type NextActionAssignee = 'owner' | 'responder' | `role:${string}`;

/** A condition on the completed task's own fields (no-answer variants). */
export interface NextActionCondition {
  field: string;
  equals?: string;
  present?: boolean;
}

/** Preview of the next task the workflow will create (human-facing). */
export interface NextActionPreview {
  kind: NextActionKind;
  create_followup_type?: FollowUpTypeKey;
  /** Legacy delay in days (still honoured when `delay` is absent). */
  delay_days?: number;
  /** Delay with a unit, resolved inside the assignee's covered time. */
  delay?: NextActionDelay;
  /** HH:MM in the workspace timezone (default: config.default_contact_time). */
  at_time?: string;
  /** Resolve the delay in this coverage instead of the assignee's own shifts. */
  coverage?: 'sales' | 'customer_service' | 'any';
  assignee?: NextActionAssignee;
  priority?: 'low' | 'normal' | 'high';
  /** Follow-up field whose value becomes the next task's scheduled_datetime. */
  use_field?: 'reschedule_contact_date' | 'new_appointment_datetime';
  /** First matching variant replaces the action (e.g. campaign leads). */
  variants?: Array<Omit<NextActionPreview, 'kind' | 'variants'> & { kind?: NextActionKind; when: NextActionCondition }>;
  /** Fields copied from the completed task onto the next one. */
  carry?: string[];
  /** Constant fields stamped on the next task. */
  set?: Record<string, string | number | boolean>;
  note_ar?: string;
  note_en?: string;
}

/** What happens once `max_attempts` is reached. */
export interface OnMaxAttempts {
  status?: ClientStatusValue;
  next_action?: NextActionPreview | null;
  note_ar?: string;
  note_en?: string;
}

/** Why a non-terminal outcome with no next task is not a dead end. */
export type OutcomeWaiting = 'appointment' | 'existing_work' | 'customer_reply';

export interface FollowUpOutcomeConfig {
  /** The call_result value stored on the follow-up. Must be in OUTCOME_CATALOG. */
  value: OutcomeValue;
  /** Fields the rep MUST fill before this outcome can be saved (hard block). */
  requires?: OutcomeRequires;
  // NOTE: there is deliberately no `warn` list any more (2026-08-10). Missing
  // evidence — a call OR a WhatsApp conversation — no longer warns at
  // completion. Call evidence links itself and the rep cannot attach one, and
  // the user asked for the WhatsApp twin to go the same way. An outcome either
  // hard-requires a field or says nothing about it.
  /** Preview of the client stage/status the bound workflow will set. */
  client_update_preview?: ClientUpdatePreview;
  /** Preview of the next task the bound workflow will create. */
  next_action_preview?: NextActionPreview;
  /** Terminal = closes the follow-up with no further action (lost / done). */
  is_terminal?: boolean;
  /** Attempts of this outcome in a row before `on_max_attempts` applies. */
  max_attempts?: number;
  on_max_attempts?: OnMaxAttempts;
  /** Task field that counts attempts (default followup_number). */
  attempt_field?: string;
  /** Open tasks of these types are cancelled when this outcome is recorded. */
  supersedes?: FollowUpTypeKey[];
  /** Non-terminal outcomes without a next task must say what they wait on. */
  waiting?: OutcomeWaiting;
  /** Status written on the linked appointment (confirmation outcomes). */
  appointment_status?: 'confirmed' | 'rescheduled' | 'cancelled';
}

export interface ScriptConfig {
  ar?: string[];
  en?: string[];
}

export interface FollowUpTypeConfig {
  type: FollowUpTypeKey;
  label_ar: string;
  label_en: string;
  objective_ar: string;
  objective_en: string;
  primary_channel: PrimaryChannel;
  /** The lifecycle stage this activity belongs to (Arabic stage value). */
  stage?: ClientStageValue;
  context_blocks: ContextBlockId[];
  /** Client field slugs to surface in the compact Preferences summary. */
  preference_summary_fields: string[];
  /** Outcomes (with required-fields + previews) valid for THIS type only. */
  allowed_outcomes: FollowUpOutcomeConfig[];
  /** Outcomes only the engine records (e.g. WhatsApp no-response). */
  system_outcomes?: FollowUpOutcomeConfig[];
  /** The due time is a promise to the customer: never moved into coverage. */
  keep_due?: boolean;
  script?: ScriptConfig;
}

export interface SalesStageConfig {
  value: ClientStageValue;
  label_ar: string;
  label_en: string;
  order: number;
  color?: string;
  /** Activities (follow-up types) that belong to this stage. */
  followup_types: FollowUpTypeKey[];
  /**
   * SUSPENDED, not ended: ordinary follow-up is paused but the relationship is
   * live and the client is still demand we intend to serve.
   *
   * Until 2026-09-20 an empty `followup_types` was read as "terminal" — that
   * was safe while the only reason to have no activities was that the
   * relationship was over. «طلب غير مجاب» broke it: the work is real, it just
   * lives in `sales_tasks` instead of `followups`. Without this flag the stage
   * is swept into `terminalLostStages()` and those clients vanish from the
   * qualified-lead measure, flattering cost-per-qualified-lead exactly when we
   * are failing to match demand.
   */
  is_suspended?: boolean;
}

/** A task the engine creates when a record event happens (milestone). */
export interface MilestoneTask extends Omit<NextActionPreview, 'kind' | 'variants' | 'create_followup_type'> {
  type: FollowUpTypeKey;
  /** Suffix of the idempotency key (keeps one task per event and key). */
  key?: string;
  /** Only while the client's stage order is below this. */
  only_before_stage_order?: number;
  /** Only when the record is created (not on later status changes). */
  only_on_insert?: boolean;
  /** Only when the anchor (e.g. the appointment) is still in the future. */
  only_if_future?: boolean;
  /** Never earlier than now. */
  not_before_now?: boolean;
  /** Stamp the record id on the task under this field. */
  link?: 'appointment_id' | 'visit';
}

export interface MilestoneConfig {
  label_en: string;
  label_ar: string;
  /** Open tasks of these types are cancelled ('all' = every open task). */
  supersedes?: FollowUpTypeKey[] | 'all';
  creates?: MilestoneTask[];
}

export type MilestoneKey =
  | 'appointment_booked' | 'appointment_no_show' | 'appointment_cancelled' | 'visit_recorded' | 'offer_issued'
  | 'reservation_created' | 'reservation_closed' | 'financing_started' | 'financing_completed'
  | 'transfer_started' | 'transfer_completed' | 'customer_reply';

export interface SalesProcessConfig {
  stages: SalesStageConfig[];
  followup_types: FollowUpTypeConfig[];
  /** Record events → superseded and created tasks (docs/level-zero.md). */
  milestones?: Partial<Record<MilestoneKey, MilestoneConfig>>;
}

/**
 * Sales Process Studio ↔ Workflow binding metadata (stored on workflow.metadata).
 * Used to resolve which workflow implements a given stage/activity/outcome and
 * to detect drift (a Studio-managed workflow edited by hand in the Builder).
 */
export interface SalesWorkflowBinding {
  sales_stage?: string;
  activity_type?: FollowUpTypeKey | string;
  outcome?: OutcomeValue | string;
}
