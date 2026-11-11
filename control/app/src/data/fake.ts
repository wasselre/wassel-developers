// Synthetic fleet records let reviewers use every screen without a control project or provider calls.
import type { FleetAlert, FleetCompany, FleetSource } from './fleet';

export type FakeFleetCompany = FleetCompany & { ref: string };

export const fakeFleetCompanies: FakeFleetCompany[] = [
  {
    slug: 'sample-developer-a', ref: 'fakeabcdefghijklmnop1', name_en: 'Sample Developer A', name_ar: 'شركة نموذجية أ',
    status: 'active', ring: 'test', edition: 'developers', latest_health_ok: true,
    latest_health_at: '2026-11-11T08:00:00Z', open_alert_count: 0, worst_alert_level: null,
    last_release_id: '20261110T010203Z-abcdef123456', last_release_result: 'ok',
    last_nightly_backup_ok: true, last_nightly_backup_at: '2026-11-11T01:30:00Z', month_cost_usd: 1240.5,
  },
  {
    slug: 'sample-developer-b', ref: 'fakeqrstuvwxyzabcdef2', name_en: 'Sample Developer B', name_ar: 'شركة نموذجية ب',
    status: 'active', ring: 'early', edition: 'developers', latest_health_ok: true,
    latest_health_at: '2026-11-11T07:55:00Z', open_alert_count: 2, worst_alert_level: 'today',
    last_release_id: '20261109T040506Z-fedcba654321', last_release_result: 'paused',
    last_nightly_backup_ok: true, last_nightly_backup_at: '2026-11-11T01:35:00Z', month_cost_usd: 830,
  },
  {
    slug: 'sample-developer-c', ref: 'fakefleetcompanyccc3', name_en: 'Sample Developer C', name_ar: 'شركة نموذجية ج',
    status: 'active', ring: 'rest', edition: 'developers', latest_health_ok: false,
    latest_health_at: '2026-11-11T07:50:00Z', open_alert_count: 1, worst_alert_level: 'urgent',
    last_release_id: '20261108T070809Z-001122334455', last_release_result: 'failed',
    last_nightly_backup_ok: false, last_nightly_backup_at: '2026-11-11T01:40:00Z', month_cost_usd: 415.25,
  },
  {
    slug: 'sample-developer-d', ref: 'fakefleetcompanyddd4', name_en: 'Sample Developer D', name_ar: 'شركة نموذجية د',
    status: 'suspended', ring: 'rest', edition: 'developers', latest_health_ok: null,
    latest_health_at: null, open_alert_count: 0, worst_alert_level: null,
    last_release_id: '20261101T101112Z-667788990011', last_release_result: 'ok',
    last_nightly_backup_ok: true, last_nightly_backup_at: '2026-11-10T01:45:00Z', month_cost_usd: 0,
  },
  {
    slug: 'sample-developer-e', ref: 'fakefleetcompanyeee5', name_en: 'Sample Developer E', name_ar: 'شركة نموذجية هـ',
    status: 'offboarding', ring: 'rest', edition: 'developers', latest_health_ok: null,
    latest_health_at: null, open_alert_count: 0, worst_alert_level: null,
    last_release_id: null, last_release_result: null,
    last_nightly_backup_ok: null, last_nightly_backup_at: null, month_cost_usd: 0,
  },
];

export const fakeFleetAlerts: FleetAlert[] = [
  { id: 1, slug: 'sample-developer-c', level: 'urgent', state: 'open', opened_at: '2026-11-11T07:50:00Z' },
  { id: 2, slug: 'sample-developer-b', level: 'today', state: 'open', opened_at: '2026-11-11T07:00:00Z' },
  { id: 3, slug: 'sample-developer-b', level: 'weekly', state: 'open', opened_at: '2026-11-10T07:00:00Z' },
];

export function createFakeFleetSource(
  companies: FleetCompany[] = fakeFleetCompanies,
  alerts: FleetAlert[] = fakeFleetAlerts,
): FleetSource {
  return {
    async rpc(name: string) {
      if (name === 'fleet_overview') return { data: companies, error: null };
      if (name === 'fleet_open_alerts') return { data: alerts, error: null };
      return { data: null, error: { code: 'P0001', message: 'Unknown synthetic data request' } };
    },
  };
}

export const fakeFleetSource = createFakeFleetSource();
