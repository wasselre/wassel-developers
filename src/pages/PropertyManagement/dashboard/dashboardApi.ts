/**
 * The Dashboard place «لوحة المؤشرات» (migration 20261208400000_property_management_dashboard.sql, docs/pm-dashboard.md): one read-only
 * call, app_pm_dashboard. The database counts and adds up everything and decides which sections the person may see; a
 * section it leaves out is null and the screen hides it. Local QA injects a stand-in through DashboardApiContext.
 */
import { createContext } from 'react';
import { supabase } from '@/lib/supabase';

export type DashboardMonths = 3 | 6 | 12;
export interface DashboardQuery { months: DashboardMonths; building: string | null; owner: string | null }

export interface BuildingName { id: string | null; name_ar: string | null; name_en: string | null }
export interface MonthCount { month: string; count: number }
/** Counts of what ends: already past its end date and still not renewed, and within 30, 60 or 90 days (each band
 * includes the shorter ones). A lease whose renewal is approved or running is no longer counted. */
export interface Expiring { past: number; d30: number; d60: number; d90: number }
/** A money section while rent and owner money are off: the screen says so instead of showing zeros. */
export interface MoneyOff { rent_enabled: false }

export interface Portfolio {
  buildings: number;
  units: number;
  occupancy: { occupied: number; vacant: number; unknown: number };
  readiness: Record<string, number>;
  marketing: Record<string, number>;
  by_building: (BuildingName & { units: number; occupied: number; vacant: number; unknown: number })[];
}

export interface Leasing {
  active: number;
  expiring: Expiring;
  renewals: number;
  new_by_month: MonthCount[];
  average_annual_rent: number | null;
  rent_counted: number;
}

export interface LateRow {
  [key: string]: unknown;
  lease_id: string;
  number: string;
  overdue: number;
  since: string | null;
  unit: { id: string; label: string; building: BuildingName | null } | null;
  tenant: { id: string; name: string | null } | null;
}

export interface Collections {
  rent_enabled: true;
  due_month: number;
  collected_month: number;
  late_total: number;
  late_leases: number;
  by_month: { month: string; due: number; collected: number }[];
  late_by_age: { band: '0_30' | '31_60' | '61_90' | '90_plus'; amount: number; leases: number }[];
  top_late: LateRow[];
}

export interface OwnerMoney {
  rent_enabled: true;
  /** 'owners' under a building or owner filter: the figures are the whole totals of the owners of the filtered units,
   * since owner money is kept per owner, not per building. */
  scope: 'all' | 'owners';
  owners: number;
  due_to_owners: number;
  paid_by_month: { month: string; amount: number; count: number }[];
  statements_issued: number;
  awaiting_approval: { count: number; amount: number };
  awaiting_transfer: { count: number; amount: number };
}

export interface Maintenance {
  open: number;
  by_status: Record<string, number>;
  by_urgency: Record<string, number>;
  closed: number;
  average_days_to_close: number | null;
  /** Repair spend, only with Finance's key while rent is on; else null. */
  spend: null | {
    total: number;
    by_month: { month: string; buildings: { building: string | null; amount: number }[] }[];
    buildings: (BuildingName & { amount: number })[];
  };
}

export interface Agreements {
  active: number;
  expiring: Expiring;
  open_ended: number;
  /** Only with the papers key; lease counts also need the leasing key. Papers carry no expiry date in the app. */
  papers: null | { agreements_unsigned: number; leases_without_ejar: number | null; leases_without_paper: number | null };
}

export interface Dashboard {
  as_of: string;
  today: string;
  months: DashboardMonths;
  from: string;
  rent_enabled: boolean;
  filters: { building: string | null; owner: string | null };
  options: { buildings: BuildingName[]; owners: { id: string; name: string | null }[] | null };
  portfolio: Portfolio | null;
  leasing: Leasing | null;
  collections: Collections | MoneyOff | null;
  owner_money: OwnerMoney | MoneyOff | null;
  maintenance: Maintenance | null;
  agreements: Agreements | null;
}

export interface DashboardApi { read: (query: DashboardQuery) => Promise<Dashboard> }

export const supabaseDashboardApi: DashboardApi = {
  read: async ({ months, building, owner }) => {
    if (!supabase) throw new Error('Supabase is not configured');
    const { data, error } = await supabase.rpc('app_pm_dashboard', { p_months: months, p_building: building, p_owner: owner });
    if (error) throw new Error(error.message);
    return data as Dashboard;
  },
};

export const DashboardApiContext = createContext<DashboardApi>(supabaseDashboardApi);

/** Numbers arrive from Postgres as numbers or numeric strings. */
export const num = (value: unknown): number => { const parsed = Number(value ?? 0); return Number.isFinite(parsed) ? parsed : 0; };
export const moneyOn = <T extends { rent_enabled: true }>(part: T | MoneyOff | null): part is T => !!part && part.rent_enabled === true;
