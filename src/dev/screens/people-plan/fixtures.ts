/** DEV-only synthetic billing values; never company data. */
import type { WalletSummary, SubscriptionsData, WalletUsage, StorageUsage, StorageHistoryRow, StatementMonth, WalletStatement, AlertSettings } from '@/pages/Settings/Plan/planApi';
export const summary: WalletSummary = {
  mode: 'wallet', shadow: false, state: 'active', balance_sar: 1700, included_sar: 280, included_month: '2026-11-01',
  held_sar: 42.5, floor_sar: 200, available_sar: 1737.5, owed_sar: 0, grace_since: null, read_only_on: null,
  runway_days: 17.4, today_spend_sar: 46.25, alarm_sar: 100, low_balance_sar: 200, low: false,
};
export const subscriptions: SubscriptionsData = {
  items: [{ id: 's1', item: 'storage_100', label_ar: 'حزمة تخزين', label_en: 'Storage pack', price_sar: null, quantity: 1, state: 'owed', starts_on: '2026-10-01', renews_on: '2026-12-01', cancel_at_period_end: false }],
  catalogue: [
    { item: 'storage_100', label_ar: 'حزمة تخزين', label_en: 'Storage pack', price_sar: null, self_serve: true },
    { item: 'seats', label_ar: 'مقاعد', label_en: 'Team seats', price_sar: 75, self_serve: true },
  ],
  requests: [{ id: 'r1', item: 'seats', quantity: 2, state: 'open', created_at: '2026-11-10T10:00:00Z', note: null }],
};
export const usage: WalletUsage = {
  month: '2026-11-01',
  by_service: [{ service_key: 'ai', label_ar: 'الذكاء الاصطناعي', label_en: 'AI use', amount_sar: 138.65, quantity: 1840, unit: 'actions' }],
  by_day: [{ day: '2026-11-01', amount_sar: 50.25 }, { day: '2026-11-02', amount_sar: 88.4 }],
};
export const storage: StorageUsage = {
  db_bytes: 3_200_000_000, files_bytes: 24_000_000_000, total_bytes: 27_200_000_000,
  by_bucket: [{ bucket: 'project-files', bytes: 24_000_000_000 }], read_at: '2026-11-11T09:30:00Z', cached: true,
  quota_bytes: 100_000_000_000, used_pct: 27.2, level: 'ok',
};
export const storageHistory: StorageHistoryRow[] = [{ day: '2026-11-10', db_bytes: 3_000_000_000, files_bytes: 20_000_000_000, total_bytes: 23_000_000_000, quota_bytes: 100_000_000_000, used_pct: 23, read_at: '2026-11-10T09:30:00Z' }];
export const statementMonth: StatementMonth = {
  month: '2026-10-01', opening_sar: 1400, topups_sar: 1000, money_in_sar: 1000, money_out_sar: 700,
  charges_by_service: { ai: 590, storage: 110 }, holds_open_sar: 42.5, included_granted_sar: 300,
  included_expired_sar: 20, owed_sar: 0, closing_sar: 1700, closed_at: '2026-11-03T00:00:00Z', frozen: false,
};
export const statement: WalletStatement = {
  ...statementMonth,
  lines: [{ id: 1, kind: 'charge', service_key: 'ai', label_ar: 'الذكاء الاصطناعي', label_en: 'AI use', amount_sar: -590, pocket: 'main', ref: 'test-1', at: '2026-10-31T23:30:00Z', balance_after: 1700 }],
};
export const settings: AlertSettings = {
  low_balance_sar: 200, daily_alarm_sar: null, effective_low_balance_sar: 200, effective_daily_alarm_sar: 100,
  floor_sar: 200, recipients: ['p1'], pause_ai_on_alarm: true,
  people: [{ id: 'p1', name_ar: 'سارة', name_en: 'Sara' }, { id: 'p2', name_ar: 'فهد', name_en: 'Fahad' }],
};

