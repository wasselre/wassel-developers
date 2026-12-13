/**
 * Instalments and collections (docs/sales/brokers-and-collections.md). The database
 * keeps the facts, works out every status and adds up every total (migrations
 * 20261102200100-200200): this module never computes money, it only carries what SQL
 * returned. Local QA injects a stand-in through CollectionsApiContext.
 */
import { createContext } from 'react';
import { signDownloadUrl, uploadFile } from '@/lib/files/client';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';

export type InstalmentStatus = 'due' | 'partly_paid' | 'paid' | 'overdue' | 'waived' | 'closed';
export const INSTALMENT_STATUS_LABEL: Record<InstalmentStatus, [string, string]> = {
  due: ['مستحقة', 'Due'],
  partly_paid: ['مدفوعة جزئياً', 'Partly paid'],
  paid: ['مدفوعة', 'Paid'],
  overdue: ['متأخرة', 'Overdue'],
  waived: ['معفاة', 'Waived'],
  closed: ['أُغلقت مع الحجز', 'Closed with the reservation'],
};
export const INSTALMENT_STATUS_TONE: Record<InstalmentStatus, string> = {
  due: 'bg-[#f2eef9] text-[#6B4226]',
  partly_paid: 'bg-amber-100 text-amber-800',
  paid: 'bg-emerald-100 text-emerald-800',
  overdue: 'bg-red-100 text-red-800',
  waived: 'bg-slate-100 text-slate-700',
  closed: 'bg-slate-100 text-slate-700',
};

export interface CollectionTotals {
  instalments: number;
  scheduled: number | string;
  paid: number | string;
  waived: number | string;
  outstanding: number | string;
  due_count: number;
  due_amount: number | string;
  overdue_count: number;
  overdue_amount: number | string;
  next_due_date: string | null;
}
export interface PaymentMethod { value: string; label_ar: string; label_en: string; needs_reference: boolean }
export interface CollectionRules {
  grace_days: number;
  deduct_reservation_fee: boolean;
  schedule_must_match_deal: boolean;
  default_interval_months: number;
  reminders_enabled: boolean;
  reminder_days_before: number[];
  reminder_days_after: number[];
  payment_methods: PaymentMethod[];
}
export interface InstalmentPayment {
  id: string;
  amount: number | string;
  paid_on: string;
  method: string;
  reference: string | null;
  receipt_file_id: string | null;
  recorded_at: string;
  voided_at: string | null;
  void_reason: string | null;
  by_ar: string | null;
  by_en: string | null;
}
export type InstalmentKind = 'down' | 'during' | 'handover' | 'after' | 'custom';
export interface InstalmentLine {
  id: string;
  kind: InstalmentKind;
  label_ar: string;
  label_en: string;
  due_date: string;
  amount: number | string;
  paid: number | string;
  outstanding: number | string;
  status: InstalmentStatus;
  days_late: number;
  waive_reason: string | null;
  payments: InstalmentPayment[];
}
export interface UnitPlan { plan?: string; down?: number; before_handover?: number; on_handover?: number; after_handover?: number; schedule?: string }
export interface DealSchedule {
  reservation: { id: string; status: string; handover_planned_date: string | null };
  deal_value: number | string | null;
  fee_deducted: number | string;
  target: number | string | null;
  schedule: { id: string; source: 'plan' | 'manual'; version: number; updated_at: string } | null;
  totals: CollectionTotals;
  lines: InstalmentLine[];
  plans: UnitPlan[];
  rules: CollectionRules;
}
export interface ScheduleRow { id?: string; kind?: InstalmentKind; label_ar?: string; label_en?: string; due_date: string; amount: number | string }
export interface SchedulePreview {
  rows: ScheduleRow[];
  deal_value: number | string;
  fee_deducted: number | string;
  target: number | string;
  plan: Record<string, unknown>;
}
export type CollectionWindow = 'open' | 'overdue' | 'next_30';
export interface CollectionRow {
  id: string;
  reservation_id: string;
  kind: InstalmentKind;
  label_ar: string;
  label_en: string;
  due_date: string;
  amount: number | string;
  paid: number | string;
  outstanding: number | string;
  status: InstalmentStatus;
  days_late: number;
  reservation_number: string | null;
  client: { id: string | null; name: string | null; phone: string | null };
  project: { id: string | null; name: string | null };
  unit: { id: string | null; number: string | null };
  owner: { id: string | null; name_ar: string | null; name_en: string | null };
}
export interface CollectionList {
  total: number;
  rows: CollectionRow[];
  totals: CollectionTotals;
  scope: 'own' | 'team' | 'all';
  rules: CollectionRules;
  projects: Array<{ id: string; name: string | null }>;
  owners: Array<{ id: string; name_ar: string | null; name_en: string | null }>;
}
export interface CollectionFilters { project: string; owner: string; window: CollectionWindow }
/**
 * Whether the reminders are running (migration 20261103300300). Reminders are made only by the
 * minute tick (app-ops-tick); this says whether that tick is scheduled, when the reminder step last
 * ran and what it did, how many reminders wait for it, and when the data last changed.
 */
export interface ReminderStatus {
  now: string;
  reminders_enabled: boolean;
  type_in_catalog: boolean;
  tick: {
    pg_cron_installed: boolean; scheduled: boolean; schedule: string | null; error: string | null;
    last_job: { started_at: string | null; finished_at: string | null; status: string | null; message: string | null } | null;
  };
  step: {
    last_run_at: string | null; runs: number | string; last_result: Record<string, unknown> | null; last_created_at: string | null;
    last_error: string | null; last_error_at: string | null; freshness: 'fresh' | 'stale' | 'never';
  };
  waiting: number;
  source: { schedules_changed_at: string | null; payments_changed_at: string | null };
}
export type ReminderHealth = 'running' | 'stale' | 'tick_off' | 'reminders_off' | 'failing';
/** One reading of the status, in the order that matters to the reader: off, failing, then late. */
export function reminderHealth(s: ReminderStatus): ReminderHealth {
  if (!s.reminders_enabled || !s.type_in_catalog) return 'reminders_off';
  if (s.step.last_error && (!s.step.last_run_at || (s.step.last_error_at ?? '') >= s.step.last_run_at)) return 'failing';
  if (!s.tick.scheduled && s.step.freshness !== 'fresh') return 'tick_off';
  if (s.step.freshness !== 'fresh') return 'stale';
  return 'running';
}
export type CollectionAction = 'schedule_save' | 'payment_record' | 'payment_void' | 'waive' | 'unwaive';

/** Money that came from another deal of the client (docs/sales/deal-money.md): undone on that deal's money card, not here. */
export const MOVED = 'deal_move';
export const methodLabel = (rules: CollectionRules | null, value: string, isAr: boolean) => {
  if (value === MOVED) return isAr ? 'منقول من صفقة أخرى' : 'Moved from another deal';
  const m = rules?.payment_methods.find((x) => x.value === value);
  return m ? (isAr ? m.label_ar : m.label_en) : value;
};

const client = () => { if (!supabase) throw new Error('Supabase is not configured'); return supabase; };
async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** The database calls; local QA injects an in-memory stand-in. */
export interface CollectionsApi {
  list: (f: CollectionFilters, offset?: number) => Promise<CollectionList>;
  schedule: (reservation: string) => Promise<DealSchedule>;
  preview: (reservation: string, payload: Record<string, unknown>) => Promise<SchedulePreview>;
  action: (action: CollectionAction, reservation: string, payload: Record<string, unknown>) => Promise<void>;
  rules: () => Promise<CollectionRules>;
  saveRules: (rules: CollectionRules) => Promise<CollectionRules>;
  /** Whether the reminders are running. Reading it creates nothing: only the minute tick makes reminders. */
  reminderStatus: () => Promise<ReminderStatus>;
  uploadReceipt: (file: File, reservation: string) => Promise<string>;
  openReceipt: (fileId: string) => Promise<void>;
}
export const supabaseCollectionsApi: CollectionsApi = {
  list: (f, offset = 0) => call('app_collection_list', { p_project: f.project || null, p_owner: f.owner || null, p_window: f.window, p_limit: 200, p_offset: offset }),
  schedule: (reservation) => call('app_deal_schedule', { p_tx: reservation }),
  preview: (reservation, payload) => call('app_collection_action', { p_action: 'schedule_preview', p_reservation: reservation, p_payload: payload }),
  action: async (action, reservation, payload) => { await call('app_collection_action', { p_action: action, p_reservation: reservation, p_payload: payload }); },
  rules: () => call('app_collection_rules'),
  saveRules: (rules) => call('app_collection_rules_save', { p_rules: rules }),
  reminderStatus: () => call('app_collection_reminder_status'),
  uploadReceipt: async (file, reservation) => {
    const modelId = useAppStore.getState().models.find((m) => m.name === 'reservations')?.id ?? null;
    return (await uploadFile(file, { modelId, recordId: reservation })).id;
  },
  openReceipt: async (fileId) => { window.open((await signDownloadUrl(fileId)).url, '_blank', 'noopener'); },
};
export const CollectionsApiContext = createContext<CollectionsApi>(supabaseCollectionsApi);
