/**
 * Test numbers (app_task_exclusions): staff who test the phones and WhatsApp
 * from their own numbers. They never get tasks and are left out of every
 * dashboard. The database decides everything; this module loads and saves.
 */
import { supabase } from '@/lib/supabase';

export interface TestNumber { phone: string; label: string | null; created_at: string }
export interface TestNumbers { test_numbers: TestNumber[] }

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const testNumbersApi = {
  load: (workspaceId: string) => rpc<TestNumbers>('app_task_exclusions', { p_workspace: workspaceId }),
  /** Adds (and cancels its open tasks) or removes a test number. */
  save: (workspaceId: string, action: 'add' | 'remove', phone: string, label?: string) =>
    rpc<TestNumbers & { cancelled: number }>('app_task_exclusions_save', { p_workspace: workspaceId, p_action: action, p_phone: phone, p_label: label ?? null }),
};
export type TestNumbersApi = typeof testNumbersApi;
