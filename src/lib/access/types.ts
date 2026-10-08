/** Workspace access model — see docs/workspaces-access.md. */
export type WorkspaceKind = 'marketing' | 'sales' | 'inventory' | 'technical';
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

export interface MyAccess {
  user_id: string;
  is_owner: boolean;
  workspaces: MyWorkspace[];
}

export interface CatalogEntry {
  key: string;
  workspace_kind: 'system' | 'any' | WorkspaceKind;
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
