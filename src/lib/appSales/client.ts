import { supabase } from '@/lib/supabase';
import type { SalesAgent, Allocation, ProjectMapping } from './routing';
export interface SalesSettings {
  is_manager: boolean;
  agents: SalesAgent[];
  mappings: ProjectMapping[];
  allocations: Allocation[];
  working_day?: string;
  workload_agents: Array<{ user_id: string; available: boolean; capacity_per_day: number | null }>;
  policy: { hot_lead_minutes: number; whatsapp_wait_hours: number; whatsapp_escalation_days: number; after_visit_attempt_cap: number; no_show_hours: number; unknown_project: 'any_available' | 'manager_queue'; cancelled_tasks_count: boolean };
}
let previewRpc: ((name: string, args: Record<string, unknown>) => unknown) | null = null;
/** Used exclusively by the dev-only, synthetic-data screenshot harness. */
export function installSalesPreviewRpc(fn: NonNullable<typeof previewRpc>) {
  if (!import.meta.env.DEV) throw new Error('Preview fixtures are development-only');
  previewRpc = fn;
}
export async function salesRpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (import.meta.env.DEV && previewRpc) return await previewRpc(name, args) as T;
  if (!supabase) throw new Error('Sales backend is not configured. Local preview only.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}
const inFlight = new Map<string, Promise<unknown>>();
function sharedRead<T>(name: string, identity: string): Promise<T> {
  // Only concurrent requests share a result; no stale cross-user data cache.
  const key = `${identity}:${name}`;
  const existing = inFlight.get(key);
  if (existing) return existing as Promise<T>;
  const request = salesRpc<T>(name).finally(() => { if (inFlight.get(key) === request) inFlight.delete(key); });
  inFlight.set(key, request);
  return request;
}
export const loadSalesSettings = (identity: string) => sharedRead<SalesSettings>('app_sales_settings', identity);
export const loadSalesPolicy = (identity: string) => sharedRead<SalesSettings['policy']>('app_sales_policy_read', identity);
