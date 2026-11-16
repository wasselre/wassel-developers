/**
 * Workspace access model — see docs/workspaces-access.md.
 * A kind is a row of app_workspace_kinds: a new one takes that row and no code.
 */
export type WorkspaceKind = string;
export type Scope = 'none' | 'own' | 'team' | 'all';
export type GrantScope = Exclude<Scope, 'none'>;

export interface MyWorkspace {
  id: string;
  kind: WorkspaceKind;
  name_en: string;
  name_ar: string;
  member: boolean;
  can_configure: boolean;
  /** Only permissions the person holds; missing keys mean `none`. */
  permissions: Record<string, GrantScope>;
}

/** One row of app_workspace_kinds: how a kind of workspace is named and shown. */
export interface WorkspaceKindEntry { kind: WorkspaceKind; name_en: string; name_ar: string; icon: string; sort: number }

/**
 * One row of app_model_grants: which permission opens a record type. A null key
 * means system owners only. The database applies the same row to every save.
 */
export interface ModelGrant {
  model: string;
  kind: WorkspaceKind;
  view: string | null;
  edit: string | null;
  delete: string | null;
  /** Never in the menu, for anyone. */
  hidden: boolean;
  /** Permission key → fields that also need it. */
  guarded: Record<string, string[]>;
}

export interface MyAccess {
  user_id: string;
  is_owner: boolean;
  kinds: WorkspaceKindEntry[];
  model_grants: ModelGrant[];
  workspaces: MyWorkspace[];
}

export interface CatalogEntry {
  key: string;
  workspace_kind: WorkspaceKind;
  scoped: boolean;
  external: boolean;
  label_en: string;
  label_ar: string;
  sort: number;
}

export interface RolePermission { key: string; scope: GrantScope }
export interface WorkspaceRole {
  id: string;
  key: string | null;
  name_en: string;
  name_ar: string;
  description: string | null;
  permissions: RolePermission[];
  member_count: number;
}
export interface WorkspaceMember {
  id: string;
  user_id: string;
  status: 'invited' | 'active' | 'removed';
  team_id: string | null;
  name_en: string;
  name_ar: string;
  email: string;
  is_active: boolean;
  role_ids: string[];
}
export interface WorkspaceTeam { id: string; name_en: string; name_ar: string; leader_user_id: string | null }
export type TaskKind = 'work' | 'approval';
export type DurationUnit = 'hours' | 'days';
export interface TaskType {
  id: string;
  key: string;
  name_en: string;
  name_ar: string;
  kind: TaskKind;
  duration_value: number;
  duration_unit: DurationUnit;
  active: boolean;
  sort: number;
  role_ids: string[];
}
export type Assignment = 'automatic' | 'specific' | 'pool';
export interface WorkflowStep {
  id?: string;
  position?: number;
  task_type_id: string;
  enabled: boolean;
  duration_value: number | null;
  duration_unit: DurationUnit | null;
  responsible_role_id: string | null;
  assignment: Assignment;
  specific_user_id: string | null;
  return_to_position: number | null;
}
export interface Workflow {
  id: string;
  key: string;
  name_en: string;
  name_ar: string;
  is_default: boolean;
  applies_to: string[];
  steps: WorkflowStep[];
}
export interface CapacityRow {
  id?: string;
  role_id: string | null;
  user_id: string | null;
  task_type_id: string | null;
  per_day: number;
}
export interface DirectoryPerson { id: string; name_en: string; name_ar: string; email: string }
export interface AuditEntry { at: string; action: string; actor_user_id: string | null; payload: Record<string, unknown> }

export interface WorkspaceConfig {
  workspace: { id: string; kind: WorkspaceKind; name_en: string; name_ar: string; default_role_id: string | null };
  my_permissions: Record<string, Scope>;
  is_owner: boolean;
  catalog: CatalogEntry[];
  roles: WorkspaceRole[];
  members: WorkspaceMember[];
  teams: WorkspaceTeam[];
  task_types: TaskType[];
  workflows: Workflow[];
  capacity: CapacityRow[];
  owners: string[];
  directory: DirectoryPerson[];
  audit: AuditEntry[];
}

export type SaveAction =
  | 'role_save' | 'role_delete' | 'member_save' | 'member_remove' | 'team_save' | 'team_delete'
  | 'settings_save' | 'task_type_save' | 'task_type_delete' | 'workflow_save' | 'workflow_delete'
  | 'capacity_save' | 'owner_add' | 'owner_remove';

const RANK: Record<Scope, number> = { none: 0, own: 1, team: 2, all: 3 };
export const scopeRank = (s: Scope | undefined) => RANK[s ?? 'none'];
export const atLeast = (have: Scope | undefined, need: Scope) => scopeRank(have) >= RANK[need];

// ---------------------------------------------------------------- coverage (Level Zero)
export type CoverageKind = 'customer_service' | 'sales';
export type ShiftLevel = 'primary' | 'backup';
export interface ShiftMember { user_id: string; level: ShiftLevel; sort?: number }
export interface Shift {
  id?: string;
  coverage: CoverageKind;
  name_en: string;
  name_ar: string;
  /** 0 = Sunday … 6 = Saturday. */
  days: number[];
  start_time: string;
  end_time: string;
  active: boolean;
  sort: number;
  members: ShiftMember[];
}
export interface Closure {
  id?: string;
  kind: 'holiday' | 'closure';
  label: string;
  starts_on: string;
  ends_on: string;
  coverage: CoverageKind | null;
  from_time: string | null;
  to_time: string | null;
}
export interface Absence { id?: string; user_id: string; starts_at: string; ends_at: string; cover_user_id: string | null; note: string | null }
export type RealtimeFor = 'new_lead' | 'active_customer' | 'all';
export type EscalationMode = 'log_only' | 'live';
export interface QualitySettings { enabled: boolean; calls_per_week: number; conversations_per_week: number; roles: string[]; weekday: number }
export interface OpsSettings {
  timezone: string;
  targets: {
    message_response_minutes: number;
    first_call_minutes: number;
    missed_call_callback_minutes: number;
    inbound_answer_rate_pct: number;
    backlog_due_after_opening_minutes: number;
    call_answer_coverages: CoverageKind[];
  };
  /** mode (Phase 5): log_only records escalations without notifying anyone (baseline week); live notifies. */
  escalation: { warn_backup_before_minutes: number; digest_every_minutes: number; supervisor_role: string; supervisor_user_id?: string; realtime_for: RealtimeFor[]; mode?: EscalationMode };
  /** The acknowledgement is only queued as a held row; nothing is sent. */
  outside_hours: { ack_enabled: boolean; ack_template: string; call_callback_after_opening_minutes: number };
  /** A connection with no successful activity for this long is stale. */
  health: { stale_minutes: number };
  /** Contact capture (activation switch, off by default; see docs/level-zero.md). */
  capture: { enabled: boolean; since: string | null };
  /** Weekly quality reviews (Phase 5): sampled per employee holding one of the roles, on the weekday (0 = Sunday). */
  quality?: QualitySettings;
  /** Daily Level Zero digest to the supervisor (in-app). */
  digest?: { daily_enabled: boolean };
  /** Set when stored settings no longer validate; the screen shows defaults. */
  invalid?: string;
}
export interface CoverageWindow { shift_id?: string; coverage: CoverageKind; starts_at: string; ends_at: string }

// ---------------------------------------------------------------- working schedules (20261010200100)
/** The coverage a role gives while on duty ('none' = never counted, e.g. the manager). */
export type RoleCoverage = CoverageKind | 'none';
// ---------------------------------------------------------------- duties (20261010200200)
/** The fixed duty list: who answers what, on the schedule. */
export type DutyKey = 'whatsapp_replies' | 'inbound_calls' | 'new_lead_calls' | 'missed_call_callbacks' | 'own_followups';
/** A block of a role's week: days, hours and the duties held then. */
export interface ScheduleRange { id?: string; days: number[]; start_time: string; end_time: string; sort?: number; duties?: DutyKey[] }
export interface RoleSchedule {
  role_id: string; key: string | null; name_en: string; name_ar: string;
  coverage: RoleCoverage; level: ShiftLevel; schedules: ScheduleRange[]; holders: number;
}
/**
 * A person's override: own hours (mode work, role_id null; duties null = their
 * roles' duties), another role on these days (role_id set; duties null = that
 * role's duties), duties added or removed (mode add / remove), or time off.
 */
export interface MemberSchedule {
  id?: string; user_id: string; role_id: string | null; mode: 'work' | 'off' | 'add' | 'remove'; level: ShiftLevel | null;
  days: number[]; start_time: string; end_time: string; valid_from: string | null; valid_to: string | null; note: string | null; sort?: number;
  duties?: DutyKey[] | null;
}
export interface MemberProfile { user_id: string; work_whatsapp: string | null }
export interface DutyWindow { user_id: string; role_id: string; coverage: CoverageKind; level: ShiftLevel; source: 'role_default' | 'personal' | 'role_on_day'; starts_at: string; ends_at: string }
export interface RoleHoursWindow { role_id: string; coverage: CoverageKind; starts_at: string; ends_at: string }
/** Who holds which duty when (merged per person and duty); sources: role_default, personal, role_on_day, added. */
export interface RosterWindow { user_id: string; duty: DutyKey; starts_at: string; ends_at: string; sources: string[] }
/** One duty right now: its holders (until when), who is next, the standard whose hours apply and whether that is a real gap. */
export interface DutyNow {
  duty: DutyKey;
  holders: Array<{ user_id: string; covering_for: string | null; until: string | null }>;
  next: { at: string; user_ids: string[] } | null;
  rule: { key: string; label_en: string; label_ar: string; in_hours: boolean } | null;
  gap: boolean;
}
/** A part of a standard's hours when nobody holds its duty. */
export interface DutyGap { duty: DutyKey; rule: string; label_en: string; label_ar: string; starts_at: string; ends_at: string }
/** My Work: the duties I hold now. */
export interface MyDuty { now: string; timezone: string; duties: DutyKey[]; on_duty: boolean; until: string | null; covering_for: string | null; next_at: string | null; next_duties: DutyKey[] }

// ---------------------------------------------------------------- service rules (20261010200100)
export type ServiceWhat = 'message_reply' | 'new_lead_first_call' | 'missed_call_callback' | 'inbound_call_answer';
export interface RuleHours { days: number[]; start: string; end: string }
export interface OutsideHandling { mode: 'next_open' | 'window' | 'not_measured'; after_open_minutes: number; not_before?: string; due_by?: string }
export interface Apology { enabled: boolean; template_key: string; message_ar: string; message_en: string }
/** Rule 4: which new leads are ad leads (the others are not measured). */
export interface LeadMarkers { ad_sources: string[]; ad_fields: boolean }
export interface ServiceRule {
  id?: string; key: string; label_en: string; label_ar: string; what: ServiceWhat; channel: 'whatsapp' | 'call'; lines: 'official';
  official_numbers: string[]; hours: RuleHours[]; target_minutes: number | null; target_pct: number;
  /** 'duty:<key>' (legacy: 'on_duty' or 'role:<key>'). */
  responsible: string;
  clock_start: 'first_message' | 'lead_arrival' | 'missed_call' | 'call_arrival';
  done_by: 'human_reply' | 'call_tap' | 'human_answer';
  outside: OutsideHandling; apology: Apology | Record<string, never>; enabled: boolean; sort: number;
  /** Rule 4 only ({} elsewhere). */
  lead_markers?: LeadMarkers | Record<string, never>;
  /** The duty responsible (read-only, from responsible). */
  duty?: DutyKey;
  updated_at?: string;
}
export interface ServiceRuleVersion { id: number; saved_at: string; saved_by: string | null; note: string | null }

export interface CoverageConfig {
  settings: OpsSettings; closures: Closure[]; absences: Absence[]; week: CoverageWindow[];
  roles: RoleSchedule[]; member_schedules: MemberSchedule[]; member_profiles: MemberProfile[];
  service_rules: ServiceRule[]; service_rule_versions: ServiceRuleVersion[];
  /** Who is on duty in the next seven days, and each coverage role's own hours. */
  duty: DutyWindow[]; role_hours: RoleHoursWindow[]; week_from: string;
  /** Shifts before working schedules replaced them (read-only history). */
  legacy_shifts: Shift[];
  /** The duty roster (20261010200200): the duty list, who holds what in the next seven days, right now, the real gaps. */
  duty_keys?: DutyKey[]; roster?: RosterWindow[]; right_now?: DutyNow[]; gaps?: DutyGap[]; now?: string;
  /** Main's incoming-call alerts (read-only here): whether routing is on and how recipients are chosen. */
  incoming_alerts?: { enabled: boolean; recipient_scope: 'fixed' | 'inbound_calls_duty'; has_recipient: boolean } | null;
}
export type CoverageAction = 'ops_settings_save' | 'closure_save' | 'closure_delete' | 'absence_save' | 'absence_delete'
  | 'role_schedule_save' | 'member_schedule_save' | 'member_schedule_delete' | 'member_profile_save' | 'service_rule_save';

/** Sales routing settings that used to live on the legacy Sales settings page (20261011090000). */
export interface SalesRoutingMember { user_id: string; available: boolean; project_ids: string[] }
export interface SalesInterestSignal { signal: 'form' | 'campaign' | 'ad'; value: string; project_id: string }
export interface SalesRouting {
  /** Every active member: whether new work is routed to them, and the projects whose leads they get first. */
  members: SalesRoutingMember[];
  /** Lead form / campaign / ad → project: how a lead's project interest is resolved. */
  mappings: SalesInterestSignal[];
  /** creator_keeps_client: a client someone enters by hand stays theirs (migration 20261116990000; absent before it = on). */
  policy: { unknown_project: 'any_available' | 'manager_queue'; cancelled_tasks_count: boolean; creator_keeps_client?: boolean };
  projects: { id: string; name: string }[];
}
export type SalesRoutingAction = 'member_routing_save' | 'interest_save';
