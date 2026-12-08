/**
 * The reads and requests behind the lease, tenant and owner pages (migration 20261206160000_pm_lease_tenant_owner_pages.sql)
 * the one-task lease creation (20261206200000_pm_lease_create_direct.sql), move-out in one task (20261208660000) and move-in in
 * one task (20261208680000). Kept beside the screens, with its own context so the dev preview can
 * give fixed answers; every other property call stays on PmApiContext.
 */
import { createContext } from 'react';
import { supabase } from '@/lib/supabase';
import type { Row } from '@/lib/propertyManagement/api';

export interface LeasePagesApi {
  /** The lease's rent register (app_pm_rent for one lease) with `paid` and `today`. pm.leases.schedule_view + pm.rent.view. */
  schedule: (lease: string) => Promise<Row>;
  /** A person as tenant: leases, balances, latest payments. pm.parties.tenant_page + pm.parties.view. */
  tenantPage: (party: string) => Promise<Row>;
  /** A person as owner: units, agreements and terms, owner position and payouts. pm.parties.owner_page + pm.parties.view. */
  ownerPage: (party: string) => Promise<Row>;
  /** What the short lease form starts from for a unit. pm.leasing.request_from_unit + pm.leasing.manage. */
  requestPrefill: (unit: string) => Promise<Row>;
  /** Submits the prefilled leasing application (application_save); approval and the draft follow as today. */
  requestFromUnit: (payload: Row) => Promise<Row>;
  /**
   * What the one-task lease creation chooses from (migration 20261206200000_pm_lease_create_direct.sql): buildings with
   * unit and available counts, the available units of one building (or of no building), one unit's facts, and `can`.
   * pm.leasing.create_lease.
   */
  createOptions: (filter: { building?: string; unit?: string; unbuilt?: boolean }) => Promise<Row>;
  /** Creates the lease directly; approved in the same save when the person holds pm.leases.approve. pm.leasing.create_lease. */
  createLease: (payload: Row) => Promise<Row>;
  /** The rent rule (migration 20261208620000_pm_rent_ceiling.sql): {mode, scope, can_change}. pm.settings.rent_ceiling. */
  rentCeilingRule: () => Promise<Row>;
  /** Changes the rule: {mode, scope, expected: {mode, scope}}; WS409 stale. pm.settings.rent_ceiling. */
  saveRentCeiling: (payload: Row) => Promise<Row>;
  /** The rule for a lease's waiting version (or a new amendment), with its ceiling and rent. pm.leasing.view, lease visible. */
  leaseRentCeiling: (lease: string) => Promise<Row>;
  /**
   * Move-out in one task (migration 20261208660000_pm_move_out_one_task.sql): the lease's move-out state, the move-out
   * checklist, the deposit held and `can` per step. pm.leasing.view, lease visible. Optional: a preview without it shows
   * the task as unavailable.
   */
  moveOutOptions?: (lease: string) => Promise<Row>;
  /** Ends, takes the keys back, completes the inspection and proposes the deposit in one transaction; same request_key repeats nothing. */
  moveOut?: (payload: Row) => Promise<Row>;
  /**
   * Move-in in one task (migration 20261208680000_pm_move_in_one_task.sql): the lease's move-in state, the move-in
   * checklist, what is still unpaid (read only) and `can` per step. pm.leasing.view, lease visible. Optional: a preview
   * without it keeps the single-step commands on the stages.
   */
  moveInOptions?: (lease: string) => Promise<Row>;
  /** Starts the lease, completes the move-in inspection and hands over the keys in one transaction, stopping at the first step absent; same request_key repeats nothing. */
  moveIn?: (payload: Row) => Promise<Row>;
  /** Renewing a lease in one task (20261208920000): what the form starts from, and the renewal itself. */
  renewOptions?: (lease: string) => Promise<Row>;
  renew?: (payload: Row) => Promise<Row>;
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const supabaseLeasePagesApi: LeasePagesApi = {
  schedule: (lease) => call('app_pm_lease_schedule', { p_lease: lease }),
  tenantPage: (party) => call('app_pm_tenant_page', { p_party: party }),
  ownerPage: (party) => call('app_pm_owner_page', { p_party: party }),
  requestPrefill: (unit) => call('app_pm_lease_request_prefill', { p_unit: unit }),
  requestFromUnit: (payload) => call('app_pm_lease_request_from_unit', { p_payload: payload }),
  createOptions: ({ building, unit, unbuilt }) => call('app_pm_lease_create_options', { p_building: building || null, p_unit: unit || null, p_unbuilt: !!unbuilt }),
  createLease: (payload) => call('app_pm_lease_create', { p_payload: payload }),
  rentCeilingRule: () => call('app_pm_rent_ceiling_rule', {}),
  saveRentCeiling: (payload) => call('app_pm_rent_ceiling_save', { p_payload: payload }),
  leaseRentCeiling: (lease) => call('app_pm_lease_rent_ceiling', { p_lease: lease }),
  moveOutOptions: (lease) => call('app_pm_move_out_options', { p_lease: lease }),
  moveOut: (payload) => call('app_pm_move_out', { p_payload: payload }),
  moveInOptions: (lease) => call('app_pm_move_in_options', { p_lease: lease }),
  moveIn: (payload) => call('app_pm_move_in', { p_payload: payload }),
  renewOptions: (lease) => call('app_pm_lease_renew_options', { p_lease: lease }),
  renew: (payload) => call('app_pm_lease_renew', { p_payload: payload }),
};

export const LeasePagesApiContext = createContext<LeasePagesApi>(supabaseLeasePagesApi);
