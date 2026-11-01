import { supabase } from '@/lib/supabase';
import type { MyAccess, SaveAction, WorkspaceConfig } from './types';

let previewRpc: ((name: string, args: Record<string, unknown>) => unknown) | null = null;
/** Used exclusively by dev-only, synthetic-data previews and tests. */
export function installAccessPreviewRpc(fn: NonNullable<typeof previewRpc>) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') throw new Error('Preview fixtures are development-only');
  previewRpc = fn;
}

export async function accessRpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (previewRpc) return await previewRpc(name, args) as T;
  if (!supabase) throw new Error('Access backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const loadMyAccess = () => accessRpc<MyAccess>('app_access_me');
export const loadWorkspaceConfig = (workspaceId: string) =>
  accessRpc<WorkspaceConfig>('app_access_workspace', { p_workspace: workspaceId });
export const saveWorkspace = (workspaceId: string, action: SaveAction, payload: Record<string, unknown>) =>
  accessRpc<WorkspaceConfig>('app_access_save', { p_workspace: workspaceId, p_action: action, p_payload: payload });

export interface WorkflowStepSummary {
  key: string;
  name_en: string;
  name_ar: string;
  kind: 'work' | 'approval';
  assignment: 'automatic' | 'specific' | 'pool';
  role_name_en: string | null;
  role_name_ar: string | null;
}
/** Enabled steps of a workspace's default workflow, for forms that show who does what. */
export async function loadDefaultWorkflowSteps(kind: 'marketing'): Promise<WorkflowStepSummary[]> {
  if (!supabase) return [];
  const ws = await supabase.from('app_workspaces').select('id').eq('kind', kind).maybeSingle();
  if (ws.error || !ws.data) return [];
  const wf = await supabase.from('app_workflows').select('id').eq('workspace_id', ws.data.id).eq('is_default', true).maybeSingle();
  if (wf.error || !wf.data) return [];
  const steps = await supabase.from('app_workflow_steps')
    .select('position, enabled, assignment, task_type:app_task_types(key, name_en, name_ar, kind), role:app_workspace_roles(name_en, name_ar)')
    .eq('workflow_id', wf.data.id).eq('enabled', true).order('position');
  if (steps.error) return [];
  type Row = { assignment: WorkflowStepSummary['assignment']; task_type: { key: string; name_en: string; name_ar: string; kind: 'work' | 'approval' } | null; role: { name_en: string; name_ar: string } | null };
  return (steps.data as unknown as Row[]).filter((r) => r.task_type).map((r) => ({
    key: r.task_type!.key, name_en: r.task_type!.name_en, name_ar: r.task_type!.name_ar, kind: r.task_type!.kind,
    assignment: r.assignment, role_name_en: r.role?.name_en ?? null, role_name_ar: r.role?.name_ar ?? null,
  }));
}

export const loadCoverage = (workspaceId: string) =>
  accessRpc<import('./types').CoverageConfig>('app_coverage_workspace', { p_workspace: workspaceId });
export const saveCoverage = (workspaceId: string, action: import('./types').CoverageAction, payload: Record<string, unknown>) =>
  accessRpc<import('./types').CoverageConfig>('app_coverage_save', { p_workspace: workspaceId, p_action: action, p_payload: payload });
export const loadSalesRouting = (workspaceId: string) =>
  accessRpc<import('./types').SalesRouting>('app_sales_routing_workspace', { p_workspace: workspaceId });
export const saveSalesRouting = (workspaceId: string, action: import('./types').SalesRoutingAction, payload: Record<string, unknown>) =>
  accessRpc<import('./types').SalesRouting>('app_sales_routing_save', { p_workspace: workspaceId, p_action: action, p_payload: payload });
