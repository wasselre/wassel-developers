/**
 * Owner statement → owner payment, and closing a month (migration 20261206220000_pm_owner_money.sql). Kept beside the
 * screens so the shared PM api module stays unchanged; a local QA stand-in injects the same methods on its
 * PmApiContext value under `ownerMoney`. Booking dues and closing or reopening a month stay app_pm_finance_action.
 */
import { supabase } from '@/lib/supabase';
import type { PmApi, Row } from '@/lib/propertyManagement/api';

export type OwnerPaymentAction = 'propose' | 'approve_record' | 'cancel';
export interface OwnerMoneyApi {
  /** An owner's issued statements, newest first (up to 100), each with its live payment. */
  ownerStatements: (owner: string) => Promise<{ statements: Row[] }>;
  /** One payment flow, by its statement or by the payment. */
  ownerPayment: (by: { statement_id: string } | { settlement_id: string }) => Promise<Row>;
  ownerPaymentAction: (action: OwnerPaymentAction, payload: Row) => Promise<Row>;
  /** A month's close state: ended, due rent still out of the books, reconciliation, closed or reopened. */
  monthClose: (period: string) => Promise<Row>;
  /** A saved bill's units, each named with its building, for anyone who reads finance. */
  billUnits: (bill: string) => Promise<{ units: Row[] }>;
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const supabaseOwnerMoneyApi: OwnerMoneyApi = {
  ownerStatements: (owner) => call('app_pm_owner_statements', { p_owner: owner }),
  ownerPayment: (by) => call('app_pm_owner_payment', { p_payload: by }),
  ownerPaymentAction: (action, payload) => call('app_pm_owner_payment_action', { p_action: action, p_payload: payload }),
  monthClose: (period) => call('app_pm_month_close', { p_period: period }),
  billUnits: (bill) => call('app_pm_bill_units', { p_bill: bill }),
};

/** The context's stand-in when it carries one (local QA), otherwise the database. */
export function ownerMoneyApi(api: PmApi): OwnerMoneyApi {
  return (api as PmApi & { ownerMoney?: OwnerMoneyApi }).ownerMoney ?? supabaseOwnerMoneyApi;
}
