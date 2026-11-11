import { supabase } from '@/lib/supabase';
import { serviceOn } from '@/lib/services';

export type WalletState = 'active' | 'grace' | 'read_only';
export type StorageLevel = 'ok' | 'warn80' | 'full';

export interface WalletSummary {
  mode: string;
  shadow: boolean;
  state: WalletState;
  balance_sar: number;
  included_sar: number;
  included_month: string | null;
  held_sar: number;
  floor_sar: number;
  available_sar: number;
  owed_sar: number;
  grace_since: string | null;
  read_only_on: string | null;
  runway_days: number | null;
  today_spend_sar: number;
  alarm_sar: number;
  low_balance_sar: number;
  low: boolean;
  topup_min_sar?: number | null;
  topup_max_sar?: number | null;
}

export interface WalletUsage {
  month: string;
  by_service: { service_key: string; label_ar: string; label_en: string; amount_sar: number; quantity: number; unit: string }[];
  by_day: { day: string; amount_sar: number }[];
}

export interface SubscriptionItem {
  id: string;
  item: string;
  label_ar: string;
  label_en: string;
  price_sar: number | null;
  quantity: number;
  state: string;
  starts_on: string;
  renews_on: string | null;
  cancel_at_period_end: boolean;
}
export interface CatalogueItem {
  item: string;
  label_ar: string;
  label_en: string;
  price_sar: number | null;
  self_serve: boolean;
}
export interface SubscriptionRequest {
  id: string;
  item: string;
  quantity: number;
  state: string;
  created_at: string;
  note: string | null;
}
export interface SubscriptionsData {
  items: SubscriptionItem[];
  catalogue: CatalogueItem[];
  requests: SubscriptionRequest[];
}

export interface StorageUsage {
  db_bytes: number;
  files_bytes: number;
  total_bytes: number;
  by_bucket: { bucket: string; bytes: number }[];
  read_at: string;
  cached: boolean;
  quota_bytes: number;
  used_pct: number;
  level: StorageLevel;
}
export interface StorageHistoryRow {
  day: string;
  db_bytes: number;
  files_bytes: number;
  total_bytes: number;
  quota_bytes: number;
  used_pct: number;
  read_at: string;
}

export interface StatementMonth {
  month: string;
  opening_sar: number;
  topups_sar: number;
  money_in_sar: number;
  money_out_sar: number;
  charges_by_service: Record<string, number>;
  holds_open_sar: number;
  included_granted_sar: number;
  included_expired_sar: number;
  owed_sar: number;
  closing_sar: number;
  closed_at: string | null;
  frozen: boolean;
}
export interface WalletTopup {
  payment_id: string;
  net_sar: number;
  vat_sar: number;
  gross_sar: number;
  paid_at: string;
  method: string;
  bank_ref: string | null;
  tax_export_status: string;
}
export interface WalletStatements { months: StatementMonth[]; topups: WalletTopup[] }
export interface StatementLine {
  id: number;
  kind: string;
  service_key: string | null;
  label_ar: string | null;
  label_en: string | null;
  amount_sar: number;
  pocket: 'included' | 'main';
  ref: string;
  at: string;
  balance_after: number | null;
}
export interface WalletStatement extends StatementMonth { lines: StatementLine[] }

export interface AlertPerson { id: string; name_ar: string; name_en: string }
export interface AlertSettings {
  low_balance_sar: number | null;
  daily_alarm_sar: number | null;
  effective_low_balance_sar: number;
  effective_daily_alarm_sar: number;
  floor_sar: number;
  recipients: string[];
  pause_ai_on_alarm: boolean;
  people: AlertPerson[];
}
export interface AlertSettingsInput {
  p_low: number | null;
  p_alarm: number | null;
  p_floor: number;
  p_recipients: string[];
  p_pause_ai: boolean;
}
export interface WalletPayment {
  id: string;
  payment_id: string;
  status: 'started' | 'paid' | 'failed';
  net_sar: number;
  vat_sar: number;
  gross_sar: number;
  method: string | null;
  paid_at: string | null;
}

export interface BillingNotice {
  id: string;
  kind: string;
  title_ar: string;
  title_en: string;
  body_ar: string;
  body_en: string;
  url: string | null;
  created_at: string;
}

export interface PlanApi {
  summary(): Promise<WalletSummary>;
  usage(month: string | null): Promise<WalletUsage>;
  subscriptions(): Promise<SubscriptionsData>;
  storage(refresh: boolean): Promise<StorageUsage>;
  storageHistory(days: number): Promise<StorageHistoryRow[]>;
  statements(): Promise<WalletStatements>;
  statement(month: string): Promise<WalletStatement>;
  alertSettings(): Promise<AlertSettings>;
  saveAlertSettings(input: AlertSettingsInput): Promise<AlertSettings>;
  startTopup(amountSar: number): Promise<{ payment_id: string; url: string }>;
  confirmTopup(paymentId: string): Promise<WalletPayment>;
  requestSubscription(item: string, quantity: number): Promise<unknown>;
  cancelSubscription(id: string): Promise<unknown>;
  billingNotices(): Promise<BillingNotice[]>;
  readBillingNotice(id: string): Promise<void>;
}

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('The database is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

async function authHeader(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  if (!serviceOn(path)) throw new Error('This payment service is not switched on.');
  const response = await fetch(path, {
    ...init,
    headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(await authHeader()), ...init.headers },
  });
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
  return body;
}

export const planApi: PlanApi = {
  summary: () => rpc<WalletSummary>('app_wallet_summary'),
  usage: (month) => rpc<WalletUsage>('app_wallet_usage', { p_month: month }),
  subscriptions: () => rpc<SubscriptionsData>('app_subscriptions_list'),
  storage: (refresh) => rpc<StorageUsage>('app_storage_usage_live', { p_refresh: refresh }),
  storageHistory: (days) => rpc<StorageHistoryRow[]>('app_storage_history', { p_days: days }),
  statements: () => rpc<WalletStatements>('app_wallet_statements'),
  statement: (month) => rpc<WalletStatement>('app_wallet_statement', { p_month: month }),
  alertSettings: () => rpc<AlertSettings>('app_wallet_alert_settings_get'),
  saveAlertSettings: (input) => rpc<AlertSettings>('app_wallet_alert_settings_save', { ...input }),
  startTopup: (amount) => request<{ payment_id: string; url: string }>('/api/billing/pay', { method: 'POST', body: JSON.stringify({ amount_sar: amount }) }),
  confirmTopup: (paymentId) => request<WalletPayment>(`/api/billing/confirm?payment=${encodeURIComponent(paymentId)}`, { method: 'GET' }),
  requestSubscription: (item, quantity) => request('/api/billing/subscriptions', { method: 'POST', body: JSON.stringify({ action: 'request', item, quantity }) }),
  cancelSubscription: (id) => request('/api/billing/subscriptions', { method: 'POST', body: JSON.stringify({ action: 'cancel', id }) }),
  billingNotices: () => rpc<BillingNotice[]>('app_billing_notices_list'),
  readBillingNotice: async (id) => { await rpc<void>('app_billing_notice_read', { p_id: id }); },
};
