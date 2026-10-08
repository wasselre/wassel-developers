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

export const loadMyAccess = () => accessRpc<MyAccess>('alk_access_me');
export const loadWorkspaceConfig = (workspaceId: string) =>
  accessRpc<WorkspaceConfig>('alk_access_workspace', { p_workspace: workspaceId });
export const saveWorkspace = (workspaceId: string, action: SaveAction, payload: Record<string, unknown>) =>
  accessRpc<WorkspaceConfig>('alk_access_save', { p_workspace: workspaceId, p_action: action, p_payload: payload });
