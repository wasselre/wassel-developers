/**
 * Disposable local QA for property management (dev only): every section and the portal on
 * synthetic data, with no backend. The rules themselves are checked against the real
 * migrations in scripts/test-property-management-database.mjs; this page is for how the
 * screens look and behave in both languages and at phone width.
 * Open /property-management-preview.html?section=properties&lang=en&rent=1 (&assignee=1: a repair's
 * assignee with no maintenance keys, as the Today page shows it)
 *
 * Ejar details forms and papers (docs/ejar-details-forms.md): open a unit (section=properties) or a person
 * (section=people), or filter Properties by the building. &identity=0 takes away pm.parties.identity (dates of birth
 * hidden, IBANs masked); &manage=0 opens the details read only; &ejardetails=fail makes the details read fail.
 *
 * The eight places (docs/property-management.md «Places»; scripts/product/rendered/pm-places.mjs):
 * &at=/property-management/agreements?pm-agreements-x-record=a1 opens that real address with the browser's own history,
 * so old addresses, redirects, Close and Back behave as in the app (do not reload: open the page again instead).
 * &deny=pm.settings,pm.import takes keys away; &only=pm.import,pm.today.view keeps just those keys.
 * &places=1 adds an agreement ending soon to Today and two open contract requests; units u4 and u9 wait for an agreement
 * (their next step starts «اتفاقية جديدة»; u9 is outside the portfolio read, as a unit past the first 200 would be), and
 * the owner page of «مالك أ» answers.
 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import { PmApiContext, type PmApi, type PmHandoff, type Row, type Unit, type UnitDetail } from '@/lib/propertyManagement/api';
import PropertyWorkspace from '@/pages/PropertyManagement/PropertyWorkspace';
import PortalPage from '@/pages/PropertyManagement/PortalPage';
import { EjarApiContext, ejarApi, type EjarApi, type EjarBuildingRead, type EjarOffice, type EjarPartyRead, type EjarUnitRead, type LeaseReadiness, type PaperEntity, type RecordPaper } from '@/lib/propertyManagement/ejar';
import { PmPapersContext, type PmPapersApi } from '@/pages/PropertyManagement/papersDesign';
import { LeasePagesApiContext, type LeasePagesApi } from '@/pages/PropertyManagement/lease/leasePagesApi';
import type { PmPaper } from '@/lib/files/reach';
import '@/index.css';

const params = new URLSearchParams(window.location.search);
const ME = 'qa-user';
// &at=<address>: the page moves to that address before anything renders and uses the browser's history.
const at = params.get('at');
if (at?.startsWith('/property-')) window.history.replaceState(null, '', at);
const places = params.get('places') === '1';
const deny = new Set((params.get('deny') ?? '').split(',').filter(Boolean));
const only = params.get('only') ? new Set(params.get('only')!.split(',').filter(Boolean)) : null;
let rentOn = params.get('rent') === '1';
// ?assignee=1: the person a repair is assigned to, holding no maintenance keys.
const assigneeOnly = params.get('assignee') === '1';
const today = new Date().toISOString().slice(0, 10);
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const log: string[] = [];
// The rendered checks read what the fake API was asked to do (scripts/product/rendered/pm-money.mjs).
(window as unknown as { __pmQaLog?: string[] }).__pmQaLog = log;

const unit = (id: string, label: string, s: Partial<Unit>): Unit => ({
  id, label, unit_number: id.slice(-2), floor: '2', area: 120, bedrooms: 3, unit_type: 'Apartment',
  building: { id: 'b1', name: 'برج النرجس', name_en: 'Narjis Tower', number: 'B1' }, project: { id: 'p1', name: 'Narjis Towers' },
  inventory: id === 'u2' ? { id: 'inv2', code: 'NT-101', sales_status: 'sold' } : null,
  occupancy: 'vacant', lease_state: 'none', readiness: 'ready', marketing: 'published', keys_with: 'office',
  manager: { id: ME, name: 'مدير الأملاك', name_en: 'Property manager' }, owners: [{ ownership_id: 'o1', party_id: 'pa', name: 'مالك أ', share: 100, since: '2026-01-01', until: null }],
  agreement: { id: 'a1', number: 'MA-001', terms: { fee_percent: 7 } }, alerts: [], version: 1, ...s,
});
const UNITS: Unit[] = [
  unit('u1', 'Apartment 12', { occupancy: 'occupied', lease_state: 'ended', readiness: 'inspection_required', marketing: 'withdrawn', keys_with: 'tenant', alerts: ['move_out_open'] }),
  unit('u2', 'NT-101', { occupancy: 'occupied', lease_state: 'active', readiness: 'inspection_required', marketing: 'withdrawn', keys_with: 'tenant' }),
  unit('u3', 'Villa 7', { building: null, project: null, occupancy: 'unknown', readiness: 'inspection_required', marketing: 'not_authorised', keys_with: 'unknown', owners: [], agreement: null, manager: null, alerts: ['no_manager', 'no_owner', 'no_agreement', 'occupancy_unknown'] }),
  unit('u4', 'Court 5', {}),
];
// &places=1: a unit the portfolio read does not list (the agreement editor's units list shows the first 200).
const U9 = unit('u9', 'Villa 9', { building: null, project: null, agreement: null, marketing: 'not_authorised' });
const lease = (id: string, number: string, status: string, extra: Row = {}): Row => ({
  id, number, status, starts_on: day(-200), ends_on: day(165), pm_unit_id: 'u2', unit: 'NT-101',
  tenants: [{ id: 'pt', name: 'مستأجر ت', role: 'tenant', phone: '966561112222' }],
  current: { id: `${id}v`, version_no: 1, annual_rent: 60000, payment_cycle: 'quarterly', deposit: 5000, status: 'approved', starts_on: day(-200), ends_on: day(165) },
  ejar: status === 'draft' ? null : { number: '20261103001', source: 'typed', entered_by: { id: ME, name: 'مدير الأملاك' }, entered_at: new Date().toISOString() },
  moved_in_at: status === 'active' ? day(-199) : null, moved_out_at: null, keys_returned: false, imported: false, version: 1, ...extra,
});
const LEASES = [lease('l1', 'L-001', 'ended', { pm_unit_id: 'u1', unit: 'Apartment 12', moved_in_at: day(-300) }), lease('l2', 'L-003', 'active'), lease('l3', 'L-004', 'draft', { pm_unit_id: 'u4', unit: 'Court 5' })];

// Part 2: who pays decides where a repair goes. r2 the company (with Procurement), r3 the warranty, r5 the tenant.
const BEARER: Record<string, string> = { r1: 'owner', r2: 'office', r3: 'warranty', r5: 'tenant' };
// &acted=1: Procurement has already made its request from r2's buying handoff (R21-B-2).
const acted = params.get('acted') === '1';
// &committed=1: Procurement has also ordered it, so the repair stays and is completed (R24-U-2).
const committed = params.get('committed') === '1';
const QA_PERSON = { id: ME, name: 'مدير الأملاك', name_en: 'Property manager' };
const COLLEAGUE = { id: 'qa-colleague', name: 'زميل المكتب', name_en: 'Office colleague' };
const HANDOFF_BASE = { status: 'open', outcome: null, answer: {}, answered_mode: null, source_version: 1, opened_at: new Date(Date.now() - 3600000).toISOString(),
  opened_by: COLLEAGUE, evidence_date: null, evidence_by: null, reason: null, visible: true };
const handoff = (id: string, extra: Row = {}): PmHandoff => ({ ...HANDOFF_BASE, id, ...extra } as PmHandoff);
const ok = async (name: string, payload?: unknown): Promise<Row> => { log.push(`${name} ${JSON.stringify(payload ?? {})}`); console.info('[preview]', name, payload); return { ok: true, id: 'new' }; };
const off = async <T,>(v: T): Promise<T> => { if (!rentOn) throw new Error('rent_off: Rent and owner money stay off until the accountant approves the rules'); return v; };

const api: PmApi = {
  today: async () => ({ as_of: new Date().toISOString(), rent_enabled: rentOn,
    leases_ending: [{ id: 'l2', number: 'L-003', ends_on: day(40), unit: 'NT-101' }],
    move_outs_open: [{ id: 'l1', number: 'L-001', ended_on: day(-3), moved_out: false, unit: 'Apartment 12' }],
    ejar: [{ lease_id: 'l3', number: 'L-004', missing_number: true, status: { state: 'unknown', stale: true } }],
    agreements_ending: places ? [{ id: 'a1', number: 'MA-001', ends_on: day(45) }] : [], units_unassigned: 1, enquiries_due: [{ id: 'e1' }], viewings_today: [],
    repairs: [{ id: 'r1', title: 'Water leak', status: 'awaiting_approval', urgency: 'emergency', assigned: false, unit: 'NT-101' }],
    ...(rentOn ? { receipts_to_verify: 2, promises_due: [], disputes_open: 1, arrears: 1, bills_to_post: 1, bills_to_pay: 0, settlements_to_approve: 1, openings_to_sign: 0, deposits_open: 1 } : {}) }),
  settings: async () => ({ rent_enabled: rentOn, rent_rules_note: rentOn ? 'Approved by the accountant (QA)' : '', portals: { owner: true, tenant: false, contractor: false }, lease_notice_days: 60, agreement_notice_days: 60, can_change: true }),
  saveSettings: async (s) => { await ok('saveSettings', s); return s; },
  portfolio: async () => ({ total: UNITS.length, units: UNITS, buildings: [{ id: 'b1', name: 'برج النرجس', name_en: 'Narjis Tower', number: 'B1', units: 3 }],
    counts: { total: 4, occupancy: { vacant: 1, occupied: 2, unknown: 1 }, readiness: { ready: 1, inspection_required: 3 }, marketing: { published: 1, withdrawn: 2, not_authorised: 1 }, lease_state: { none: 2, active: 1, ended: 1 } },
    can: { manage: true, states: true, marketing: true, ownership: true, history: true } }),
  unit: async (id) => ({ ...(places && id === 'u9' ? U9 : UNITS.find((u) => u.id === id) ?? UNITS[0]!), ...(places && id === 'u4' ? { agreement: null, marketing: 'not_authorised' } : {}), ownership_history: [{ id: 'o1', name: 'مالك أ', share: 100, since: '2026-01-01', until: null }],
    agreements: [], files: [], blockers: { ready: id === 'u1' ? ['not_vacant', 'keys_not_returned', 'move_out_open', 'move_out_inspection_missing'] : [], approve: places && (id === 'u4' || id === 'u9') ? ['no_agreement'] : [], publish: id === 'u1' ? ['not_vacant', 'not_ready'] : [] },
    can: { manage: true, states: true, marketing: true, ownership: true, history: true } } as UnitDetail),
  property: ok.bind(null, 'property') as PmApi['property'],
  staff: async () => [{ id: ME, name: 'مدير الأملاك', name_en: 'Property manager' }],
  inventorySearch: async () => [{ id: 'inv9', code: 'NT-109', number: '109', project: 'Narjis Towers', sales_status: 'sold', managed: false }],
  // Anything named "Narjis" or numbered B1 looks like the tower already on file; one more match is hidden.
  propertyMatches: async (kind, fields) => {
    await ok('propertyMatches', { kind, fields });
    const words = `${String(fields.name_ar ?? '')} ${String(fields.name_en ?? '')} ${String(fields.label ?? '')} ${String(fields.building_number ?? '')}`.toLowerCase();
    if (kind === 'building' && /narjis|نرجس|b1/.test(words)) return [
      { kind: 'building', id: 'b1', name: 'برج النرجس', name_en: 'Narjis Tower', number: 'B1', district: 'النرجس', city: 'الرياض', why: 'name_district', visible: true },
      { kind: 'building', why: 'building_number', visible: false }];
    if (kind === 'unit' && /apartment 12|12/.test(words)) return [
      { kind: 'unit', id: 'u1', label: 'Apartment 12', unit_number: '12', building: { id: 'b1', name: 'برج النرجس', name_en: 'Narjis Tower', number: 'B1' }, why: 'unit_number', visible: true }];
    return [];
  },
  unitViewers: async () => ({ manager: null, from_building: false, everyone: false, you_see: true, people: [
    { id: ME, name: 'مدير الأملاك', name_en: 'Property manager', system_owner: false },
    { id: 'acct', name: 'محاسب الأملاك', name_en: 'Property accountant', system_owner: false },
    { id: 'owner', name: 'مالك النظام', name_en: 'System owner', system_owner: true }] }),
  // NT-101 (inv2) has an owner on record already; NT-109 (inv9) shares its buyer's phone with someone in People.
  soldBuyer: async (inv) => (inv === 'inv2' || inv === 'inv9'
    ? { found: true, visible: true, client: { id: 'c1', name: 'سارة المشترية', phone: '0551112233' }, sold_on: day(-40), from: day(-40), party: null, owner: false,
      phone_match: inv === 'inv9' ? { id: 'pt', name: 'مستأجر ت', linked_elsewhere: false } : null,
      owners: inv === 'inv2' ? [{ ownership_id: 'o1', name: 'مالك أ', share: 100, since: '2026-01-01', until: null }] : [], free_share: inv === 'inv2' ? 0 : 100, can: { add: true } }
    : { found: false }),
  cancelledRepairBills: async () => off([{ id: 'bl9', title: 'Fix the gate', unit: 'Court 5', supplier: 'Cool Air Co', amount: 200, paid: 0, cancel_reason: 'Not needed after all' },
    { id: 'bl8', title: 'Replace the lock', unit: 'NT-101', supplier: 'Cool Air Co', amount: 100, paid: 40, cancel_reason: 'Owner changed it himself' },
    { id: 'bl1', title: 'AC filter', unit: 'NT-101', supplier: 'Cool Air Co', amount: 300, paid: 0, cancel_reason: 'Duplicate request', corrected_at: new Date().toISOString(),
      corrected_by: { id: ME, name: 'مدير الأملاك', name_en: 'Property manager' }, correction_note: 'Raised twice; nothing is owed' }]),
  billCorrect: async (bill, note) => ok('billCorrect', { bill, note }),
  assignees: async () => [{ id: ME, name: 'مدير الأملاك', name_en: 'Property manager' }, { id: 'lea', name: 'موظف تأجير', name_en: 'Leasing agent' }],
  repairsToBill: async () => off([{ id: 'r3', title: 'AC filter', unit: 'Court 5', contractor: 'Cool Air Co', status: 'closed', done: true, approved: 900, billed: 800, left: 100, quote_version: 2 },
    { id: 'r4', title: 'Paint the door', unit: 'Apartment 12', contractor: 'Cool Air Co', status: 'approved', done: false, approved: 120, billed: 0, left: 120, quote_version: 1 }]),
  parties: async () => ({ total: 3, can: { manage: true, identity: false }, parties: [
    { id: 'pa', name: 'مالك أ', phone: '966501234567', roles: ['owner'], has_portal: true },
    { id: 'pt', name: 'مستأجر ت', phone: '966561112222', roles: ['tenant', 'buyer'], has_portal: false },
    { id: 'pc', name: 'Cool Air Co', phone: '966544000004', roles: ['contractor'], has_portal: false, is_contractor: true }] }),
  party: async (id) => ({ id, kind: id === 'pc' ? 'organisation' : 'person', name: id === 'pc' ? 'Cool Air Co' : 'مالك أ', id_type: id === 'pc' ? 'commercial_registration' : 'national_id', id_number: '••••78', roles: [id === 'pc' ? 'contractor' : 'owner'], has_portal: id === 'pa', client: null,
    is_contractor: id === 'pc', shared_party: null, can_link_shared: id === 'pc',
    ownership: [{ id: 'o1', unit: 'Apartment 12', share: 100, until: null }], can: { manage: true, identity: false } }),
  partyAction: ok.bind(null, 'partyAction') as PmApi['partyAction'],
  clientSearch: async () => [{ id: 'c1', name: 'Buyer Person', phone: '0551112233' }],
  portalLink: async () => ok('portalLink'), portalUnlink: async () => ok('portalUnlink'),
  agreements: async () => ({ can: { manage: true, approve: true }, agreements: [{ id: 'a1', number: 'MA-001', status: 'active', starts_on: '2026-01-01', ends_on: null, owner: { id: 'pa', name: 'مالك أ' }, units: 2, pending_terms: 1 },
    { id: 'a2', number: 'MA-002', status: 'draft', starts_on: day(5), ends_on: null, owner: { id: 'pa', name: 'مالك أ' }, units: 1, pending_terms: 0 },
    { id: 'a3', number: 'MA-003', status: 'draft', starts_on: day(9), ends_on: null, owner: { id: 'pa', name: 'مالك أ' }, units: 1, pending_terms: 0 }] }),
  agreement: async (id) => ({ id, number: id === 'a1' ? 'MA-001' : id === 'a2' ? 'MA-002' : 'MA-003', status: id === 'a1' ? 'active' : 'draft', units: [{ id: 'u1', label: 'Apartment 12', owners: [{ name: 'مالك أ', share: 100 }] }],
    terms: [{ id: 't2', effective_from: day(10), fee_basis: 'percent_of_collected', fee_percent: 8, vat_percent: 15, repair_limit: 1000, status: 'draft' },
      { id: 't1', effective_from: '2026-01-01', fee_basis: 'percent_of_collected', fee_percent: 7, vat_percent: null, repair_limit: 500, status: 'approved' }], can: { manage: true, approve: true } }),
  agreementAction: ok.bind(null, 'agreementAction') as PmApi['agreementAction'],
  history: async () => [{ id: 'h1', at: new Date().toISOString(), action: 'occupancy_changed', actor: { id: ME, name: 'مدير الأملاك' }, reason: 'Checked on site', source: 'app' }],
  leasing: async () => ({ can: { manage: true, approve: true, ejar: true, inspect: true },
    enquiries: [{ id: 'e1', name: 'Tenant T', phone: '966561112222', source: 'website', status: 'viewing', unit: 'Court 5', pm_unit_id: 'u4' }],
    viewings: [{ id: 'v1', name: 'Tenant T', unit: 'Court 5', at: new Date(Date.now() + 86400000).toISOString(), status: 'booked' }],
    applications: [{ id: 'ap1', party: { id: 'pt', name: 'Tenant T' }, unit: 'Court 5', annual_rent: 50000, payment_cycle: 'quarterly', starts_on: day(5), months: 12, status: 'approved', lease_id: null }],
    leases: LEASES }),
  lease: async (id) => ({ ...(LEASES.find((l) => l.id === id) ?? LEASES[0]!), versions: [{ id: 'v1', version_no: 1, starts_on: day(-200), ends_on: day(165), annual_rent: 60000, payment_cycle: 'quarterly', status: 'approved' }],
    inspections: [{ id: 'i1', kind: 'move_in', status: 'completed', started_at: day(-200) }], files: [], unit_states: { occupancy: 'occupied', readiness: 'inspection_required', marketing: 'withdrawn', keys_with: 'tenant' },
    can: { manage: true, approve: true, ejar: true, inspect: true } }),
  leasingAction: ok.bind(null, 'leasingAction') as PmApi['leasingAction'],
  inspection: async () => ({ id: 'i2', kind: 'move_out', status: 'open', unit: 'Apartment 12', template_version: 1, can_edit: true, results: { entrance: { condition: 'good' } },
    items: [{ key: 'entrance', label_ar: 'المدخل والباب', label_en: 'Entrance and door', photo_required: true, reading: false },
      { key: 'kitchen', label_ar: 'المطبخ', label_en: 'Kitchen', photo_required: true, reading: false },
      { key: 'electricity_meter', label_ar: 'عداد الكهرباء', label_en: 'Electricity meter', photo_required: true, reading: true }],
    photos: [{ id: 'f1', item_key: 'entrance' }], missing: ['photo:kitchen', 'reading:electricity_meter', 'result:kitchen'] }),
  inspectionAction: ok.bind(null, 'inspectionAction') as PmApi['inspectionAction'],
  templates: async () => [{ id: 't1', kind: 'move_in', version_no: 1, name_ar: 'فحص الاستلام', name_en: 'Move-in inspection', items: [{ key: 'entrance', label_ar: 'المدخل', label_en: 'Entrance', photo_required: true, reading: false }] }],
  importPreview: async (name, rows) => ({ id: 'imp1', source_name: name, errors: rows.length > 1 ? 1 : 0, warnings: 1,
    rows: rows.map((r, i) => ({ index: i + 1, key: String(r.key ?? `row${i}`), unit: { action: 'create', label: String(r.unit_label ?? r.unit_ref ?? '') }, owner: r.owner_name ? { name: r.owner_name, share: 100 } : null, lease: null,
      errors: i === 1 ? ['unit_missing'] : [], warnings: ['ejar_number_missing'] })) }),
  importApply: async () => ok('importApply'), importRevert: async () => ok('importRevert'),
  imports: async () => [{ id: 'imp0', source_name: 'portfolio.csv', status: 'applied', row_count: 12, result: { units: 10, parties: 14, ownership: 10, leases: 8 }, created_at: new Date().toISOString() }],
  rent: async () => off({ can: { record: true, verify: true },
    leases: [{ id: 'l2', number: 'L-003', status: 'active', unit: 'NT-101', tenant: 'مستأجر ت', has_schedule: true, balance: { due_now: 18000, overdue: 18000, credit: 0, disputed: 0, promised: 0, pending_receipts: 2000 } },
      // Collections in order of urgency (item 1): a lease paid to date and a late one whose promise is due today.
      { id: 'l5', number: 'L-005', status: 'active', unit: 'NT-102', tenant: 'مستأجر د', has_schedule: true, balance: { due_now: 0, overdue: 0, credit: 0, disputed: 0, promised: 0, pending_receipts: 0 } },
      { id: 'l6', number: 'L-006', status: 'active', unit: 'YS-201', tenant: 'مستأجر ج', has_schedule: true, balance: { due_now: 5000, overdue: 5000, credit: 0, disputed: 0, promised: 5000, pending_receipts: 0 } }],
    dues: [{ id: 'd1', kind: 'rent', due_on: day(-70), amount: 15000, allocated: 15000, left: 0 }, { id: 'd2', kind: 'rent', due_on: day(-10), amount: 15000, allocated: 0, left: 15000 }],
    receipts: [{ id: 'rc1', amount: 15000, received_on: day(-69), method: 'bank_transfer', reference: 'TRX-1', status: 'verified', fee: { percent: 7, fee: 1050, vat: 157.5 } },
      { id: 'rc2', amount: 2000, received_on: today, method: 'cash', status: 'pending' }], promises: [], disputes: [] }),
  reminders: async () => off({ as_of: new Date().toISOString(), reminders: [{ lease_id: 'l2', number: 'L-003', unit: 'NT-101', tenant: { name: 'مستأجر ت', phone: '966561112222' }, balance: { overdue: 15000 }, oldest_due: day(-10) }] }),
  rentAction: ok.bind(null, 'rentAction') as PmApi['rentAction'],
  // Daily money (docs/pm-daily-money.md). &money=fail makes Today's money read fail; &money=0 takes the new keys away.
  todayMoney: async () => {
    if (params.get('money') === 'fail') throw new Error('qa');
    return { as_of: new Date().toISOString(), today, rent_enabled: rentOn,
      money: rentOn ? { late_total: 18000, late_leases: 1, due_month: 30000, collected_month: 12000, payable_owners: 13150 } : null,
      late_rent: rentOn ? { count: 1, total: 18000, rows: [{ lease_id: 'l2', number: 'L-003', overdue: 18000, since: day(-70), partial: true, unit: { id: 'u2', label: 'NT-101', building: { id: 'b1', name: 'برج النرجس', name_en: 'Narjis Tower', number: 'B1' } }, tenant: { id: 'pt', name: 'مستأجر ت' } }] } : null,
      receipts: rentOn ? { count: 1, total: 2000, oldest_recorded_at: new Date(Date.now() - 2 * 86400000).toISOString() } : null,
      payouts: rentOn ? { count: 1, rows: [{ id: 's1', amount: 12000, status: 'proposed', proposed_at: new Date().toISOString(), owner: { id: 'pa', name: 'مالك أ' } }] } : null };
  },
  rentAccounts: async (lease?: string) => off({ today, accounts: [{ id: 'l2', tenant_id: 'pt', unit_id: 'u2', building: { id: 'b1', name: 'برج النرجس', name_en: 'Narjis Tower', number: 'B1' },
    late_since: day(-70), partial: true, month_due: 15000, month_paid: 0, week_left: 0, next_due_on: day(20), next_due_left: 15000, last_paid_on: day(-69), pending_count: 1,
    promise: null, days_late: 70, promise_state: null, follow_up_on: null, history: { late: 2, of: 3 }, owners: [{ id: 'pa', name: 'مالك أ', share: 100 }] },
    { id: 'l5', tenant_id: 'pd', unit_id: 'u5', building: { id: 'b1', name: 'برج النرجس', name_en: 'Narjis Tower', number: 'B1' }, late_since: null, partial: false,
      month_due: 15000, month_paid: 15000, week_left: 0, next_due_on: day(10), next_due_left: 15000, last_paid_on: day(-5), pending_count: 0, promise: null,
      days_late: null, promise_state: null, follow_up_on: null, history: { late: 0, of: 3 }, owners: [{ id: 'pa', name: 'مالك أ', share: 100 }] },
    { id: 'l6', tenant_id: 'pj', unit_id: 'u6', building: { id: 'b6', name: 'مبنى الياسمين', name_en: 'Yasmin Building', number: 'B6' }, late_since: day(-10), partial: false,
      month_due: 5000, month_paid: 0, week_left: 0, next_due_on: day(20), next_due_left: 5000, last_paid_on: day(-40), pending_count: 0,
      promise: { id: 'pr6', amount: 5000, promised_on: today }, days_late: 10, promise_state: 'due', follow_up_on: today, history: { late: 1, of: 3 },
      owners: [{ id: 'pb', name: 'مالك ب', share: 50 }, { id: 'pa', name: 'مالك أ', share: 50 }] }]
    .map((row) => (params.get('urgency') === '0' ? Object.fromEntries(Object.entries(row).filter(([key]) => !['days_late', 'promise_state', 'follow_up_on', 'history', 'owners'].includes(key))) : row))
    .filter((row) => !lease || row.id === lease),
    ...(params.get('urgency') === '0' ? {} : { rules: { late_days: 30, repeat_late: 3, history_months: 12, follow_up_max_days: 90 } }) }),
  rentFollowups: async () => off({ entries: [
    { id: 'f2', at: new Date().toISOString(), action: 'contact_logged', details: { channel: 'call' }, reason: 'وعد بالتحويل نهاية الأسبوع', actor: { id: ME, name: 'مدير الأملاك' } },
    { id: 'f1', at: new Date(Date.now() - 5 * 86400000).toISOString(), action: 'promise_added', details: { amount: 15000, promised_on: day(-1) }, reason: null, actor: { id: ME, name: 'مدير الأملاك' } }] }),
  rentContactLog: async (payload) => { log.push(`rentContactLog ${JSON.stringify(payload)}`); return off({ ok: true, id: 'f3', duplicate: false }); },
  rentReceiptDocument: async (id) => off({ receipt: { id, amount: 15000, received_on: day(-69), method: 'bank_transfer', reference: 'TRX-1', decided_at: new Date().toISOString(), decided_by: { id: ME, name: 'المحاسب' } },
    lease: { id: 'l2', number: 'L-003' }, unit: { id: 'u2', label: 'NT-101', building: { id: 'b1', name: 'برج النرجس', name_en: 'Narjis Tower', number: 'B1' } }, tenant: { id: 'pt', name: 'مستأجر ت' },
    allocations: [{ due_id: 'd1', kind: 'rent', period_from: day(-70), period_to: day(20), due_on: day(-70), amount: 15000 }], credit_added: 0, balance_now: { due_now: 18000, overdue: 18000, credit: 0, disputed: 0, promised: 0, pending_receipts: 2000 }, balance_on: today }),
  finance: async () => off({ can: { manage: true, settle: true },
    balances: [{ account: 'office_cash', code: '1110', name_ar: 'أموال العملاء في البنك', name_en: 'Client money at the bank', debit: 17000, credit: 300 },
      { account: 'owner_payable', code: '2100', name_ar: 'مستحق للملاك', name_en: 'Owed to owners', debit: 1350, credit: 15000 }],
    owners: [{ id: 'pa', name: 'مالك أ', position: { payable: 13650, uncollected: 0, reserve: 500, settlements_pending: 0, available: 13150 } }],
    bills: [{ id: 'bl1', description: 'AC filter', supplier: 'Cool Air Co', amount: 300, paid: 0, bill_date: today, basis: 'unit', status: 'posted', parts: [{ amount: 300 }] }],
    settlements: [], openings: [], periods: [{ period: '2026-10', status: 'closed' }],
    journals: [{ id: 'j1', posted_on: today, source: 'receipt', memo: 'Receipt TRX-1', lines: [{ account: 'office_cash', debit: 15000, credit: 0 }, { account: 'tenant_receivable', debit: 0, credit: 15000 }] }] }),
  financeAction: ok.bind(null, 'financeAction') as PmApi['financeAction'],
  ownerStatement: async () => off({ opening: 0, rent_accrued: 15000, fees: -1207.5, expenses: -300, settlements: 0, closing: 13492.5, position: { available: 12992.5 }, lines: [] }),
  reconcile: async () => off({ ok: true, checks: [{ check: 'journals_balance', expected: 12, processed: 12, ok: true }, { check: 'tenant_ledger', expected: 3, processed: 3, ok: true }] }),
  maintenance: async () => ({ can: { manage: !assigneeOnly, approve: !assigneeOnly, view: !assigneeOnly }, contractors: assigneeOnly ? [] : [{ id: 'pc', name: 'Cool Air Co', trade: 'AC' }],
    requests: [{ id: 'r1', title: 'Water leak', unit: 'NT-101', urgency: 'emergency', status: 'awaiting_approval', quote: { amount: 5000, version_no: 2 }, blocks_letting: false },
      { id: 'r2', title: 'Broken window', unit: 'Apartment 12', urgency: 'high', status: 'triaged', blocks_letting: true },
      { id: 'r3', title: 'Cracked tile', unit: 'Court 5', urgency: 'normal', status: 'triaged', blocks_letting: false },
      { id: 'r5', title: 'Broken blind', unit: 'NT-101', urgency: 'normal', status: 'completed', quote: { amount: 150, version_no: 1 }, blocks_letting: false }] }),
  request: async (id) => ({ id, title: 'Water leak', description: 'Under the kitchen sink', status: id === 'r5' ? 'completed' : 'awaiting_approval', urgency: 'emergency', office_limit: 1000, cost_bearer: BEARER[id] ?? 'owner',
    contractor: { id: 'pc', name: 'Cool Air Co' }, owners: [{ party_id: 'pa', name: 'مالك أ', share: 100 }], photos: [], reopened: 0,
    quotes: [{ id: 'q2', version_no: 2, amount: 5000, scope: 'Replace the pipe', status: 'submitted' }, { id: 'q1', version_no: 1, amount: 800, scope: 'Seal', status: 'superseded' }],
    assignee: { id: ME, name: 'مدير الأملاك', name_en: 'Property manager' }, assigned_to: ME,
    bills: rentOn ? [{ id: 'bl2', amount: 800, status: 'posted', paid: 300, bill_date: today }] : null,
    can: { manage: !assigneeOnly, approve: !assigneeOnly, complete: true, assignee: true, view: !assigneeOnly, bill: rentOn && !assigneeOnly } }),
  maintenanceAction: ok.bind(null, 'maintenanceAction') as PmApi['maintenanceAction'],
  routing: async (id) => ({ cost_bearer: BEARER[id] ?? 'owner', receiver_on: { procurement: false, finance: false },
    can: { route: !assigneeOnly, warranty: !assigneeOnly, charge: rentOn && !assigneeOnly },
    handoffs: id === 'r2' ? [committed
      ? handoff('h1', { type: 'pm_repair_buying', status: 'answered', answered_mode: 'workspace', outcome: 'ordered',
        answer: { request_number: 'PR-2026-0042', order_number: 'PO-2026-0031' }, live: true, receiver_cancelled: false, committed: true })
      : acted
      ? handoff('h1', { type: 'pm_repair_buying', status: 'answered', answered_mode: 'workspace', outcome: 'request_created', answer: { request_number: 'PR-2026-0042' }, live: true, receiver_cancelled: false })
      : handoff('h1', { type: 'pm_repair_buying', live: true, receiver_cancelled: false }),
      params.get('earlier') === '1'
        ? handoff('h00', { type: 'pm_repair_cost', status: 'answered', answered_mode: 'workspace', outcome: 'billed_earlier', live: true, receiver_cancelled: false, committed: true,
          answer: { bill_number: 'INV-2026-77', bill_total: '575.00', approved_total: '500.00', below_bill: true }, opened_by: QA_PERSON, opened_at: new Date(Date.now() - 86400000).toISOString() })
        : handoff('h00', { type: 'pm_repair_cost', status: 'answered', answered_mode: 'workspace', outcome: 'bill_registered', live: false, receiver_cancelled: true,
        opened_by: QA_PERSON, opened_at: new Date(Date.now() - 86400000).toISOString() }),
      handoff('h0', { type: 'pm_repair_cost', status: 'withdrawn', reason: 'Repair cancelled: Bought by head office instead', live: false, receiver_cancelled: false,
        opened_by: QA_PERSON, opened_at: new Date(Date.now() - 86400000 * 2).toISOString() })] : [],
    warranty: id === 'r3' ? [{ id: 'w1', status: 'open', against: 'developer', reference: 'AS-2026-114', opened_on: day(-3), contractor: null, note: null, answer_note: null }] : [],
    tenant_charge: null }),
  routeAction: ok.bind(null, 'routeAction') as PmApi['routeAction'],
  warrantyAction: ok.bind(null, 'warrantyAction') as PmApi['warrantyAction'],
  contractorLink: async (party, shared) => ok('contractorLink', { party, shared }),
  sharedParties: async (q) => [{ id: 'sp1', kind: 'company', name_ar: 'شركة الهواء البارد للتجارة', name_en: 'Cool Air Trading', cr_number: '1010101010', vat_number: '300000000000003', status: 'active', q }] as never,
  agreementReview: async (id) => ({ version: 2, receiver_on: false, can: { send: true },
    hold: id === 'a2' ? 'open' : 'recorder', current: true,
    handoffs: id === 'a2' ? [handoff('h8', { source_version: 2, agreement_version: 2 })]
      : [handoff('h9', { status: 'answered', answered_mode: 'manual', outcome: 'manual_evidence', source_version: 3, agreement_version: 2, evidence_by: QA_PERSON, evidence_date: day(-1) }),
        handoff('h7', { status: 'refused', reason: 'Send it with the signed copy', source_version: 2, agreement_version: 2, opened_at: new Date(Date.now() - 86400000 * 2).toISOString() })] }),
  agreementReviewAction: ok.bind(null, 'agreementReviewAction') as PmApi['agreementReviewAction'],
  // «جاهزية بدء الإدارة» asks for the approved requests whose responsible person is the reader ({ready:'me'}).
  contractRequests: async (filters) => ({ requests: places && filters?.ready === 'me' ? [
    { id: 'cr3', number: 'CR-0003', status: 'closed', stage: 'approved', owner: 'مالك أ', buildings: 1, units: 4, starts_on: day(20), responsible: QA_PERSON, version: 1, created_at: new Date(Date.now() - 86400000 * 9).toISOString() }] : places ? [
    { id: 'cr1', number: 'CR-0001', status: 'open', stage: 'under_legal_review', owner: 'مالك أ', buildings: 1, units: 4, starts_on: day(20), responsible: QA_PERSON, version: 1, created_at: new Date(Date.now() - 86400000).toISOString() },
    { id: 'cr2', number: 'CR-0002', status: 'open', stage: 'awaiting_owner', owner: 'مالك أ', buildings: 1, units: 4, starts_on: day(20), responsible: QA_PERSON, version: 1, created_at: new Date(Date.now() - 86400000 * 3).toISOString() },
    { id: 'cr3', number: 'CR-0003', status: 'closed', stage: 'approved', owner: 'مالك أ', buildings: 1, units: 4, starts_on: day(20), responsible: QA_PERSON, version: 1, created_at: new Date(Date.now() - 86400000 * 9).toISOString() }] : [],
    can: { manage: KEYS.includes('pm.requests.manage'), approve: true } }),
  contractRequest: async (id) => ({ id, number: 'CR-0001', status: 'open', stage: 'under_legal_review', version: 1, data: {}, versions: [], papers: [], handoffs: [], legal: 'open', can: {} }),
  contractRequestAction: ok.bind(null, 'contractRequestAction') as PmApi['contractRequestAction'],
  handoff: async (id) => ({ id, can: { record_evidence: id !== 'h9', answer: false },
    events: [{ at: new Date(Date.now() - 3600000).toISOString(), action: 'opened', from: null, to: 'open', details: {}, by: COLLEAGUE }] }) as never,
  recordEvidence: async (id, date, note, fileId) => ok('recordEvidence', { id, date, note, fileId }),
  deposits: async () => off([{ id: 'ds1', lease: 'L-001', unit: 'Apartment 12', held: 3000, refund: 2750, status: 'disputed', deductions: [{ reason: 'Broken door, half', amount: 250 }], dispute_reason: 'Door was broken at move-in' }]),
  depositAction: ok.bind(null, 'depositAction') as PmApi['depositAction'],
  ejar: async () => ({ mode: 'manual', can: { record: true, settings: true },
    operations: [{ id: 'op1', lease: 'L-004', unit: 'Court 5', operation: 'register_contract', state: 'unknown', status: { state: 'unknown', stale: true }, external_id: null }],
    capabilities: [{ operation: 'create_contract', label_ar: 'إنشاء العقد وتوثيقه', label_en: 'Create and document a contract', status: 'awaiting_confirmation' },
      { operation: 'hosting_rules', label_ar: 'شروط الاستضافة والبيانات', label_en: 'Hosting and data rules', status: 'awaiting_confirmation' }] }),
  ejarAction: ok.bind(null, 'ejarAction') as PmApi['ejarAction'],
  portal: async () => ({ me: { name: 'مالك أ' }, company: { display_name_ar: 'شركة الاختبار', display_name_en: 'Test Developer' },
    owner: { units: [{ id: 'u1', label: 'Apartment 12', share: 100, occupancy: 'occupied', lease_state: 'active', lease: { tenant: 'مستأجر ت', annual_rent: 60000, ends_on: day(165) } }],
      requests: [{ id: 'r9', unit: 'Apartment 12', title: 'Heater', status: 'awaiting_approval', quote: { version_no: 1, amount: 700, scope: 'New heater', status: 'submitted', needs_owner: true } }],
      statement: rentOn ? { closing: 13492.5, rent_accrued: 15000, fees: -1207.5, expenses: -300, settlements: 0, position: { available: 12992.5 } } : null, statements: [] } }),
  portalAction: ok.bind(null, 'portalAction') as PmApi['portalAction'],
  portalFiles: async () => [
    { file_id: 'f1', entity: 'unit', entity_id: 'u1', kind: 'document', name: 'Title deed scan with a long file name that has to wrap on a phone.pdf', added_at: day(-40) },
    { file_id: 'f2', entity: 'lease', entity_id: 'l1', kind: 'contract', name: 'Lease L-001.pdf', added_at: day(-30) },
    { file_id: 'f3', entity: 'request', entity_id: 'r9', kind: 'photo', name: 'heater-before.jpg', added_at: day(-2) }],
  upload: async (file) => `qa-file-${file.name}`,
  openFile: async () => { window.alert('Synthetic file'); },
};

const KEYS = ['pm.today.view', 'pm.properties.view', 'pm.properties.manage', 'pm.states.manage', 'pm.marketing.approve', 'pm.parties.view', 'pm.parties.manage', 'pm.ownership.manage',
  'pm.agreements.view', 'pm.agreements.manage', 'pm.agreements.approve', 'pm.leasing.view', 'pm.leasing.manage', 'pm.leases.approve', 'pm.ejar.record', 'pm.inspections.manage',
  'pm.rent.view', 'pm.rent.record', 'pm.rent.verify', 'pm.finance.view', 'pm.finance.manage', 'pm.finance.settle', 'pm.maintenance.view', 'pm.maintenance.manage',
  'pm.maintenance.approve', 'pm.import', 'pm.history.view', 'pm.settings', 'pm.repairs.route', 'pm.warranty.manage', 'pm.ejar.office', 'pm.ejar.send',
  // Papers, and the identity facts the Ejar details show in full (&identity=0 takes it away).
  'pm.papers.view', ...(params.get('identity') === '0' ? [] : ['pm.parties.identity']),
  // Collections in order of urgency (migration 20261207100000); &urgency=0 takes them away.
  ...(params.get('urgency') === '0' ? [] : ['pm.rent.urgency', 'pm.rent.by_owner']),
  // Daily money keys (migration 20261206170500); &money=0 takes them away.
  ...(params.get('money') === '0' ? [] : ['pm.today.money', 'pm.today.late_rent', 'pm.today.receipts', 'pm.today.payouts', 'pm.rent.views', 'pm.rent.by_building',
    'pm.rent.follow_up_log', 'pm.rent.contact_log', 'pm.rent.reminder_text', 'pm.rent.payment_preview', 'pm.rent.tenant_receipt', 'pm.finance.bill_views', 'pm.leasing.request_views']),
  // Contract requests (the Today card «طلبات التعاقد» with &places=1) and the owner page.
  ...(places ? ['pm.requests.view', 'pm.requests.manage', 'pm.parties.owner_page'] : [])].filter((k) => !deny.has(k) && (!only || only.has(k)));
const access: MyAccess = { user_id: ME, is_owner: false, kinds: [], model_grants: [], workspaces: [{ id: 'pmw', kind: 'property', name_en: 'Property management', name_ar: 'إدارة الأملاك',
  member: true, can_configure: true, permissions: Object.fromEntries(KEYS.map((k) => [k, 'all' as GrantScope])) }] } as MyAccess;
useAccessStore.setState({ me: access, status: 'ready', error: '' });
useAppStore.setState({ initialized: true, currentUserId: ME, language: params.get('lang') === 'en' ? 'en' : 'ar',
  users: [{ id: ME, name_ar: 'مدير الأملاك (تجربة)', name_en: 'Property manager (QA)', profile_id: 'qa', is_active: true }],
  profiles: [{ id: 'qa', name: 'QA', is_admin: true, permissions: {} }] } as never);


// The connector's screens: &ejar=pending|approved|refused|fail picks the office link's state.
const ejarState = params.get('ejar') ?? 'not_requested';
let qaOffice: EjarOffice = {
  cr_number: ejarState === 'not_requested' ? null : '1010101010', unified_number: null, fal_number: '1200000000', fal_expires_on: day(400), fal_expired: false,
  ejar_registered: ejarState !== 'not_requested', manager_name: 'مدير المكتب', manager_phone: '966500001234',
  activation_status: (['pending', 'approved', 'refused'].includes(ejarState) ? ejarState : 'not_requested') as EjarOffice['activation_status'],
  activation_request_number: ejarState === 'pending' ? 'AR-1042' : null, linked: ejarState === 'approved',
  approval_due_by: ejarState === 'pending' ? day(6) : null, requested_at: null, decided_at: null,
  refusal_code: ejarState === 'refused' ? 'E1.4' : null, refusal_detail: null, version: 1, can: { office: true, send: true },
};
const readiness = (id: string, items: LeaseReadiness['items']): LeaseReadiness => ({ lease_id: id, ready: !items.some((i) => i.level === 'error'),
  errors: items.filter((i) => i.level === 'error').length, warnings: items.filter((i) => i.level === 'warning').length, items,
  derived: { contract_type: 'residential', billing_type: 'quarterly', contract_start_date: day(20), contract_end_date: day(385), annual_rent: 60000 }, checked_at: new Date().toISOString() });
const READY: Record<string, LeaseReadiness> = {
  l3: readiness('l3', [
    { area: 'office', code: 'office_not_linked', level: 'error', entity: 'office', entity_id: null },
    { area: 'property', code: 'national_address_missing', level: 'error', entity: 'building', entity_id: 'b1' },
    { area: 'property', code: 'deed_date_missing', level: 'error', entity: 'building', entity_id: 'b1' },
    { area: 'owner', code: 'iban_missing', level: 'error', entity: 'unit', entity_id: 'u4' },
    { area: 'owner', code: 'birth_date_missing', level: 'warning', entity: 'party', entity_id: 'pa' },
    { area: 'tenant', code: 'guarantor_not_in_ejar', level: 'warning', entity: 'lease', entity_id: 'l3' }]),
  l9: readiness('l9', []),
};
const ejarQa: EjarApi = {
  ...ejarApi,
  office: async () => { if (ejarState === 'fail') throw new Error('qa'); return qaOffice; },
  saveOffice: async (input) => { log.push('saveOffice'); qaOffice = { ...qaOffice, ...input, fal_expired: false, version: qaOffice.version + 1 } as EjarOffice; return { ok: true, office: qaOffice }; },
  readiness: async (id) => READY[id] ?? readiness(id, []),
  readinessList: async () => [{ ...READY.l3!, number: 'L-004' }, { ...READY.l9!, number: 'L-009' }].map(({ items: _items, ...r }) => r),
  // The Ejar details forms (EjarDetailsTask) and papers on a row (EjarDetailsPapers), kept in memory.
  details: async (entity, id) => {
    if (params.get('ejardetails') === 'fail') throw new Error('qa');
    const row = entity === 'building' ? qaBuildings[id] : entity === 'unit' ? qaUnits[id] : qaParties[id];
    if (!row) throw new Error(`${entity}_not_found: This record is not available`);
    return JSON.parse(JSON.stringify(row));
  },
  saveDetails: async (entity, id, fields) => {
    log.push(`saveDetails ${entity} ${JSON.stringify(fields)}`);
    const store: Record<string, { version: number }> = entity === 'building' ? qaBuildings : entity === 'unit' ? qaUnits : qaParties;
    const row = store[id]!;
    const { expected_version, ...rest } = fields as Record<string, unknown>;
    if (expected_version !== undefined && expected_version !== row.version) throw new Error('stale_version: Someone changed this in the meantime; reopen it');
    Object.assign(row, rest, { version: row.version + 1 });
    if (entity === 'party') (row as EjarPartyRead).has_birth_date = !!(row as EjarPartyRead).birth_date;
    return { ok: true };
  },
  addIban: async (partyId, iban) => {
    log.push(`addIban ${partyId}`);
    const party = qaParties[partyId]!;
    if (party.ibans.some((i) => i.iban_number === iban.iban_number)) throw new Error('iban_exists: This IBAN is already on file for this person');
    const id = `iban-${party.ibans.length + 1}`;
    party.ibans.push({ id, iban_number: iban.iban_number, alias_name: iban.alias_name, bank_name: iban.bank_name ?? null, on_ejar: false });
    return { ok: true, id };
  },
  archiveIban: async (id) => { log.push(`archiveIban ${id}`); for (const p of Object.values(qaParties)) p.ibans = p.ibans.filter((i) => i.id !== id); return { ok: true }; },
  papers: async (entity, id) => ({ papers: [...(qaPapers[`${entity}:${id}`] ?? [])].reverse(), can: { attach: detailsManage } }),
  attachPaper: async (input) => {
    log.push(`attachPaper ${JSON.stringify(input)}`);
    const key = `${input.entity}:${input.entity_id}`;
    const list = (qaPapers[key] ??= []);
    if (list.some((p) => p.file_id === input.file_id && p.role === (input.role ?? null))) return { ok: true, repeated: true };
    list.push({ id: `link-${key}-${list.length + 1}`, file_id: input.file_id, name: input.file_id.replace(/^qa-file-/, ''), mime_type: 'application/pdf',
      role: input.role ?? null, added_at: new Date().toISOString(), added_by: { id: ME, name: isArNow() ? 'مدير الأملاك' : 'Property manager' } });
    return { ok: true, id: 'new' };
  },
};

// ---------------------------------------------------------------- Ejar details and papers (in memory)
const identityOn = params.get('identity') !== '0';
// Built at runtime, as src/lib/ejar/ejar.test.ts does: no account-like number in the repository.
const QA_IBAN = 'SA' + '0'.repeat(18) + '7519';
const detailsManage = params.get('manage') !== '0';
const isArNow = () => useAppStore.getState().language === 'ar';
const qaBuildings: Record<string, EjarBuildingRead> = {
  b1: { id: 'b1', ejar_property_number: null, na_building_number: '7421', na_postal_code: null, na_additional_number: null, na_street: 'طريق الملك فهد',
    ejar_region_id: null, ejar_city_id: null, ejar_district_id: null, ejar_property_type: 'tower', ejar_property_usage: null, ejar_facilities: {},
    deed_type: 'paper_title_deed', deed_number: '310112004455', deed_issue_date_hijri: null, deed_issue_place: null, on_ejar: false, version: 1, can: { manage: detailsManage } },
};
const qaUnits: Record<string, EjarUnitRead> = Object.fromEntries(UNITS.map((u) => [u.id, {
  id: u.id, ejar_unit_type: u.id === 'u2' ? 'apartment' : null, ejar_unit_usage: u.id === 'u2' ? 'residential_families' : null, rooms: u.id === 'u2' ? 3 : null,
  ejar_amenities: {}, on_ejar: false, version: 1, can: { manage: detailsManage } } as EjarUnitRead]));
const qaParties: Record<string, EjarPartyRead> = {
  pa: { id: 'pa', birth_date: identityOn ? '1405-02-11' : null, birth_date_type: identityOn ? 'hijri' : null, has_birth_date: true, org_registration_date: null,
    verified_on_ejar: false, version: 1, can: { manage: detailsManage, identity: identityOn },
    ibans: [{ id: 'iban-1', iban_number: identityOn ? QA_IBAN : 'SA••••7519', alias_name: 'مالك أ', bank_name: 'مصرف الراجحي', on_ejar: false }] },
  pt: { id: 'pt', birth_date: null, birth_date_type: null, has_birth_date: false, org_registration_date: null, verified_on_ejar: false, version: 1,
    can: { manage: detailsManage, identity: identityOn }, ibans: [] },
  pc: { id: 'pc', birth_date: null, birth_date_type: null, has_birth_date: false, org_registration_date: '2015-03-01', verified_on_ejar: false, version: 1,
    can: { manage: detailsManage, identity: identityOn }, ibans: [] },
};
const qaPapers: Record<string, RecordPaper[]> = {
  'lease:l2': [{ id: 'link-l2', file_id: 'qa-file-signed-lease-L-003.pdf', name: 'signed-lease-L-003.pdf', mime_type: 'application/pdf', role: null,
    added_at: new Date(Date.now() - 86400000 * 3).toISOString(), added_by: { id: ME, name: 'مدير الأملاك' } }],
  // &places=1: a picture on the owner, so an old paper link opens over Settings without pdf.js (the sample file is an SVG).
  ...(places ? { 'party:pa': [{ id: 'link-pa', file_id: 'qa-file-owner-id.svg', name: 'owner-id.svg', mime_type: 'image/svg+xml', role: null,
    added_at: new Date(Date.now() - 86400000 * 2).toISOString(), added_by: { id: ME, name: 'مدير الأملاك' } }] } : {}),
};
const ROW_LABEL: Record<PaperEntity, (id: string) => string | null> = {
  unit: (id) => UNITS.find((u) => u.id === id)?.label ?? null, building: (id) => (id ? 'برج النخيل' : null), lease: (id) => String(LEASES.find((l) => l.id === id)?.number ?? '') || null,
  party: (id) => (id === 'pc' ? 'Cool Air Co' : id === 'pt' ? 'مستأجر ت' : 'مالك أ'),
};
// Papers lists every attachment above, as app_pm_papers would for a reader who sees every row.
const SAMPLE_IMAGE = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#F8F5E9"/><text x="300" y="210" font-size="28" text-anchor="middle" fill="#302820">Synthetic paper</text></svg>')}`;
const papersQa: PmPapersApi = {
  read: async () => Object.entries(qaPapers).flatMap(([key, list]) => list.map((p): PmPaper => {
    const [entity, id] = key.split(':') as [PaperEntity, string];
    return { file_id: p.file_id, name: p.name, mime_type: p.mime_type ?? 'application/pdf', kind: 'document', document_type: null, reach: 'staff',
      entity, entity_id: id, role: 'document', added_at: p.added_at, label: ROW_LABEL[entity](id) };
  })).sort((a, b) => b.added_at.localeCompare(a.added_at)),
  view: async (id) => ({ url: SAMPLE_IMAGE, original_name: id, mime_type: 'image/svg+xml' }),
  download: async () => ({ url: SAMPLE_IMAGE }),
};


// The owner page (lease/OwnerPage) of «مالك أ»: one unit and its agreement. The other lease-page reads are not in this preview.
const notHere = async (): Promise<Row> => { throw new Error('Not in this preview'); };
const leasePagesQa: LeasePagesApi = {
  ownerPage: async (party) => ({ id: party, name: 'مالك أ', roles: ['owner'],
    units: [{ ownership_id: 'o1', pm_unit_id: 'u1', unit: 'Apartment 12', building: { id: 'b1', name: 'برج النرجس', name_en: 'Narjis Tower', number: 'B1' }, share: 100, since: '2026-01-01', until: null, occupancy: 'occupied', lease_state: 'ended' }],
    agreements: [{ id: 'a1', number: 'MA-001', status: 'active', starts_on: '2026-01-01', ends_on: null, terms: { fee_basis: 'percent_of_collected', fee_percent: 7, fee_fixed: null, repair_limit: 1500, reserve_amount: 0, effective_from: '2026-01-01' } }],
    position: null, payouts: null, can: { properties: true, agreements: true, money: false, settle: false } }),
  schedule: notHere, tenantPage: notHere, requestPrefill: notHere, requestFromUnit: notHere, createOptions: notHere, createLease: notHere,
  // Settings → Rent rule (pm-lease, migration 20261208620000): the default rule; a save answers with what was chosen.
  rentCeilingRule: async () => ({ mode: 'warn', scope: 'riyadh', can_change: true }), saveRentCeiling: async (payload) => ({ ok: true, mode: payload.mode, scope: payload.scope }),
  leaseRentCeiling: async () => ({ mode: 'warn', scope: 'riyadh', applies: false }),
};

const routes = <Routes>
  <Route path="/property-management/:section" element={<PropertyWorkspace />} />
  <Route path="/property-management" element={<PropertyWorkspace />} />
  <Route path="/property-portal" element={<PortalPage />} />
</Routes>;

function Preview() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const [rent, setRent] = useState(rentOn);
  const [k, setK] = useState(0);
  const start = params.get('section') === 'portal' ? '/property-portal' : `/property-management/${params.get('section') ?? 'today'}`;
  return <div dir={isAr ? 'rtl' : 'ltr'} className="p-3">
    {/* At a real address (&at=) the page is the app alone: the language comes from &lang, the switches from the address. */}
    {!at && <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-charcoal/60">
      <span>Disposable local QA · synthetic data · no backend</span>
      <button className="app-secondary" onClick={() => useAppStore.setState({ language: isAr ? 'en' : 'ar' } as never)}>{isAr ? 'English' : 'العربية'}</button>
      <label className="flex items-center gap-1"><input type="checkbox" checked={rent} onChange={(e) => { rentOn = e.target.checked; setRent(e.target.checked); setK((x) => x + 1); }} />rent on</label>
    </div>}
    <PmApiContext.Provider value={api}><EjarApiContext.Provider value={ejarQa}><PmPapersContext.Provider value={papersQa}><LeasePagesApiContext.Provider value={leasePagesQa}>
      {at ? <BrowserRouter><div key={k}>{routes}</div></BrowserRouter> : <MemoryRouter initialEntries={[start]}><div key={k}>{routes}</div></MemoryRouter>}
    </LeasePagesApiContext.Provider></PmPapersContext.Provider></EjarApiContext.Provider></PmApiContext.Provider>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
