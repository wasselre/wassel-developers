/**
 * Disposable local QA (dev only) for the lease, tenant and owner pages and the lease from a vacant unit (prototype 3):
 * synthetic data, no backend. The rules themselves are checked on the real migrations in
 * scripts/test-pm-lease-pages-database.mjs; scripts/product/rendered/pm-lease.mjs drives this page.
 *
 * ?view=lease&id=la|ld|lp|lm (active, draft, approved; lm: terminated and moved out, its move-out inspection still to do)
 * Move-out in one task («تسليم الوحدة» on the lease): &fail=moveout|moveout_options, &lost=1 drops the first save's reply
 * Move-in in one task («استلام الوحدة»): id=le (approved, Ejar typed), lp (approved, no Ejar), lt (approved, starts in 45 days);
 *   &occupied=1 (lease L-SYN-1's tenant still in the unit, its lease one tap away), &occupied=hidden (the same, a lease this person
 *   may not open: no id), &continues=1 (the same tenant's earlier lease continued, a renewal), &ejar=late (the task reads no
 *   Ejar number until it is typed from the task), &due=1 (rent and deposit unpaid), &fail=movein|movein_options, &lost=1   ?view=person&id=pt|po|pb   ?view=vacant&unit=u2|u3|zz (zz: unknown unit, empty: no unit)
 * Renew in one task («تجديد العقد» on the lease, id=la): &renew=renewed|later|too_late, &refuse=rent_above_ceiling, &fail=renew|renew_options, &lost=1
 * ?view=create[&unit=u2|u3] (one-task lease creation; &refuse=no_lease_authority makes approval refused; &lost=1 drops the first reply)
 * &lang=en  &fail=lease|schedule|tenant|owner|prefill|send|options|create  &slow=schedule|tenant|owner|prefill  &deny=<key>,<key>
 * &empty=1 (a tenant with no leases, an owner with no units)  &rent=0 (rent switched off)
 * &ceiling=warn|refuse (the unit's last lease rent is its rent ceiling; &city=unknown: its building has no city)  ?view=ceiling (Settings → Rent rule; &rule=refuse|off, &stale=1, &fail=rule|rule_save)
 */
import {createRoot} from 'react-dom/client';
import {useEffect} from 'react';
import {MemoryRouter,useLocation} from 'react-router-dom';
import {useAppStore} from '@/stores/appStore';
import {useAccessStore} from '@/lib/access/useAccess';
import type {GrantScope, MyAccess} from '@/lib/access/types';
import {PmApiContext, type PmApi, type Row} from '@/lib/propertyManagement/api';
import {EjarApiContext, type EjarApi, type LeaseReadiness, type ReadinessItem} from '@/lib/propertyManagement/ejar';
import {PmPapersContext, type PmPapersApi} from '@/pages/PropertyManagement/papersDesign';
import {TaskPageBoundary} from '@/components/ui/standard/TaskPageHost';
import {LeaseRecord} from '@/pages/PropertyManagement/LeaseRecord';
import LeasingPage from '@/pages/PropertyManagement/LeasingPage';
import PeoplePage from '@/pages/PropertyManagement/PeoplePage';
import {VacantLeaseTask} from '@/pages/PropertyManagement/lease/VacantLeaseTask';
import {CreateLeaseTask} from '@/pages/PropertyManagement/lease/CreateLeaseTask';
import {LeasePagesApiContext, type LeasePagesApi} from '@/pages/PropertyManagement/lease/leasePagesApi';
import {RentCeilingSetting} from '@/pages/PropertyManagement/lease/RentCeilingSetting';
import {addDays, toDateValue} from '@/components/ui/standard/dates';
import {AppShellFrame} from './screens/property/appShell';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import '@/pages/PropertyManagement/standardPm.css';

const params = new URLSearchParams(window.location.search);
const view = params.get('view') ?? 'lease';
const fail = new Set((params.get('fail') ?? '').split(',').filter(Boolean));
const slow = new Set((params.get('slow') ?? '').split(',').filter(Boolean));
const deny = new Set((params.get('deny') ?? '').split(',').filter(Boolean));
const empty = params.get('empty') === '1';
const rentOn = params.get('rent') !== '0';
const ceilingMode = params.get('ceiling');
/** The rent rule the lease forms read with each unit (app_private.pm_rent_ceiling): the unit's last lease rent, in a Riyadh unit. */
const cityUnknown = params.get('city') === 'unknown';
const ceilingFor = (last: unknown) => ceilingMode && last != null ? { mode: ceilingMode, scope: 'riyadh', from: '2025-09-25', applies: true,
  refuses: ceilingMode === 'refuse' && !cityUnknown, city_unknown: cityUnknown, ceiling: last, amendment: false } : null;
const rule: Row = { mode: params.get('rule') ?? 'warn', scope: 'riyadh' };
let staleOnce = params.get('stale') === '1';
const ME = 'qa-user';
const TODAY = '2026-12-06';
/** The day the let unit 105 is free (its lease ends the day before, within the 90-day window). */
const FREE_FROM = '2027-01-16';
const day = (n: number) => new Date(Date.parse(TODAY + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
/** Days from the real today in Riyadh: the lease page decides «too early» against it, as the database does with pm_today(). */
const realDay = (n: number) => addDays(toDateValue(new Date()), n);
const calls: { name: string; args: unknown[] }[] = [];
(window as unknown as { pmLeaseCalls: typeof calls }).pmLeaseCalls = calls;
const wait = <T,>(name: string, value: () => T): Promise<T> => {
  calls.push({ name, args: [] });
  if (slow.has(name)) return new Promise(() => undefined);
  if (fail.has(name)) return Promise.reject(new Error('SYNTHETIC network failure'));
  return new Promise((resolve, reject) => setTimeout(() => { try { resolve(value()); } catch (error) { reject(error); } }, 60));
};

const KEYS = ['pm.today.view', 'pm.properties.view', 'pm.parties.view', 'pm.parties.manage', 'pm.agreements.view', 'pm.leasing.view', 'pm.leasing.manage',
  'pm.leases.approve', 'pm.ejar.record', 'pm.inspections.manage', 'pm.rent.view', 'pm.rent.record', 'pm.rent.verify', 'pm.finance.view', 'pm.finance.settle',
  'pm.history.view', 'pm.papers.view', 'pm.leases.schedule_view', 'pm.parties.tenant_page', 'pm.parties.owner_page', 'pm.leasing.request_from_unit', 'pm.leasing.create_lease', 'pm.settings.rent_ceiling', 'pm.maintenance.manage', 'pm.leases.renew',
  // «تجهيز العقد لإيجار» only with ?ejar=ready, so the other checks see the «إيجار» card as before.
  ...(params.get('ejar') === 'ready' ? ['pm.ejar.readiness'] : [])].filter((k) => !deny.has(k));
useAccessStore.setState({ me: { user_id: ME, is_owner: false, kinds: [], model_grants: [], workspaces: [{ id: 'pmw', kind: 'property', name_en: 'Property management',
  name_ar: 'إدارة الأملاك', member: true, can_configure: true, permissions: Object.fromEntries(KEYS.map((k) => [k, 'all' as GrantScope])) }] } as MyAccess, status: 'ready', error: '' });
useAppStore.setState({ initialized: true, currentUserId: ME, language: params.get('lang') === 'en' ? 'en' : 'ar',
  users: [{ id: ME, name_ar: 'مدير الأملاك (تجربة)', name_en: 'Property manager (QA)', profile_id: 'qa', is_active: true }],
  profiles: [{ id: 'qa', name: 'QA', is_admin: false, permissions: {} }] } as never);

const can = { manage: KEYS.includes('pm.leasing.manage'), approve: KEYS.includes('pm.leases.approve'), ejar: KEYS.includes('pm.ejar.record'), inspect: KEYS.includes('pm.inspections.manage') };
const tenants = [{ id: 'pt', name: 'مستأجر تجريبي SYNTHETIC', role: 'tenant', phone: '0500000101' }];
const version = (status: string, n = 1): Row => ({ id: 'v' + n, version_no: n, status, starts_on: day(-35), ends_on: day(330), annual_rent: 96000, payment_cycle: 'monthly',
  deposit: 5000, service_charge: 0, vat_percent: 0, created_by: ME });
const LEASES = {
  la: { id: 'la', number: 'L-SYN-1', status: 'active', pm_unit_id: 'u1', unit: 'برج تجريبي · 101', starts_on: day(-35), ends_on: day(330), tenants,
    current: version('approved'), versions: [version('approved')], ejar: { number: 'EJ-SYN-77', source: 'typed', entered_by: { id: ME, name: 'QA' }, entered_at: day(-36) },
    moved_in_at: day(-34), inspections: [{ id: 'i1', kind: 'move_in', status: 'completed', started_at: day(-35) }], unit_states: { occupancy: 'occupied', keys_with: 'tenant', readiness: 'inspection_required', marketing: 'withdrawn' }, can },
  ld: { id: 'ld', number: 'L-SYN-2', status: 'draft', pm_unit_id: 'u2', unit: 'برج تجريبي · 102', tenants, current: null, versions: [version('draft')], inspections: [],
    unit_states: { occupancy: 'vacant', keys_with: 'office', readiness: 'ready', marketing: 'published' }, can },
  // A lease sent for approval: the waiting reason is a full sentence (RV-QC-01).
  lw: { id: 'lw', number: 'L-SYN-4', status: 'draft', pm_unit_id: 'u2', unit: 'برج تجريبي · 102', tenants, current: null, versions: [version('submitted')], inspections: [],
    unit_states: { occupancy: 'vacant', keys_with: 'office', readiness: 'ready', marketing: 'published' }, can },
  lp: { id: 'lp', number: 'L-SYN-3', status: 'approved', pm_unit_id: 'u2', unit: 'برج تجريبي · 102', tenants, current: version('approved'), versions: [version('approved')], inspections: [],
    unit_states: { occupancy: 'vacant', keys_with: 'office', readiness: 'ready', marketing: 'published' }, can },
  // Terminated and moved out, the move-out inspection and the deposit still to do (the resumed move-out).
  lm: { id: 'lm', number: 'L-SYN-5', status: 'terminated', pm_unit_id: 'u6', unit: 'برج تجريبي · 106', starts_on: day(-200), ends_on: day(165), ended_on: day(-3), end_reason: 'SYNTHETIC early end',
    moved_out_at: day(-2) + 'T10:00:00Z', keys_returned: true, moved_in_at: day(-199), tenants, current: version('approved'), versions: [version('approved')], ejar: null,
    inspections: [{ id: 'i5', kind: 'move_in', status: 'completed', started_at: day(-200) }], unit_states: { occupancy: 'vacant', keys_with: 'office', readiness: 'inspection_required', marketing: 'withdrawn' }, can },
  // Approved with its Ejar number, starting in 3 days, nobody moved in: «استلام الوحدة» does the whole move-in.
  le: { id: 'le', number: 'L-SYN-7', status: 'approved', pm_unit_id: 'u7', unit: 'برج تجريبي · 107', starts_on: day(3), ends_on: day(368), tenants,
    current: version('approved'), versions: [version('approved')], ejar: { number: 'EJ-SYN-88', source: 'typed', entered_by: { id: ME, name: 'QA' }, entered_at: day(-1) },
    inspections: [], unit_states: { occupancy: 'vacant', keys_with: 'office', readiness: 'ready', marketing: 'withdrawn' }, can },
  // Approved with its Ejar number, but it starts in 45 days (too early to receive).
  lt: { id: 'lt', number: 'L-SYN-8', status: 'approved', pm_unit_id: 'u8', unit: 'برج تجريبي · 108', starts_on: realDay(45), ends_on: realDay(410), tenants,
    current: version('approved'), versions: [version('approved')], ejar: { number: 'EJ-SYN-89', source: 'typed', entered_by: { id: ME, name: 'QA' }, entered_at: day(-1) },
    inspections: [], unit_states: { occupancy: 'vacant', keys_with: 'office', readiness: 'ready', marketing: 'withdrawn' }, can },
  // Cancelled before it started (20261208670000): its unpaid due cancelled, its paid one waiting for refund review.
  lx: { id: 'lx', number: 'L-SYN-6', status: 'cancelled', pm_unit_id: 'u2', unit: 'برج تجريبي · 102', starts_on: day(5), ends_on: day(370), end_reason: 'SYNTHETIC cancelled',
    tenants, current: version('approved'), versions: [version('approved')], ejar: null, inspections: [], unit_states: { occupancy: 'vacant', keys_with: 'office', readiness: 'ready', marketing: 'withdrawn' }, can },
} satisfies Record<string, Row>;
const cancelledDues: Row[] = [
  { id: 'dx1', kind: 'rent', period_from: day(5), period_to: day(34), due_on: day(5), amount: 8000, allocated: 2000, left: 0, posted: false, cancelled: false, refund_review_at: TODAY + 'T09:00:00Z', refund_decision: null, refund_decided_at: null },
  { id: 'dx2', kind: 'rent', period_from: day(35), period_to: day(64), due_on: day(35), amount: 8000, allocated: 0, left: 8000, posted: false, cancelled: true, cancel_reason: 'Lease cancelled' },
];
const dues = Array.from({ length: 12 }, (_, i) => {
  const due = day(-35 + i * 30), amount = 8000, paid = i < 1 ? 8000 : i === 1 ? 3000 : 0;
  return { id: 'd' + i, kind: 'rent', period_from: due, period_to: day(-36 + (i + 1) * 30), due_on: due, amount, allocated: paid, left: amount - paid, posted: true, cancelled: false };
});
const receipts: Row[] = [
  { id: 'r1', amount: 8000, received_on: day(-34), method: 'bank_transfer', status: 'verified', reference: 'SYN-1' },
  { id: 'r2', amount: 3000, received_on: day(-3), method: 'cash', status: 'pending', reference: 'SYN-2' },
];
const register = (): Row => {
  if (!rentOn) throw new Error('rent_off: Rent is not switched on');
  return { leases: [{ id: 'la', number: 'L-SYN-1', status: 'active', unit: LEASES.la.unit, tenant: tenants[0]?.name, has_schedule: true,
    balance: { due_now: 13000, overdue: 13000, credit: 0, pending_receipts: 3000 } }], dues, receipts: [...receipts], promises: [], disputes: [],
    can: { record: KEYS.includes('pm.rent.record'), verify: KEYS.includes('pm.rent.verify') } };
};
// ?view=leasing (UI-PL-5): the Leasing page itself opens L-SYN-1, which was renewed by L-SYN-10; opening one lease from the
// other changes the lease shown, and Close goes back to the lease it was opened from, then to the list.
if (view === 'leasing') {
  Object.assign(LEASES.la, { renewal: { id: 'lr', number: 'L-SYN-10' } });
  (LEASES as Record<string, Row>).lr = { ...structuredClone(LEASES.lp), id: 'lr', number: 'L-SYN-10', pm_unit_id: 'u1', unit: 'برج تجريبي · 101', starts_on: day(331), ends_on: day(695),
    ejar: { number: 'EJ-SYN-78', source: 'typed', entered_by: { id: ME, name: 'QA' }, entered_at: day(-1) }, renewal_of: { id: 'la', number: 'L-SYN-1' } };
}

const PEOPLE = {
  pt: { id: 'pt', name: 'مستأجر تجريبي SYNTHETIC', name_ar: 'مستأجر تجريبي', name_en: 'SYNTHETIC tenant', phone: '0500000101', roles: ['tenant'], ownership: [], kind: 'person', can: { manage: true } },
  po: { id: 'po', name: 'مالك تجريبي SYNTHETIC', name_ar: 'مالك تجريبي', name_en: 'SYNTHETIC owner', phone: '0500000102', roles: ['owner'], ownership: [], kind: 'person', can: { manage: true } },
  pb: { id: 'pb', name: 'مالك ومستأجر SYNTHETIC', name_ar: 'مالك ومستأجر', name_en: 'SYNTHETIC owner and tenant', phone: '0500000103', roles: ['owner', 'tenant'], ownership: [], kind: 'person', can: { manage: true } },
} satisfies Record<string, Row>;
const building = { id: 'b1', name: 'برج تجريبي', name_en: 'SYNTHETIC Tower' };

const pmApi = new Proxy({} as PmApi, { get: (_target, name: string) => {
  const known: Partial<Record<string, (...args: never[]) => Promise<unknown>>> = {
    lease: (id: string) => wait('lease', () => { const l = (LEASES as Record<string, Row | undefined>)[id]; if (!l) throw new Error('lease_not_found'); return structuredClone(l); }),
    leasing: () => wait('leasing', () => ({ leases: (Object.values(LEASES) as Row[]).filter((l) => ['la', 'lr'].includes(String(l.id))).map((l) => ({ id: l.id, number: l.number, status: l.status, unit: l.unit, ends_on: l.ends_on, tenants })),
      enquiries: [], viewings: [], applications: [], can: { manage: true } })),
    history: () => wait('history', () => [{ id: 'h1', action: 'lease_started', at: day(-35) + 'T09:00:00Z', actor: { id: ME, name: 'QA' }, reason: null }]),
    party: (id: string) => wait('party', () => structuredClone((PEOPLE as Record<string, Row | undefined>)[id] ?? null)),
    parties: (filters: Row) => wait('parties', () => { const q = String(filters?.q ?? '').toLowerCase(); const list = (Object.values(PEOPLE) as Row[]).filter((p) => !q || String(p.name).toLowerCase().includes(q) || String(p.name_en).toLowerCase().includes(q)); return { total: list.length, parties: structuredClone(list), can: { manage: true } }; }),
    portfolio: (filters: Row) => wait('portfolio', () => { const q = String(filters?.q ?? '').toLowerCase(); const units = [{ id: 'u2', label: 'برج تجريبي · 102', building, occupancy: 'vacant' }].filter((u) => !q || u.label.toLowerCase().includes(q) || '102'.includes(q) || 'synthetic'.includes(q)); return { total: units.length, units, counts: { total: units.length }, buildings: [building], can: {} }; }),
    rent: () => wait('rent', register),
    // Typing the Ejar number (LeaseDecision's ejar_record), so «استلام الوحدة» can open again after it (UI-MI-4).
    leasingAction: (kind: string, payload: Row) => { calls.push({ name: 'leasingAction', args: [kind, payload] }); return wait('ejar_save', () => {
      const l = (LEASES as Record<string, Row | undefined>)[String(payload.lease_id)];
      if (!l || kind !== 'ejar_record') throw new Error('SYNTHETIC: not in this preview (leasingAction ' + kind + ')');
      Object.assign(l, { ejar: { number: String(payload.ejar_number).trim().toUpperCase(), source: 'typed', entered_by: { id: ME, name: 'QA' }, entered_at: new Date().toISOString() } });
      ejarLate = false;
      return { ok: true }; }); },
    partyAction: (action: string, payload: Row) => { calls.push({ name: 'partyAction', args: [action, payload] }); return wait('partyAction', () => { const id = 'p-new-' + Object.keys(PEOPLE).length; (PEOPLE as Record<string, Row>)[id] = { id, name: payload.name_ar ?? payload.name_en, name_en: payload.name_en ?? '', roles: [], phone: null }; return { id }; }); },
    upload: (file: File) => { calls.push({ name: 'upload', args: [file.name] }); return wait('upload', () => 'file-syn-' + calls.filter((c) => c.name === 'upload').length); },
    rentAction: (kind: string, payload: Row) => { calls.push({ name: 'rentAction', args: [kind, payload] }); return wait('rentAction', () => { const id = 'r' + (receipts.length + 1); receipts.unshift({ id, amount: Number(payload.amount), received_on: payload.received_on, method: payload.method, status: 'pending', reference: payload.reference ?? null }); return { id }; }); },
  };
  return known[name] ?? (() => Promise.reject(new Error('SYNTHETIC: not in this preview (' + name + ')')));
} });
/** «تجهيز العقد لإيجار» on lease lp (?ejar=ready): building b1, unit u2, owner po and tenant pt lack Ejar details; a save takes what it fixes away. */
const ejarState = { building: false, unit: false, iban: false, birth: false };
const ejarItems = (): ReadinessItem[] => [
  { area: 'office', code: 'office_not_linked', level: 'error', entity: 'office', entity_id: null },
  ...(ejarState.building ? [] : [{ area: 'property', code: 'property_number_missing', level: 'error', entity: 'building', entity_id: 'b1' } as ReadinessItem]),
  ...(ejarState.unit ? [] : [{ area: 'unit', code: 'unit_type_missing', level: 'error', entity: 'unit', entity_id: 'u2' } as ReadinessItem]),
  ...(ejarState.iban ? [] : [{ area: 'owner', code: 'iban_missing', level: 'error', entity: 'unit', entity_id: 'u2' } as ReadinessItem]),
  ...(ejarState.birth ? [] : [{ area: 'tenant', code: 'birth_date_missing', level: 'warning', entity: 'party', entity_id: 'pt' } as ReadinessItem]),
];
const ejarReadiness = (): LeaseReadiness => {
  const items = ejarItems();
  return { lease_id: 'lp', ready: !items.some((i) => i.level === 'error'), errors: items.filter((i) => i.level === 'error').length, warnings: items.filter((i) => i.level === 'warning').length,
    items, derived: { contract_type: 'residential', billing_type: 'monthly', contract_start_date: null, contract_end_date: null, annual_rent: 96000 }, checked_at: 'syn-' + calls.length };
};
const ejarFake: Partial<EjarApi> = {
  readiness: () => wait('ejar_readiness', ejarReadiness),
  ready: () => wait('ejar_ready', () => ({ readiness: ejarReadiness(), lease: { id: 'lp', number: 'L-SYN-3', status: 'approved', ejar_number: null },
    unit: { id: 'u2', label: 'برج تجريبي · 102', building_id: 'b1' }, owners: [{ id: 'po', name: 'مالك تجريبي SYNTHETIC', kind: 'person' }],
    tenants: [{ id: 'pt', name: tenants[0]!.name, kind: 'person', role: 'tenant' }],
    can: { properties: !deny.has('pm.properties.manage'), parties: true, identity: !deny.has('pm.parties.identity'), ownership: true, office: false, record: true },
    holders: { properties: [{ id: 'h1', name: 'مدير المكتب (تجربة)', name_en: 'Office manager (QA)' }], parties: [],
      identity: [{ id: 'h2', name: 'المحاسب (تجربة)', name_en: 'Accountant (QA)' }] } })),
  details: ((entity: string, id: string) => wait('ejar_details', () => entity === 'building'
    ? { id, version: 1, ejar_facilities: {}, on_ejar: false, can: { manage: true } }
    : entity === 'unit' ? { id, version: 1, ejar_amenities: {}, on_ejar: false, can: { manage: true } }
      : { id, version: 1, has_birth_date: false, verified_on_ejar: false, ibans: [], can: { manage: true, identity: !deny.has('pm.parties.identity') } })) as EjarApi['details'],
  readySave: (payload) => { calls.push({ name: 'ejarReadySave', args: [payload] }); return wait('ejar_ready_save', () => {
    if (payload.building) ejarState.building = true;
    if (payload.unit) ejarState.unit = true;
    if (payload.ibans?.length) ejarState.iban = true;
    if (payload.parties?.some((p) => p.birth_date)) ejarState.birth = true;
    return ejarReadiness();
  }); },
};
const ejarApi = new Proxy({} as EjarApi, { get: (_t, name: string) => name === 'papers' ? async () => ({ papers: [], can: { attach: false } })
  : params.get('ejar') === 'ready' && name in ejarFake ? ejarFake[name as keyof EjarApi] : () => Promise.reject(new Error('SYNTHETIC: not in this preview')) });
const papersApi: PmPapersApi = { read: async () => [], view: async () => ({ url: '', original_name: '', mime_type: 'text/plain' }), download: async () => ({ url: '' }) };
const sentRequests: { id: string; party_id: string }[] = [];
const created: Row[] = [];
const refuse = params.get('refuse') ?? '';
let lostOnce = params.get('lost') === '1';
const UNITS: Row[] = [
  { id: 'u2', label: 'برج تجريبي · 102', building_id: 'b1', available: true, last_rent: 90000, last_cycle: 'quarterly' },
  { id: 'u4', label: 'برج تجريبي · 104', building_id: 'b1', available: true, last_rent: null, last_cycle: null },
  { id: 'u3', label: 'برج تجريبي · 103', building_id: 'b1', available: false, last_rent: null, last_cycle: null },
  { id: 'u9', label: 'فيلا تجريبية 9', building_id: null, available: true, asking_rent: 130000, last_rent: 120000, last_cycle: 'semiannual' },
  // Let now; its lease ends within the next-tenant window, so the next lease may start the day it is free.
  { id: 'u5', label: 'برج تجريبي · 105', building_id: 'b1', available: false, free_from: FREE_FROM, last_rent: 84000, last_cycle: 'monthly' },
];
const freeUnit = (u: Row) => u.available && !created.some((l) => l.pm_unit_id === u.id);
const freeing = (u: Row) => !u.available && !!u.free_from && !created.some((l) => l.pm_unit_id === u.id);
const offered = (u: Row) => freeUnit(u) || freeing(u);
const unitOption = (u: Row) => ({ id: u.id, label: u.label, building_id: u.building_id ?? null, free_from: freeing(u) ? u.free_from : null });
const createOptions: LeasePagesApi['createOptions'] = ({ building: inBuilding, unit, unbuilt }) => wait('options', () => {
  const pick = unit ? UNITS.find((u) => u.id === unit) : undefined;
  if (unit && !pick) throw new Error('unit_not_found: This unit is not available');
  const inB = UNITS.filter((u) => u.building_id === 'b1');
  return { buildings: [{ ...building, district: 'SYNTHETIC', units: inB.length, available: inB.filter(freeUnit).length, soon: inB.filter(freeing).length }, { id: 'b2', name: 'مبنى ممتلئ', name_en: 'SYNTHETIC Full block', district: null, units: 2, available: 0, soon: 0 }],
    next_tenant_days: 90,
    unbuilt: UNITS.filter((u) => !u.building_id && freeUnit(u)).length,
    units: inBuilding ? UNITS.filter((u) => u.building_id === inBuilding && offered(u)).map(unitOption) : unbuilt || (unit && !pick?.building_id) ? UNITS.filter((u) => !u.building_id && offered(u)).map(unitOption) : [],
    unit: pick ? { ...pick, rent_ceiling: ceilingFor(pick.last_rent), available: offered(pick), free_from: freeing(pick) ? pick.free_from : null, occupancy: pick.available ? 'vacant' : 'occupied', lease_state: pick.free_from ? 'active' : 'none', building: pick.building_id ? building.name : null, building_en: pick.building_id ? building.name_en : null,
      my_latest_lease: [...created].reverse().find((l) => l.pm_unit_id === pick.id) ?? null } : null,
    can: { approve: KEYS.includes('pm.leases.approve'), ejar: KEYS.includes('pm.ejar.record'), add_person: KEYS.includes('pm.parties.manage') } };
});
const createLease: LeasePagesApi['createLease'] = (payload) => { calls.push({ name: 'createLease', args: [payload] }); return wait('create', () => {
  const u = UNITS.find((x) => x.id === payload.pm_unit_id);
  if (!u || !offered(u)) throw new Error(u && created.some((l) => l.pm_unit_id === u.id) ? 'unit_has_draft: This unit already has a lease being prepared' : 'unit_in_use: This unit has a lease');
  if (freeing(u) && String(payload.starts_on) < String(u.free_from)) throw new Error(`starts_before_free: The new lease must start on or after ${u.free_from}, the day the unit is free`);
  const approved = KEYS.includes('pm.leases.approve') && !refuse;
  const lease = { id: 'new-' + (created.length + 1), number: payload.number || 'L-2026-' + String(created.length + 1).padStart(4, '0'), status: approved ? 'approved' : 'draft', pm_unit_id: u.id, party_id: String(payload.party_id) };
  created.push(lease);
  if (lostOnce) { lostOnce = false; throw new Error('SYNTHETIC reply lost'); }
  return { ok: true, id: lease.id, number: lease.number, status: approved ? 'approved' : 'submitted', not_approved: approved || !KEYS.includes('pm.leases.approve') ? null : refuse, ejar_recorded: approved && !!payload.ejar_number };
}); };
// Move-out in one task (migration 20261208660000): the checklist, the deposit held and the one save, applied to LEASES so the
// lease page reads the result when the task returns to it.
const CHECKLIST = [
  { key: 'doors', label_ar: 'الأبواب والأقفال', label_en: 'Doors and locks' },
  { key: 'kitchen', label_ar: 'المطبخ', label_en: 'Kitchen', photo_required: true },
  { key: 'meter', label_ar: 'عداد الكهرباء', label_en: 'Electricity meter', reading: true },
];
const HELD = 5000;
const moveOutDone: Record<string, Row> = {};
// The database's today: the browser's Riyadh day (the fixed TODAY above dates the synthetic leases only).
const riyadhNow = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const moveOutOptions = (id: string) => wait('moveout_options', () => {
  const l = (LEASES as Record<string, Row | undefined>)[id];
  if (!l) throw new Error('lease_not_found: This lease is not available');
  const out = ((l.inspections ?? []) as Row[]).find((i) => i.kind === 'move_out' && i.status !== 'cancelled');
  const sees = rentOn && KEYS.includes('pm.rent.view');
  return { lease: { id: l.id, number: l.number, status: l.status, pm_unit_id: l.pm_unit_id, unit: l.unit, starts_on: l.starts_on, ends_on: l.ends_on,
      ended_on: l.ended_on ?? null, end_reason: l.end_reason ?? null, moved_in_at: l.moved_in_at ?? null, moved_out_at: l.moved_out_at ?? null, keys_returned: !!l.keys_returned },
    inspection: out ? { id: out.id, status: out.status, items: CHECKLIST, results: {}, keys_count: null, notes: null, outcome: out.outcome ?? null, photos: [] } : null,
    items: CHECKLIST, template_missing: false,
    deposit: { money_on: rentOn, held: sees ? HELD : null, settlement: (l.settlement as Row | undefined) ?? null },
    can: { end: KEYS.includes('pm.leases.approve'), keys: KEYS.includes('pm.leasing.manage'), inspect: KEYS.includes('pm.inspections.manage'), deposit: sees && KEYS.includes('pm.rent.record'),
      repair: KEYS.includes('pm.maintenance.manage') } };
});
const moveOut = (payload: Row) => { calls.push({ name: 'moveOut', args: [payload] }); return wait('moveout', () => {
  const key = String(payload.request_key ?? '');
  if (!key) throw new Error('request_key: The save has no key; open the task again');
  if (moveOutDone[key]) return { ...moveOutDone[key], repeated: true };
  const l = (LEASES as Record<string, Row | undefined>)[String(payload.lease_id)];
  if (!l) throw new Error('lease_not_found: This lease is not available');
  const end = payload.end as Row | undefined, keys = payload.keys as Row | undefined, ins = payload.inspection as Row | undefined, dep = payload.deposit as Row | undefined;
  if (!l.moved_in_at) throw new Error('not_moved_in: The tenant never moved in');
  // As the database (round 1): the steps run in order and the save stops, without error, at the first step whose part is
  // absent; `next` names it. Every check runs before any change, so a refusal changes nothing.
  const changes: (() => void)[] = [], refuse = (key: string) => { if (!KEYS.includes(key)) throw new Error('permission_required: ' + key); };
  let next: string | null = null, repairs: Record<string, string> = {}, kept = 0;
  run: {
    if (['approved', 'active'].includes(String(l.status))) {
      if (!end) { next = 'end'; break run; }
      refuse('pm.leases.approve');
      if (!String(end.reason ?? '').trim()) throw new Error('reason_required: Write the reason');
      if (String(end.ended_on) < String(l.starts_on) || String(end.ended_on) > riyadhNow()) throw new Error('end_day: The end day is from the lease start to today');
      changes.push(() => Object.assign(l, { status: end.kind === 'end' ? 'ended' : 'terminated', ended_on: end.ended_on, end_reason: end.reason }));
    }
    if (!l.moved_out_at) {
      if (!keys) { next = 'keys'; break run; }
      refuse('pm.leasing.manage');
      if (!keys.returned) throw new Error('keys_required: Record the move-out when the keys are back');
      changes.push(() => Object.assign(l, { moved_out_at: TODAY + 'T10:00:00Z', keys_returned: true, unit_states: { occupancy: 'vacant', keys_with: 'office', readiness: 'inspection_required', marketing: 'withdrawn' } }));
    }
    const done = ((l.inspections ?? []) as Row[]).some((i) => i.kind === 'move_out' && i.status === 'completed');
    if (!done) {
      if (!ins) { next = 'inspection'; break run; }
      refuse('pm.inspections.manage');
      const results = (ins.results ?? {}) as Record<string, Row>, photos = (ins.photos ?? []) as Row[], missing: string[] = [];
      for (const it of CHECKLIST) {
        const r = results[it.key], na = r?.condition === 'not_applicable';
        if (!r?.condition) missing.push('result:' + it.key);
        if (it.photo_required && !na && !photos.some((p) => p.item_key === it.key)) missing.push('photo:' + it.key);
        if (it.reading && !na && !String(r?.reading ?? '').trim()) missing.push('reading:' + it.key);
      }
      if (missing.length) throw new Error('inspection_incomplete: ' + missing.join(','));
      const asked = (ins.repairs ?? []) as Row[];
      if (asked.length) refuse('pm.maintenance.manage');
      repairs = Object.fromEntries(asked.map((r, n) => [String(r.item_key), 'rq-syn-' + (n + 1)]));
      changes.push(() => (l.inspections as Row[]).push({ id: 'io-syn', kind: 'move_out', status: 'completed', started_at: TODAY, outcome: ins.outcome }));
    }
    if (dep) {
      kept = ((dep.deductions ?? []) as Row[]).reduce((sum, x) => sum + Number(x.amount), 0);
      if (kept > HELD) throw new Error(`deduction_over: The deductions are more than the ${HELD} held`);
      changes.push(() => { l.settlement = { id: 'ds-syn', status: 'proposed', refund: HELD - kept }; });
    }
  }
  for (const change of changes) change();
  const result = { ok: true, lease_id: l.id, status: l.status, moved_out_at: l.moved_out_at ?? null, inspection_id: ins && next === null ? 'io-syn' : null, repairs,
    deposit_id: dep && next === null ? 'ds-syn' : null, held: dep && next === null ? HELD : null, refund: dep && next === null ? HELD - kept : null, next };
  moveOutDone[key] = result;
  if (lostOnce) { lostOnce = false; throw new Error('SYNTHETIC reply lost'); }
  return { ...result, repeated: false };
}); };
// Move-in in one task (migration 20261208680000): the move-in checklist, what is unpaid (read only) and the one save, applied
// to LEASES so the lease page reads the result when the task returns to it.
const occupiedMode = params.get('occupied');
const occupied = occupiedMode === '1' || occupiedMode === 'hidden';
const continuesShown = params.get('continues') === '1';
let ejarLate = params.get('ejar') === 'late';
const dueShown = params.get('due') === '1';
const moveInDone: Record<string, Row> = {};
const moveInOptions = (id: string) => wait('movein_options', () => {
  const l = (LEASES as Record<string, Row | undefined>)[id];
  if (!l) throw new Error('lease_not_found: This lease is not available');
  const inn = ((l.inspections ?? []) as Row[]).find((i) => i.kind === 'move_in' && i.status !== 'cancelled');
  const sees = rentOn && KEYS.includes('pm.rent.view');
  return { lease: { id: l.id, number: l.number, status: l.status, pm_unit_id: l.pm_unit_id, unit: l.unit, starts_on: l.starts_on ?? null, ends_on: l.ends_on ?? null,
      ejar_number: ejarLate ? null : (l.ejar as Row | null)?.number ?? null, too_early: String(l.starts_on ?? '') > realDay(30),
      receivable_from: l.starts_on ? addDays(String(l.starts_on), -30) : null, moved_in_at: l.moved_in_at ?? null, unit_occupied: occupied,
      occupied_by: occupied ? { id: occupiedMode === 'hidden' ? null : 'la', number: 'L-SYN-1', status: 'ended', tenant: 'مستأجر سابق SYNTHETIC' } : null,
      continues: continuesShown ? { number: 'L-SYN-0' } : null },
    inspection: inn ? { id: inn.id, status: inn.status, items: CHECKLIST, results: {}, keys_count: null, notes: null, photos: [] } : null,
    items: CHECKLIST, template_missing: false,
    money: { money_on: rentOn, ...(sees ? { due_now: dueShown ? 8000 : 0, deposit_unpaid: dueShown ? 5000 : 0, has_schedule: true } : {}) },
    can: { start: KEYS.includes('pm.leases.approve'), inspect: KEYS.includes('pm.inspections.manage'), keys: KEYS.includes('pm.leasing.manage'), collect: sees && KEYS.includes('pm.rent.record') } };
});
const moveIn = (payload: Row) => { calls.push({ name: 'moveIn', args: [payload] }); return wait('movein', () => {
  const key = String(payload.request_key ?? '');
  if (!key) throw new Error('request_key: The save has no key; open the task again');
  if (moveInDone[key]) return { ...moveInDone[key], repeated: true };
  const l = (LEASES as Record<string, Row | undefined>)[String(payload.lease_id)];
  if (!l) throw new Error('lease_not_found: This lease is not available');
  if (l.moved_in_at) throw new Error('move_in_done: The move-in was already recorded');
  if (!['approved', 'active'].includes(String(l.status))) throw new Error('lease_state: Approve the lease first');
  // As the database: the steps run in order and the save stops, without error, at the first step whose part is absent;
  // `next` names it. Every check runs before any change, so a refusal changes nothing.
  const changes: (() => void)[] = [], refuse = (k: string) => { if (!KEYS.includes(k)) throw new Error('permission_required: ' + k); };
  const ins = payload.inspection as Row | undefined, keys = payload.keys as Row | undefined;
  let next: string | null = null;
  run: {
    if (l.status === 'approved') {
      if (!payload.start) { next = 'start'; break run; }
      refuse('pm.leases.approve');
      if (!l.ejar || ejarLate) throw new Error('ejar_number_required: Type the Ejar contract number first');
      if (String(l.starts_on) > realDay(30)) throw new Error('lease_too_early: The lease starts more than 30 days from now');
      changes.push(() => Object.assign(l, { status: 'active', unit_states: { ...(l.unit_states as Row), marketing: 'withdrawn' } }));
    }
    // As the database (BW-MI-4): while another tenant is in, the inspection and the keys are refused; the start alone saves.
    if ((ins || keys) && occupied) throw new Error('unit_occupied: The tenant of lease L-SYN-1 is still in this unit; record that move-out first');
    const done = ((l.inspections ?? []) as Row[]).some((i) => i.kind === 'move_in' && i.status === 'completed');
    if (!done) {
      if (!ins) { next = 'inspection'; break run; }
      refuse('pm.inspections.manage');
      const results = (ins.results ?? {}) as Record<string, Row>, photos = (ins.photos ?? []) as Row[], missing: string[] = [];
      for (const it of CHECKLIST) {
        const r = results[it.key], na = r?.condition === 'not_applicable';
        if (!r?.condition) missing.push('result:' + it.key);
        if (it.photo_required && !na && !photos.some((p) => p.item_key === it.key)) missing.push('photo:' + it.key);
        if (it.reading && !na && !String(r?.reading ?? '').trim()) missing.push('reading:' + it.key);
      }
      if (missing.length) throw new Error('inspection_incomplete: ' + missing.join(','));
      changes.push(() => (l.inspections as Row[]).push({ id: 'ii-syn', kind: 'move_in', status: 'completed', started_at: TODAY }));
    }
    if (!keys || !keys.handed) { next = 'keys'; break run; }
    refuse('pm.leasing.manage');
    changes.push(() => Object.assign(l, { moved_in_at: TODAY + 'T10:00:00Z', unit_states: { occupancy: 'occupied', keys_with: 'tenant', readiness: 'inspection_required', marketing: 'withdrawn' } }));
  }
  for (const change of changes) change();
  const result = { ok: true, lease_id: l.id, status: l.status, moved_in_at: l.moved_in_at ?? null, inspection_id: ins ? 'ii-syn' : null, next };
  moveInDone[key] = result;
  if (lostOnce) { lostOnce = false; throw new Error('SYNTHETIC reply lost'); }
  return { ...result, repeated: false };
}); };
// Renewing in one task (migration 20261208920000): &renew=renewed|later|too_late makes the lease one that cannot be renewed;
// &refuse=rent_above_ceiling leaves the renewal waiting; &fail=renew|renew_options; &lost=1 drops the first reply.
const renewBlock = params.get('renew');
const renewDone: Record<string, Row> = {};
const renewOptions = (id: string) => wait('renew_options', () => {
  const l = (LEASES as Record<string, Row | undefined>)[id];
  if (!l) throw new Error('lease_not_found: This lease is not available');
  const v = (l.current ?? {}) as Row;
  return { lease: { id: l.id, number: l.number, status: l.status, starts_on: l.starts_on, ends_on: l.ends_on, annual_rent: v.annual_rent ?? 96000,
      payment_cycle: v.payment_cycle ?? 'monthly', term_months: 12 },
    unit: { id: l.pm_unit_id, name: l.unit, rent_ceiling: ceilingFor(v.annual_rent ?? 96000) },
    tenant: { id: 'pt', name: tenants[0]!.name },
    deposit_held: rentOn && KEYS.includes('pm.rent.view') ? 5000 : null,
    starts_on: l.ends_on ? day(331) : null,
    blocker: renewBlock === 'renewed' ? { code: 'lease_renewed', lease: 'L-SYN-9', lease_id: 'l9' } : renewBlock === 'later' ? { code: 'renew_later_lease', lease: 'L-SYN-8', lease_id: 'l8' }
      : renewBlock === 'too_late' ? { code: 'renew_too_late' } : null,
    can: { renew: KEYS.includes('pm.leases.renew'), approve: KEYS.includes('pm.leases.approve'), ejar: KEYS.includes('pm.ejar.record') } };
});
const renew = (payload: Row) => { calls.push({ name: 'renew', args: [payload] }); return wait('renew', () => {
  const key = String(payload.request_key ?? '');
  if (!key) throw new Error('request_key: The save has no key; open the task again');
  if (renewDone[key]) return { ...renewDone[key], repeated: true };
  if (!KEYS.includes('pm.leases.renew')) throw new Error('permission_required: pm.leases.renew');
  if (Object.keys(renewDone).length) throw new Error('lease_renewed: This lease was already renewed by lease L-SYN-10');
  const approved = KEYS.includes('pm.leases.approve') && params.get('refuse') !== 'rent_above_ceiling';
  const result = { ok: true, id: 'lr', number: 'L-SYN-10', status: approved ? 'approved' : 'submitted', not_approved: approved || !KEYS.includes('pm.leases.approve') ? null : params.get('refuse'),
    ejar_recorded: approved && !!payload.ejar_number, ejar_not_recorded: !approved && !!payload.ejar_number, renewal_of: 'L-SYN-1', starts_on: day(331) };
  renewDone[key] = result;
  if (lostOnce) { lostOnce = false; throw new Error('SYNTHETIC reply lost'); }
  return { ...result, repeated: false };
}); };
const pages: LeasePagesApi = {
  moveOutOptions, moveOut, moveInOptions, moveIn, renewOptions, renew,
  schedule: (lease) => wait('schedule', () => (lease === 'lx' ? { ...register(), leases: [], dues: cancelledDues, receipts: [], paid: 2000, today: TODAY, lease } : { ...register(), paid: 11000, today: TODAY, lease })),
  tenantPage: (party) => wait('tenant', () => ({ id: party, name: (PEOPLE as Record<string, Row | undefined>)[party]?.name, roles: (PEOPLE as Record<string, Row | undefined>)[party]?.roles,
    leases: empty ? [] : [{ ...LEASES.la, role: 'tenant', building, balance: rentOn ? { due_now: 13000, overdue: 13000, credit: 0, pending_receipts: 3000 } : null }],
    receipts: rentOn ? (empty ? [] : receipts.map((r) => ({ ...r, lease_id: 'la', lease: 'L-SYN-1' }))) : null,
    can: { leasing: true, money: rentOn, record: rentOn, schedule: true } })),
  ownerPage: (party) => wait('owner', () => ({ id: party, name: (PEOPLE as Record<string, Row | undefined>)[party]?.name, roles: (PEOPLE as Record<string, Row | undefined>)[party]?.roles,
    units: empty ? [] : [{ ownership_id: 'o1', pm_unit_id: 'u1', unit: 'برج تجريبي · 101', building, share: 100, since: '2026-01-01', until: null, occupancy: 'occupied', lease_state: 'active' },
      { ownership_id: 'o2', pm_unit_id: 'u2', unit: 'برج تجريبي · 102', building, share: 50, since: '2026-01-01', until: null, occupancy: 'vacant', lease_state: 'none' }],
    agreements: empty ? [] : [{ id: 'a1', number: 'MA-SYN-1', status: 'active', starts_on: '2026-01-01', ends_on: null,
      terms: { fee_basis: 'percent_of_collected', fee_percent: 8, fee_fixed: null, repair_limit: 1500, reserve_amount: 2000, effective_from: '2026-01-01' } }],
    position: rentOn ? { payable: 18400, uncollected: 13000, reserve: 2000, available: 16400, proposed: 0, settlements_pending: 0 } : null,
    payouts: rentOn ? [{ id: 's1', amount: 7360, status: 'recorded', proposed_at: day(-20) + 'T10:00:00Z', approved_at: day(-19) + 'T10:00:00Z', paid_on: day(-18), reference: 'PAY-SYN-1' }] : null,
    can: { properties: true, agreements: true, money: rentOn, settle: rentOn } })),
  requestPrefill: (unit) => wait('prefill', () => { if (!['u2', 'u3'].includes(unit)) throw new Error('unit_not_found: This unit is not available'); return { pm_unit_id: unit, unit: unit === 'u3' ? 'برج تجريبي · 103' : 'برج تجريبي · 102', occupancy: unit === 'u3' ? 'occupied' : 'vacant',
    lease_state: 'none', building, owners: [{ ownership_id: 'o2', party_id: 'po', name: PEOPLE.po.name, share: 100 }], can_sign_leases: true,
    asking_rent: params.get('asking') === '1' && unit === 'u2' ? 95000 : null, rent_ceiling: ceilingFor(unit === 'u3' ? null : 90000), last_rent: unit === 'u3' ? null : 90000, last_cycle: unit === 'u3' ? null : 'quarterly', open_request: null, my_open_request: sentRequests[sentRequests.length - 1] ?? null }; }),
  createOptions, createLease,
  rentCeilingRule: () => wait('rule', () => ({ ...rule, can_change: true })),
  // The approver's and version editor's read: lease la's waiting version is above its unit's 120,000 with &ceiling set.
  leaseRentCeiling: () => wait('lease_rule', () => ({ ...(ceilingFor(120000) ?? { applies: false }), annual_rent: 130000 })),
  saveRentCeiling: (payload) => { calls.push({ name: 'saveRentCeiling', args: [payload] }); return wait('rule_save', () => {
    if (staleOnce) { staleOnce = false; rule.mode = 'refuse'; throw new Error('stale: The rent rule changed; read it again'); }
    const expected = payload.expected as Row;
    if (expected.mode !== rule.mode || expected.scope !== rule.scope) throw new Error('stale: The rent rule changed; read it again');
    rule.mode = payload.mode; rule.scope = payload.scope; return { ok: true, mode: rule.mode, scope: rule.scope }; }); },
  requestFromUnit: (payload) => { calls.push({ name: 'requestFromUnit', args: [payload] }); return wait('send', () => { const sent = { id: 'app-syn-' + (sentRequests.length + 1), party_id: String(payload.party_id) }; sentRequests.push(sent); return { ok: true, ...sent }; }); },
};

function Screen() {
  if (view === 'person') {
    if (!new URLSearchParams(window.location.search).get('pm-people-x-record')) {
      const url = new URL(window.location.href); url.searchParams.set('pm-people-x-record', params.get('id') ?? 'pt');
      if (params.get('role')) url.searchParams.set('pm-people-x-role', params.get('role')!);
      window.history.replaceState(null, '', url);
    }
    return <PeoplePage />;
  }
  if (view === 'leasing') {
    if (!new URLSearchParams(window.location.search).get('pm-leasing-x-record')) {
      const url = new URL(window.location.href); url.searchParams.set('pm-leasing-x-record', 'leases:la'); window.history.replaceState(null, '', url);
    }
    return <LeasingPage />;
  }
  if (view === 'create') return <CreateLeaseTask unit={params.get('unit') ?? ''} onClose={() => calls.push({ name: 'close', args: [] })} onOpenLease={(id) => calls.push({ name: 'openLease', args: [id] })} />;
  if (view === 'ceiling') return <section className="pm-standard pm-places" style={{ maxWidth: 480, margin: 16 }}><RentCeilingSetting /></section>;
  if (view === 'vacant') return <VacantLeaseTask unit={params.get('unit') ?? 'u2'} onClose={() => calls.push({ name: 'close', args: [] })} />;
  return <LeaseRecord id={params.get('id') ?? 'la'} onClose={() => calls.push({ name: 'close', args: [] })} onChanged={() => undefined} onUnavailable={() => calls.push({ name: 'unavailable', args: [] })} />;
}

// The in-memory router's current place, for the checks (a button that navigates leaves the window's address alone).
function LocationProbe() {
  const location = useLocation();
  useEffect(() => { document.body.dataset.previewLocation = location.pathname + location.search; }, [location]);
  return null;
}

function Preview() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  // ?frame=shell: inside the app's real side menu, top bar and section bar.
  const screen = <TaskPageBoundary><Screen /></TaskPageBoundary>;
  return <div dir={isAr ? 'rtl' : 'ltr'} lang={isAr ? 'ar' : 'en'}>
    <PmApiContext.Provider value={pmApi}><EjarApiContext.Provider value={ejarApi}><PmPapersContext.Provider value={papersApi}><LeasePagesApiContext.Provider value={pages}>
      <MemoryRouter initialEntries={['/property-management/leasing']}><LocationProbe />{params.get('frame') === 'shell' ? <AppShellFrame screen={view === 'person' ? 'people' : 'leasing'} language={isAr ? 'ar' : 'en'}><Screen /></AppShellFrame> : screen}</MemoryRouter>
    </LeasePagesApiContext.Provider></PmPapersContext.Provider></EjarApiContext.Provider></PmApiContext.Provider>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
