// Database access for Settings → Backups. Subscription changes go through the wallet RPC;
// this feature's own table receives restore requests only. Tests inject a fake implementation.

import { supabase } from '@/lib/supabase';

export type BackupAddonState = 'unknown' | 'off' | 'requested' | 'on';

export interface BackupRestoreRequest {
  id: string;
  action: 'restore';
  restore_to: string;
  requested_at: string;
  requested_by_name: string | null;
  state: 'requested' | 'done' | 'refused' | 'cancelled';
  decided_at: string | null;
}

export interface BackupsStatus {
  addon: BackupAddonState;
  dailyBackupsDays: 7;
  monthlyPriceSar: number | string | null;
  addonRequestAvailable: boolean;
  requests: BackupRestoreRequest[];
}

export interface BackupsApi {
  status(): Promise<BackupsStatus>;
  requestAddon(quantity: 0 | 1): Promise<unknown>;
  requestRestore(restoreTo: string, note: string): Promise<unknown>;
}

function client() {
  if (!supabase) throw new Error('Database connection is not configured');
  return supabase;
}

export const backupsApi: BackupsApi = {
  async status() {
    const { data, error } = await client().rpc('app_backups_status');
    if (error) throw error;
    return data as BackupsStatus;
  },
  async requestAddon(quantity) {
    const { data, error } = await client().rpc('app_addon_request', { p_item: 'pitr', p_quantity: quantity });
    if (error) throw error;
    return data;
  },
  async requestRestore(restoreTo, note) {
    const { data, error } = await client().rpc('app_backups_request', {
      p_action: 'restore', p_restore_to: restoreTo, p_note: note,
    });
    if (error) throw error;
    return data;
  },
};
