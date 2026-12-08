/**
 * «الأملاك» buildings first (migration 20261206150000_pm_buildings_first.sql): the buildings view, a building's page,
 * what the unit page adds, and editing a building or a unit. The database counts, adds up and decides who sees what
 * (`can` in each answer); this module only carries its answers. Local QA injects a stand-in through BuildingsApiContext.
 */
import { createContext } from 'react';
import { supabase } from '@/lib/supabase';
import type { Person, Row } from '@/lib/propertyManagement/api';

/** What is late on some leases: the amount left, how many leases, the oldest late day. */
export interface Late { amount: number; leases: number; days: number }
/** Why money is not shown: the person lacks a key, or rent is not switched on yet. */
export type MoneyHidden = 'permission' | 'rent_off' | null;

export interface OccupancyCounts { units: number; occupied: number; vacant: number; unknown: number; preparing: number }

export interface BuildingRow extends OccupancyCounts {
  /** null: the units with no building. */
  id: string | null;
  name: string | null;
  name_en: string | null;
  number: string | null;
  city: string | null;
  district: string | null;
  manager: Person | null;
  late: Late | null;
  /** Open emergency or high-urgency repairs; null without repairs on these pages. */
  urgent: number | null;
  /** Running leases with no Ejar number; null without leases on these pages. */
  ejar_missing: number | null;
}

export interface BuildingsOverview {
  totals: OccupancyCounts & { late: Late | null };
  buildings: BuildingRow[];
  can: { manage: boolean; money: boolean; tenancy: boolean; repairs: boolean; money_hidden_reason: MoneyHidden };
}

export interface LeaseBrief {
  id: string;
  number: string | null;
  status: string;
  starts_on: string | null;
  ends_on: string | null;
  ejar_number: string | null;
  annual_rent: number | null;
  payment_cycle: string | null;
  tenant: { id: string; name: string | null } | null;
}

export interface CommonArea { key: string; label_ar: string; label_en?: string | null }

export interface BuildingUnit extends Row {
  id: string;
  label: string;
  unit_number?: string | null;
  floor?: string | null;
  occupancy: string;
  lease_state: string;
  readiness: string;
  marketing: string;
  alerts: string[];
  lease: LeaseBrief | null;
  late: Late | null;
}

export interface BuildingPage {
  id: string;
  name_ar: string | null;
  name_en: string | null;
  name: string | null;
  number: string | null;
  city: string | null;
  district: string | null;
  address: string | null;
  common_areas: CommonArea[] | null;
  manager: Person | null;
  manager_id: string | null;
  version: number;
  updated_at: string;
  units: BuildingUnit[];
  collection: { month: string; due: number; collected: number; late: Late } | null;
  repairs: Array<{ id: string; title: string; urgency: string; status: string; created_at: string; pm_unit_id: string | null; unit: string | null }> | null;
  owners: Array<{ party_id: string; name: string | null; units: number; labels: Array<{ id: string; label: string; share: number }> }>;
  files: Array<{ id: string; file_id: string; kind: string; name: string | null; added_at: string }> | null;
  ejar: { leases: number; with_number: number } | null;
  /** Places (2026-12-06): draft and active management agreements on these units, for pm.agreements.view; null without it. */
  agreements?: BuildingAgreement[] | null;
  can: { edit: boolean; add_unit: boolean; history: boolean; money: boolean; tenancy: boolean; repairs: boolean; files: boolean; money_hidden_reason: MoneyHidden;
    /** pm.agreements.view, pm.agreements.manage, and attaching papers here (pm.properties.manage with the papers keys). */
    agreements?: boolean; agreements_manage?: boolean; attach?: boolean };
}

export interface BuildingAgreement {
  id: string; number: string; status: 'draft' | 'active'; starts_on: string | null; ends_on: string | null;
  owner: { id: string; name: string | null }; units: number;
  fee: { basis: string; percent: number | null; fixed: number | null } | null; pending_terms: number;
}

export interface UnitOwn { label: string | null; unit_number: string | null; floor: string | null; area: number | null; bedrooms: number | null; unit_type: string | null; inventory: boolean; building_id: string | null }

export interface UnitPage {
  id: string;
  version: number;
  /** The name the unit page shows (the developer's when the unit's own is empty). */
  label: string | null;
  building: { id: string; name: string | null; name_en: string | null } | null;
  own: UnitOwn;
  /** The yearly rent the office asks while the unit is vacant, the starting rent of its next lease; null until set
   *  (app_pm_unit_page, 20261208630000). */
  asking_rent?: number | string | null;
  asking_rent_set_at?: string | null;
  /** The start of the unit's latest lease the person may see (the one the lease forms compare the asking rent with). */
  last_starts_on?: string | null;
  /** When that lease's current version was approved; null while it is not approved (20261208650000, RV-ASK-1). */
  last_approved_at?: string | null;
  lease: LeaseBrief | null;
  /** A lease still being drafted on the unit, when there is no current one. */
  pending_lease: { id: string; number: string | null; status: string } | null;
  payments: (Late & { lease_id: string; next_due: { due_on: string; amount: number } | null }) | null;
  repairs: { open: Array<{ id: string; title: string; urgency: string; status: string; created_at: string }>; last: { id: string; title: string; status: string; at: string } | null } | null;
  can: { edit: boolean; building_page: boolean; tenancy: boolean; money: boolean; repairs: boolean; money_hidden_reason: MoneyHidden; lease_free: boolean;
    /** Holds pm.properties.asking_rent_manage and the unit is active: the asking rent is editable. Missing reads as no. */
    asking_rent?: boolean };
}

export interface AskingRentResult { ok: boolean; id: string; version: number; asking_rent: number | string | null; asking_rent_set_at: string | null }

export interface EditResult { ok: boolean; id: string; version: number; fields: string[]; repeated?: boolean }

export interface BuildingsApi {
  overview: () => Promise<BuildingsOverview>;
  building: (id: string) => Promise<BuildingPage>;
  unitPage: (id: string) => Promise<UnitPage>;
  buildingEdit: (payload: Row) => Promise<EditResult>;
  unitEdit: (payload: Row) => Promise<EditResult>;
  /** app_pm_unit_asking_rent_set: {id, expected_version, asking_rent ('' clears), request_key}. */
  askingRentSet: (payload: Row) => Promise<AskingRentResult>;
  /** app_pm_building_setup: owner, building, units with shares and asking rents, and the agreement in one save. */
  buildingSetup: (payload: Row) => Promise<Row>;
}

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const supabaseBuildingsApi: BuildingsApi = {
  overview: () => call('app_pm_buildings_overview'),
  building: (id) => call('app_pm_building', { p_id: id }),
  unitPage: (id) => call('app_pm_unit_page', { p_id: id }),
  buildingEdit: (payload) => call('app_pm_building_edit', { p_payload: payload }),
  unitEdit: (payload) => call('app_pm_unit_edit', { p_payload: payload }),
  askingRentSet: (payload) => call('app_pm_unit_asking_rent_set', { p_payload: payload }),
  buildingSetup: (payload) => call('app_pm_building_setup', { p_payload: payload }),
};

export const BuildingsApiContext = createContext<BuildingsApi>(supabaseBuildingsApi);

/** Record links inside Property management. Leasing's request form opens over its list (pm-lease, change 7). */
export const pmLinks = {
  building: (id: string) => `/property-management/properties?building=${encodeURIComponent(id)}`,
  unit: (id: string) => `/property-management/properties?unit=${encodeURIComponent(id)}`,
  lease: (id: string) => `/property-management/leasing?pm-leasing-view=leases&pm-leasing-x-record=${encodeURIComponent(id)}`,
  person: (id: string, role?: 'tenant' | 'owner') => `/property-management/people?pm-people-x-record=${encodeURIComponent(id)}${role ? `&pm-people-x-role=${role}` : ''}`,
  repair: (id: string) => `/property-management/maintenance?pm-maintenance-x-record=${encodeURIComponent(id)}`,
  rent: (leaseId: string) => `/property-management/rent?pm-rent-x-lease=${encodeURIComponent(leaseId)}`,
  leaseFromUnit: (unitId: string) => `/property-management/leasing?pm-leasing-x-from_unit=${encodeURIComponent(unitId)}`,
  units: () => '/property-management/properties?pm-props-view=units',
};
