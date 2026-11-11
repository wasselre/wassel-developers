/**
 * Disposable local QA for Finance (dev only): every section on synthetic data, with no backend. The
 * rules themselves are checked against the real migrations in scripts/test-finance-database.mjs; this
 * page is for how the screens look and behave in both languages, at phone width, and per role.
 * Open /finance-preview.html?section=bills&lang=en&role=ap  (role: manager | controller | ap | treasury)
 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import { FinApiContext, type Amount, type BillDetail, type BillRow, type FinApi, type FinanceSettings, type Funding } from '@/lib/finance/api';
import type { Handoff } from '@/lib/handoffs/api';
import type { Party, PartyDetail } from '@/lib/parties/api';
import FinanceWorkspace from '@/pages/Finance/FinanceWorkspace';
import '@/index.css';

const params = new URLSearchParams(window.location.search);
const ME = 'qa-user';
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const now = new Date().toISOString();
const me = { id: ME, name: 'مستخدم التجربة', name_en: 'QA user' };
const other = { id: 'qa-other', name: 'زميل', name_en: 'Colleague' };
const amt = (b: string, r: string, v: string, t: string): Amount => ({ before_vat: b, vat_rate: r, vat: v, total: t });
const code = (c: string, ar: string, en: string) => ({ id: `cc-${c}`, code: c, name_ar: ar, name_en: en, status: 'active' as const, version: 1 });
const CODES = [code('CIV-01', 'أعمال مدنية', 'Civil works'), code('MEP-02', 'أعمال كهروميكانيكية', 'Mechanical and electrical'), code('MNT-03', 'صيانة', 'Maintenance')];
const party = (id: string, ar: string, en: string, verified: boolean): Party => ({ id, kind: 'company', name_ar: ar, name_en: en, cr_number: '1010000001', vat_number: '300000000000013',
  email: null, phone: null, city: 'Riyadh', address: null, trade: {}, status: 'active', version: 1, has_verified_bank: verified, updated_at: now });
const S1 = party('s1', 'شركة الألواح التجارية', 'Panels Trading Co.', true);
const S2 = party('s2', 'مؤسسة الهواء البارد', 'Cool Air Contracting', false);
const label = (p: Party) => ({ id: p.id, name_ar: p.name_ar, name_en: p.name_en, cr_number: p.cr_number, vat_number: p.vat_number, status: p.status });
const project = { id: 'p1', name: 'Narjis Gardens' };
const handoff = (id: string, type: string, payload: Record<string, unknown>, extra: Partial<Handoff> = {}): Handoff => ({
  id, type, label_ar: type, label_en: type, from_kind: 'procurement', to_kind: 'finance', source_table: 'app_proc_orders', source_id: `src-${id}`, source_version: 1,
  payload, status: 'open', outcome: null, answer: {}, target_table: null, target_id: null, answered_mode: null, evidence: null, refusal_code: null, reason: null,
  opened_by: other, opened_at: now, closed_by: null, closed_at: null, version: 1, receiver_on: true, can: { record_evidence: false, answer: true }, ...extra });
const billRow = (id: string, ref: string, status: BillRow['status'], a: Amount, extra: Partial<BillRow> = {}): BillRow => ({
  id, ref, supplier: label(S1), bill_number: `INV-${ref.slice(-3)}`, bill_date: day(-9), due_date: day(21), project, cost_code: CODES[0]!, source: 'order', manual: false,
  order_id: 'o1', order_number: 'PO-0001', status, amount: a, version_no: 1, open_holds: status === 'on_hold' ? 1 : 0, hold_kinds: status === 'on_hold' ? ['quantity'] : [],
  paid: '0.00', registered_by: other, registered_at: now, version: 1, ...extra });
const BILLS: BillRow[] = [
  billRow('b1', 'FB-000001', 'on_hold', amt('10000.00', '15.00', '1500.00', '11500.00')),
  billRow('b2', 'FB-000002', 'ready', amt('4000.00', '15.00', '600.00', '4600.00'), { supplier: label(S2), source: 'repair', order_id: null, order_number: null, cost_code: CODES[2]! }),
  billRow('b3', 'FB-000003', 'approved', amt('500.00', '15.00', '75.00', '575.00'), { source: 'repair', order_id: null, order_number: null, repair_cost_now: '690.00', repair_cost_below: false }),
  billRow('b4', 'FB-000004', 'posted', amt('4000.00', '0.00', '0.00', '4000.00'), { paid: '2000.00', status: 'part_paid' }),
];
const LIMIT = { limit: params.get('role') === 'controller' ? '50000.00' : null, roles: ['finance_controller'] };
const detail = (id: string): BillDetail => {
  const b = BILLS.find((x) => x.id === id) ?? BILLS[0]!;
  return { ...b, versions: [{ id: `${b.id}v1`, version_no: 1, status: 'current', file_id: 'f1', note: null, created_by: other, created_at: now, amount: b.amount,
      lines: [{ line_no: 1, order_line_id: 'L1', description: 'Façade panels', qty: 100, unit: 'panel', unit_price: '100.00', amount: '10000.00' }] }],
    order_lines: b.source === 'order' ? [{ order_line_id: 'L1', line_no: 1, description: 'Façade panels', unit: 'panel', ordered_qty: '100', order_unit_price: '100.00', accepted_qty: 40, billed_qty: 100,
      billed_unit_price: '100.00', billed_elsewhere: 0 }] : [],
    repair: b.source === 'repair' ? { handoff_id: 'h-r1', payload: { amount: amt('4000.00', '15.00', '600.00', '4600.00') }, status: 'accepted', outcome: null,
      files: [{ file_id: 'f9', name: 'repair-photos.pdf', can_open: true }] } : null,
    holds: b.status === 'on_hold' ? [{ id: 'hold1', version_id: `${b.id}v1`, kind: 'quantity', line_key: 'L1', details: { billed: 100, accepted: 40, billed_elsewhere: 0, difference: 60 },
      owner_kind: 'procurement', owner: null, status: 'open', opened_at: now, resolved_by: null, resolved_at: null, resolution: null, auto_resolved: false, resolvable: false }] : [],
    approvals: [], files: [{ file_id: 'f1', kind: 'bill', name: `${b.bill_number}.pdf`, added_at: now }], cancel_reason: null,
    can: { correct: ['registered', 'on_hold', 'ready'].includes(b.status), cancel: ['registered', 'on_hold', 'ready'].includes(b.status), resolve: true,
      approve: ['registered', 'on_hold', 'ready'].includes(b.status), approve_blocked_by: b.status === 'on_hold' ? 'holds_open' : null, limit: LIMIT } };
};
const settings: FinanceSettings = { budget_basis: 'total', default_vat_rate: '15.00', approval_limits: { finance_controller: '50000.00' }, closed_until: day(-40), currency: 'SAR',
  price_tolerance: '0.00', enabled: true,
  export_layout: { version: 1, file_type: 'csv', delimiter: ',', date_format: 'YYYY-MM-DD', columns: [{ key: 'reference', header: 'Reference' }, { key: 'supplier_name', header: 'Supplier' },
    { key: 'supplier_vat', header: 'Supplier VAT number' }, { key: 'bill_number', header: 'Bill number' }, { key: 'bill_date', header: 'Bill date' }, { key: 'total', header: 'Total' }] },
  roles: [{ key: 'manager', name_ar: 'المدير', name_en: 'Manager', approves: true }, { key: 'finance_controller', name_ar: 'المراقب المالي', name_en: 'Finance controller', approves: true }],
  can: { settings: true, limits: true, cost_codes: true } };
const pair = (b: string, t: string) => ({ before_vat: b, total: t });
// A synthetic account number, built from its groups so no account number sits in the source.
const QA_IBAN = ['SA', '03', '0000', '0000', '0000', '0000', '4321'].join('');
const ok = async <T,>(name: string, v: T): Promise<T> => { console.info('[preview]', name); return v; };

const api: FinApi = {
  today: async () => ({ as_of: now, enabled: true, scope: 'all', funding_waiting: 2, funding_held: 1, orders_to_commit: 1, deliveries_waiting: 1, repairs_waiting: 1, legal_holds_waiting: 0,
    bills_on_hold: [BILLS[0]], bills_overdue: 0, bills_to_approve: [BILLS[1]], limit: LIMIT, approved_not_exported: 1, exported_not_posted: 0, payments_to_approve: 1, payments_to_record: 0, bills_to_pay: 1,
    budgets_to_approve: [{ version_id: 'bv2', version_no: 2, project, prepared_by: other }] }),
  settings: async () => settings,
  saveSettings: async (p) => ok('saveSettings', { ...settings, ...(p as object) } as FinanceSettings),
  switchFinance: async () => ok('switch', {}),
  projectBasis: async () => ok('basis', {}),
  costCodes: async () => ({ codes: CODES, can: { manage: true } }),
  saveCostCode: async (_i, _v, f) => ok('saveCostCode', { ...CODES[0]!, ...(f as object) }),
  projects: async () => [{ id: 'p1', name: 'Narjis Gardens', basis: 'total', has_budget: true, draft: true }, { id: 'p2', name: 'Yasmin Court', basis: 'before_vat', has_budget: false, draft: false }],
  costs: async () => ({ project, basis: 'total', basis_source: 'company', can: { basis: true, budget: true },
    totals: {} as never,
    lines: [{ cost_code: CODES[0]!, budget: pair('120000.00', '138000.00'), reserved: pair('6000.00', '6900.00'), committed: pair('10000.00', '11500.00'),
      approved_not_posted: pair('500.00', '575.00'), posted: pair('4000.00', '4000.00'), paid: pair('2000.00', '2000.00'), billed_outside_orders: pair('500.00', '575.00'),
      available: pair('103500.00', '119025.00'), available_on_basis: '119025.00', over_budget: false },
    { cost_code: CODES[1]!, budget: pair('20000.00', '23000.00'), reserved: pair('0.00', '0.00'), committed: pair('22000.00', '25300.00'), approved_not_posted: pair('0.00', '0.00'),
      posted: pair('0.00', '0.00'), paid: pair('0.00', '0.00'), billed_outside_orders: pair('0.00', '0.00'), available: pair('-2000.00', '-2300.00'), available_on_basis: '-2300.00', over_budget: true }] }),
  budget: async () => ({ project, basis: 'total', basis_source: 'company', can: { draft: true, approve: true, basis: true, me: ME },
    versions: [{ id: 'bv2', version_no: 2, status: 'draft', note: 'Adds maintenance', prepared_by: other, prepared_at: now, approved_by: null, approved_at: null, discard_reason: null, version: 1,
      lines: [{ id: 'l1', cost_code: CODES[0]!, note: null, ...amt('120000.00', '15.00', '18000.00', '138000.00') }], totals: { before_vat: '120000.00', vat: '18000.00', total: '138000.00' } },
    { id: 'bv1', version_no: 1, status: 'approved', note: null, prepared_by: me, prepared_at: now, approved_by: other, approved_at: now, discard_reason: null, version: 2,
      lines: [{ id: 'l0', cost_code: CODES[0]!, note: null, ...amt('100000.00', '15.00', '15000.00', '115000.00') }], totals: { before_vat: '100000.00', vat: '15000.00', total: '115000.00' } }] }),
  saveBudgetDraft: async () => ok('saveBudgetDraft', {} as never),
  approveBudget: async () => ok('approveBudget', {} as never),
  discardBudget: async () => ok('discardBudget', {} as never),
  funding: async () => fundingFor({ can: { decide: true }, commitments: [{ id: 'c1', handoff_id: 'h-o1', reservation_id: 'r1', order_id: 'o1', order_number: 'PO-0001', order_version: 1, project,
      cost_code: CODES[0]!, supplier: label(S1), amount: amt('10000.00', '15.00', '1500.00', '11500.00'), released_remainder: pair('0.00', '0.00'),
      lines: [{ line_id: 'L1', description: 'Façade panels', qty: '100', unit: 'panel', unit_price: '100.00', amount: '10000.00' }], funding_by_evidence: false, status: 'open', created_by: me, created_at: now }],
    requests: [{ ...handoff('h-f1', 'proc_funding', { order_number: 'PO-0007', order_version: 2, cost_code: 'MEP-02', amount: amt('30000.00', '15.00', '4500.00', '34500.00') }),
      reservation: null, project, supplier: label(S1), cost_code_known: true, available: { ...pair('-2000.00', '-2300.00'), basis: 'total' } },
      { ...handoff('h-f2', 'proc_funding', { order_number: 'PO-0008', order_version: 1, cost_code: 'XYZ-77', amount: amt('1000.00', '15.00', '150.00', '1150.00') }),
      reservation: null, project, supplier: label(S2), cost_code_known: false, available: null }],
    orders: [{ ...handoff('h-o2', 'proc_order_issued', { order_number: 'PO-0006', order_version: 1, amount: amt('500.00', '15.00', '75.00', '575.00') }), commitment: null, can_commit: true,
      files: [{ file_id: 'f8', name: 'PO-0006.pdf', can_open: true }] }] }),
  decideFunding: async () => ok('decideFunding', {} as never),
  commit: async () => ok('commit', {} as never),
  bills: async () => ({ bills: BILLS, can: { register: true, resolve: true, approve: true, procurement_live: params.get('procurement') !== 'off', limit: LIMIT } }),
  bill: async (id) => detail(id),
  registerBill: async () => ok('registerBill', detail('b1')),
  correctBill: async (id) => ok('correctBill', detail(id)),
  rematchBill: async (id) => ok('rematchBill', detail(id)),
  cancelBill: async (id) => ok('cancelBill', detail(id)),
  resolveHold: async () => ok('resolveHold', detail('b1')),
  approveBill: async (id) => ok('approveBill', detail(id)),
  billInbox: async () => ({ can: { take: true, legal: true },
    receipts: [{ ...handoff('h-d1', 'proc_receipt', { order_number: 'PO-0001', lines: [{ order_line_id: 'L1', accepted_qty: '40' }] }), files: [{ file_id: 'f7', name: 'delivery-note.pdf', can_open: true }],
      lines: [{ order_line_id: 'L1', accepted_qty: '40', line_no: 1, description: 'Façade panels', unit: 'panel' }],
      order_known: true, bills: [] }],
    repairs: [{ ...handoff('h-r1', 'pm_repair_cost', { amount: amt('2000.00', '15.00', '300.00', '2300.00') }, { from_kind: 'property' }), files: [], contractor: label(S2), project, bill: null },
      { ...handoff('h-r2', 'pm_repair_cost', { amount: amt('4400.00', '15.00', '660.00', '5060.00'), quote_version: 2 }, { from_kind: 'property' }), files: [], contractor: label(S2), project,
        bill: { id: 'b2', ref: 'FB-000002', status: 'ready', this_version: false } }],
    legal_holds: [{ ...handoff('h-l1', 'legal_hold', { reason: 'Dispute over a delivery', state: 'on' }, { from_kind: 'legal' }), party: label(S2), in_force: true }] }),
  takeReceipt: async () => ok('takeReceipt', {}), takeRepair: async () => ok('takeRepair', {}), takeLegalHold: async () => ok('takeLegalHold', {}),
  exportCandidates: async () => ({ layout: settings.export_layout, bills: [BILLS[2]!], can: { run: true, post: true },
    exports: [{ id: 'e1', ref: 'FX-00001', layout_version: 1, layout: settings.export_layout, file_id: 'f2', file_name: 'accounting-export.csv', row_count: 1,
      totals: { before_vat: '4000.00', vat: '0.00', total: '4000.00' }, created_by: me, created_at: now, bills: [{ id: 'b4', ref: 'FB-000004', status: 'part_paid', posted: true }] }] }),
  prepareExport: async () => ({ existing: null, set_key: 'x', layout: settings.export_layout, rows: [{ reference: 'FB-000003', supplier_name: 'Panels Trading Co.', supplier_vat: '300000000000013',
    bill_number: 'INV-003', bill_date: day(-9), total: '575.00' }], totals: { before_vat: '500.00', vat: '75.00', total: '575.00' } }),
  recordExport: async () => ok('recordExport', { id: 'e2', ref: 'FX-00002', layout_version: 1, layout: settings.export_layout, file_id: 'f3', file_name: 'x.csv', row_count: 1,
    totals: { before_vat: '500.00', vat: '75.00', total: '575.00' }, created_by: me, created_at: now, bills: [], repeated: false }),
  recordPosting: async () => ok('recordPosting', { ...detail('b3'), in_closed_period: false }),
  importPostings: async (rows) => ok('importPostings', { rows: rows.map((r, i) => ({ row: i + 1, reference: r.reference, bill_id: null, result: 'refused' as const, code: 'not_found' })) }),
  reconcile: async () => ({ closed_until: day(-40), can: { export: true, post: true }, approved_not_exported: [BILLS[2]!],
    exported_not_posted: [{ ...BILLS[2]!, export: 'FX-00001', exported_at: now, days: 9 }], posted_not_paid: [{ ...BILLS[3]!, outstanding: '2000.00', accounting_number: 'AP-2026-0001', posting_date: day(-3) }],
    closed_period_postings: [], payments_without_evidence: [], deliveries_not_billed: [{ handoff_id: 'h-d1', order_number: 'PO-0001', order_id: 'o1', opened_at: now }] }),
  payments: async () => ({ can: { request: true, approve: true, record: true, on: true, me: ME },
    payable: [{ ...BILLS[3]!, outstanding: '2000.00', askable: '2000.00', has_verified_bank: true, legal_hold: false, repair_cost_now: '3500.00', repair_cost_below: true }],
    requests: [{ id: 'pr1', ref: 'PR-00001', bill: BILLS[3]!, amount: '2000.00', status: 'requested', note: 'First half', requested_by: other, requested_at: now, decided_by: null,
      decided_at: null, decision_reason: null, payment: null, legal_hold: false, version: 1, bank_still_verified: true,
      bank: { id: 'k1', bank_name: 'Test Bank', account_name: 'Panels Trading Co.', iban: 'SA03 •••• 4321', iban_masked: true, status: 'verified', also_on_parties: [] } },
      { id: 'pr2', ref: 'PR-00002', bill: BILLS[3]!, amount: '500.00', status: 'requested', note: null, requested_by: other, requested_at: now, decided_by: null,
        decided_at: null, decision_reason: null, payment: null, legal_hold: false, version: 1, bank_still_verified: true,
        bank: { id: 'k2', bank_name: 'Test Bank', account_name: 'Panels Trading Co.', iban: 'SA07 •••• 9911', iban_masked: true, status: 'verified',
          also_on_parties: [{ id: 'p9', name_ar: 'مؤسسة مشابهة', name_en: 'A similar firm' }] } },
      { id: 'pr3', ref: 'PR-00003', bill: { ...BILLS[3]!, repair_cost_now: '3500.00', repair_cost_below: true }, amount: '300.00', status: 'approved', note: null, requested_by: other, requested_at: now, decided_by: other,
        decided_at: now, decision_reason: null, payment: null, legal_hold: true, version: 2, bank_still_verified: true,
        bank: { id: 'k1', bank_name: 'Test Bank', account_name: 'Panels Trading Co.', iban: 'SA03 •••• 4321', iban_masked: true, status: 'verified', also_on_parties: [] } }] }),
  requestPayment: async () => ok('requestPayment', {} as never), decidePayment: async () => ok('decidePayment', {} as never),
  recordPayment: async () => ok('recordPayment', {} as never), cancelPayment: async () => ok('cancelPayment', {} as never),
  history: async () => [{ at: now, entity: 'bill', entity_id: 'b3', action: 'approved', details: {}, reason: null, by: other },
    { at: now, entity: 'reservation', entity_id: 'r1', action: 'held', details: {}, reason: 'Above the approved MEP budget', by: me }],
  parties: {
    list: async () => ({ parties: [S1, S2], can: { create: params.get('procurement') === 'off', trade: false, bank: true } }),
    get: async (id) => ({ ...(id === 's2' ? S2 : S1), notes: null, created_by: other, created_at: now, updated_by: other,
      bank: [{ id: 'k1', bank_name: 'Test Bank', account_name: 'Panels Trading Co.', iban: QA_IBAN, iban_masked: false, status: id === 's2' ? 'pending' : 'verified',
        entered_by: other, entered_at: now, verified_by: id === 's2' ? null : me, verified_at: id === 's2' ? null : now, evidence_file_id: null, retired_at: null, retire_reason: null, also_on_parties: [] }],
      history: [], can: { edit: false, trade: false, bank: true } } as PartyDetail),
    similar: async () => [],
    save: async () => ok('partySave', { ...S2, repeated: false, similar: [] } as never),
    addBank: async () => ok('addBank', {} as never), verifyBank: async () => ok('verifyBank', {} as never), retireBank: async () => ok('retireBank', {} as never),
  },
  switches: async () => [{ kind: 'procurement', enabled: params.get('procurement') !== 'off', reason: null, changed_at: null }],
  upload: async (file) => ok(`upload ${file.name}`, `file-${Date.now()}`),
  openFile: async (id) => { console.info('[preview] open', id); },
};

const ROLE_KEYS: Record<string, string[]> = {
  controller: ['finance.today.view', 'finance.costs.view', 'finance.budgets.manage', 'finance.budgets.approve', 'finance.reservations.decide', 'finance.cost_codes.manage', 'finance.limits.manage',
    'finance.history.view', 'finance.payees.view', 'finance.payees.bank', 'finance.bills.view', 'finance.bills.approve'],
  ap: ['finance.today.view', 'finance.costs.view', 'finance.history.view', 'finance.payees.view', 'finance.payees.bank', 'finance.bills.view', 'finance.bills.register', 'finance.bills.resolve',
    'finance.exports.run', 'finance.postings.record', 'finance.payments.request'],
  treasury: ['finance.today.view', 'finance.payees.view', 'finance.bills.view', 'finance.payments.approve', 'finance.payments.record'],
};
ROLE_KEYS.manager = [...new Set([...ROLE_KEYS.controller!, ...ROLE_KEYS.ap!, ...ROLE_KEYS.treasury!, 'finance.settings'])];
const role = params.get('role') ?? 'manager';
/** D-6 in the preview: without the decision key, funding requests and issued orders are not listed. */
function fundingFor(all: Funding): Funding {
  return (ROLE_KEYS[role] ?? ROLE_KEYS.manager!).includes('finance.reservations.decide') ? all : { ...all, requests: [], orders: [], can: { decide: false } };
}
const access: MyAccess = { user_id: ME, is_owner: false, kinds: [], model_grants: [], workspaces: [{ id: 'finw', kind: 'finance', name_en: 'Finance', name_ar: 'المالية',
  member: true, can_configure: true, permissions: Object.fromEntries((ROLE_KEYS[role] ?? ROLE_KEYS.manager!).map((k) => [k, 'all' as GrantScope])) }] } as MyAccess;
useAccessStore.setState({ me: access, status: 'ready', error: '' });
useAppStore.setState({ initialized: true, currentUserId: ME, language: params.get('lang') === 'en' ? 'en' : 'ar',
  users: [{ id: ME, name_ar: 'مستخدم التجربة', name_en: 'QA user', profile_id: 'qa', is_active: true }],
  profiles: [{ id: 'qa', name: 'QA', is_admin: false, permissions: {} }] } as never);

function Preview() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const [k] = useState(0);
  return <div dir={isAr ? 'rtl' : 'ltr'} className="p-3">
    <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-charcoal/60">
      <span>Disposable local QA · synthetic data · no backend · role {role}</span>
      <button className="app-secondary" onClick={() => useAppStore.setState({ language: isAr ? 'en' : 'ar' } as never)}>{isAr ? 'English' : 'العربية'}</button>
    </div>
    <FinApiContext.Provider value={api}>
      <MemoryRouter initialEntries={[`/finance/${params.get('section') ?? 'today'}`]}>
        <div key={k}><Routes>
          <Route path="/finance/:section" element={<FinanceWorkspace />} />
          <Route path="/finance" element={<FinanceWorkspace />} />
        </Routes></div>
      </MemoryRouter>
    </FinApiContext.Provider>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
