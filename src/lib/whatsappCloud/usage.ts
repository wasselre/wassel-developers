// «الاستهلاك والتكلفة» (migration 20261222200000, docs/whatsapp/workspace.md "Usage and costs"): the month's seats,
// Meta's messages per line and category, and the month's paid messages at Meta's list rate. Read only, for holders of
// whatsapp.usage.view; the database refuses everyone else.
import { cloudDatabase } from './client';

export type PaidCategory = 'marketing' | 'utility' | 'authentication';

export interface UsageOverview {
  month: string;
  seats: { employee: number; employee_connected: number; official: number };
  paid: Record<PaidCategory | 'other', number>;
  paid_total: number;
  free_total: number;
  /** Meta's list rate per message in SAR, or null when the price list has none. */
  rates_sar: Record<PaidCategory, number | null>;
  /** The month's paid messages at those rates; null while a paid category has no rate. */
  estimate_sar: number | null;
}

export interface UsageLine {
  line: string;
  kind: 'wassel' | 'official';
  label_ar: string | null;
  label_en: string | null;
  phone: string | null;
  proxy_gb: number | null;
  meta_marketing: number | null;
  meta_utility: number | null;
  meta_authentication: number | null;
  meta_service: number | null;
  billable_count: number | null;
}

function db() {
  const client = cloudDatabase();
  if (!client) throw new TypeError('Failed to fetch');
  return client;
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db().rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** The first day of a month written yyyy-mm. */
export const monthStart = (month: string) => `${month}-01`;

export async function loadUsage(month: string): Promise<{ overview: UsageOverview; lines: UsageLine[] }> {
  const [overview, byLine] = await Promise.all([
    rpc<UsageOverview>('app_whatsapp_usage_overview', { p_month: monthStart(month) }),
    rpc<{ lines: UsageLine[] }>('app_whatsapp_usage_month', { p_month: monthStart(month) }),
  ]);
  return { overview, lines: byLine.lines ?? [] };
}
