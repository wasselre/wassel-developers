/**
 * Disposable local QA for Procurement (dev only): every section on synthetic data, with no
 * backend. The rules themselves are checked against the real migrations in
 * scripts/test-procurement-database.mjs; this page is for how the screens look and behave in
 * both languages, at phone width, and for each role.
 * Open /procurement-preview.html?section=orders&lang=en&role=inspector
 * Roles: manager (default), buyer, approver, requester, inspector.
 */
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import type { Party, PartyDetail } from '@/lib/parties/api';
import { ProcApiContext, type Amount, type ComparedQuote, type DeliveryOrder, type ProcApi, type ProcOrder, type ProcPackage, type ProcRequest, type Receipt, type Supplier } from '@/lib/procurement/api';
import ProcurementWorkspace from '@/pages/Procurement/ProcurementWorkspace';
import '@/index.css';

const params = new URLSearchParams(window.location.search);
const role = params.get('role') ?? 'manager';
const ME = 'qa-user';
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const me = { id: ME, name: 'مستخدم التجربة', name_en: 'QA user' };
const colleague = { id: 'qa-2', name: 'زميل', name_en: 'Colleague' };
const amount = (b: string, v: string, tot: string): Amount => ({ before_vat: b, vat_rate: '15.00', vat: v, total: tot });
const supplier = (id: string, ar: string, en: string, trade: Supplier['trade_status'] = 'approved'): Supplier =>
  ({ id, name_ar: ar, name_en: en, cr_number: '1010000001', vat_number: '300000000000003', status: 'active', trade_status: trade });
const SA = supplier('s1', 'شركة الحديد التجريبية', 'Synthetic Steel Co');
const SB = supplier('s2', 'مؤسسة المعادن التجريبية للتجارة والمقاولات العامة', 'Synthetic Metals Trading & General Contracting Est', 'provisional');
const project = { id: 'p1', name: 'برج تجريبي' };

const request = (id: string, number: string, title: string, stage: ProcRequest['stage'], extra: Partial<ProcRequest> = {}): ProcRequest => ({
  id, number, title, origin: 'site', project, building: 'B2', unit_label: null, cost_code: 'CC-100', need_by: day(20),
  status: stage === 'draft' || stage === 'submitted' || stage === 'rejected' || stage === 'cancelled' ? stage : 'approved', stage, version: 2,
  requested_by: colleague, created_by: colleague, created_at: new Date().toISOString(), submitted_at: new Date().toISOString(), approved_by: stage === 'submitted' ? null : me, approved_at: null,
  approval_mode: 'procurement', decision_note: null, cancel_reason: null,
  lines: [{ id: `${id}-l1`, line_no: 1, description: 'حديد تسليح 12 مم', qty: '12', unit: 'طن', notes: null }], repair: null, notes: 'Synthetic note',
  files: [], can: { edit: true, set_cost: true, submit: stage === 'draft', approve: stage === 'submitted', cancel: true, sync_repair: true, history: true }, ...extra,
});
const REQUESTS = [
  request('r1', 'PR-2026-0001', 'Rebar for level 3', 'ordered', { package: { id: 'k1', number: 'RFQ-2026-0001' }, order: { id: 'o1', number: 'PO-2026-0001', status: 'issued' } }),
  request('r2', 'PR-2026-0002', 'Cement bags for the podium slab, with a long title that has to wrap on a phone', 'submitted'),
  request('r3', 'PR-2026-0003', 'Replace the lobby AC unit', 'approved', { origin: 'repair', cost_code: null,
    notes: 'التكلفة المعتمدة في إدارة الأملاك: 11,500.00\u00a0ر.س شامل الضريبة (10,000.00\u00a0ر.س قبل الضريبة، والضريبة 1,500.00\u00a0ر.س بنسبة 15%)\nApproved cost in Property management: SAR\u00a011,500.00 with VAT (SAR\u00a010,000.00 before VAT, VAT SAR\u00a01,500.00 at 15%)',
    repair: { repair_id: 'pm1', handoff_id: 'h-r', handoff_status: 'answered', outcome: 'request_created', wanted: 'request_created', pending_update: false } }),
];
const quote = (q: string, s: Supplier, price: string, amt: string, a: Amount, lowest: boolean): ComparedQuote => ({
  quote_id: q, supplier: s, version_no: 1, scope_version: 1, on_current_scope: true, vat_basis: 'exclusive', lead_time_days: 14, valid_until: day(30), received_on: day(-2),
  reference: 'Q-77', exclusions: s.id === 's2' ? 'Delivery to site not included' : null, original_file_id: 'f-q', amount: a, adjustments_total: s.id === 's2' ? '-50.00' : '0.00',
  compared_before_vat: s.id === 's2' ? String(Number(a.before_vat) - 50) + '.00' : a.before_vat, missing_lines: 0, lowest,
  adjustments: s.id === 's2' ? [{ id: 'adj1', request_line_id: null, amount: '-50.00', reason: 'Free delivery offered by email', by: me, at: new Date().toISOString(), withdrawn_at: null, withdraw_reason: null }] : [],
  lines: { 'r1-l1': { unit_price_quoted: price, unit_price: price, amount: amt, note: null } },
});
const PACKAGE: ProcPackage = {
  id: 'k1', number: 'RFQ-2026-0001', title: 'Rebar level 3', project, cost_code: 'CC-100', scope_version: 1, status: 'open', version: 3, cancel_reason: null,
  requests: [{ id: 'r1', number: 'PR-2026-0001', title: 'Rebar for level 3', origin: 'site', requested_by: colleague }], quotes_count: 2,
  award: { id: 'a1', package_id: 'k1', scope_version: 1, quote_id: 'q1', quote_version: 1, supplier: SA, status: 'recommended', reason: 'Lowest complete price',
    single_source: false, single_source_reason: null, recommended_by: colleague, recommended_at: new Date().toISOString(), decided_by: null, decided_at: null, decision_note: null, void_reason: null, current: true },
  order: null, created_by: me, created_at: new Date().toISOString(),
  scopes: [{ version: 1, file_id: 'f-s', note: 'Rebar 12 mm, delivered to site gate 2', reason: 'first scope', request_ids: ['r1'], by: me, at: new Date().toISOString() }],
  comparison: { lines: [{ request_line_id: 'r1-l1', request_id: 'r1', request_number: 'PR-2026-0001', line_no: 1, description: 'حديد تسليح 12 مم', qty: '12', unit: 'طن' }],
    quotes: [quote('q1', SA, '95.00', '1140.00', amount('1140.00', '171.00', '1311.00'), true), quote('q2', SB, '110.00', '1320.00', amount('1320.00', '198.00', '1518.00'), false)] },
  quote_history: [], awards: [], files: [],
  can: { edit: true, quote: true, recommend: false, withdraw_award: true, decide_award: role !== 'buyer', draft_order: false, cancel: false, history: true },
};
const lines = (prices: boolean) => [{ id: 'ol1', line_no: 1, request_line_id: 'r1-l1', description: 'حديد تسليح 12 مم', qty: '12', issued_qty: '12', unit: 'طن',
  unit_price: prices ? '95.00' : null, amount: prices ? '1140.00' : null, delivered: '13', accepted: '12', held: '1', rejected: '0', open: '0' }];
const order = (id: string, number: string, status: ProcOrder['status'], blockers: ProcOrder['gates']['blockers']): ProcOrder => ({
  id, number, status, version: status === 'draft' ? 2 : 3, issued_version: status === 'issued' ? 3 : null, reissue_needed: false, receiving: status === 'issued' ? 'received' : null,
  package_id: 'k1', award_id: 'a1', supplier: SA, project, cost_code: 'CC-100', amount: amount('1140.00', '171.00', '1311.00'), terms_mode: 'custom', deliver_by: day(10),
  gates: { award: 'approved', funding: status === 'draft' ? 'waiting' : 'reserved', legal: status === 'draft' ? 'waiting' : 'cleared', exemption: { exempt: false, why: 'no_limit' }, blockers, ready: blockers.length === 1 && blockers[0] === 'awaiting_file',
    funding_handoff: { id: 'hf', status: status === 'draft' ? 'open' : 'answered', outcome: status === 'draft' ? null : 'reserved', answer: {}, answered_mode: status === 'draft' ? null : 'workspace', receiver_on: params.get('finance') !== 'off', evidence_by: null, evidence_date: null, reason: null },
    legal_handoff: { id: 'hl', status: 'open', outcome: null, answer: {}, answered_mode: null, receiver_on: true, evidence_by: null, evidence_date: null, reason: null } },
  issued_at: status === 'issued' ? new Date().toISOString() : null, issued_by: status === 'issued' ? me : null, created_at: new Date().toISOString(), created_by: me,
  standard_terms: null, current_standard_terms: { id: 't3', version: '3', sha256: 'a'.repeat(64), approved_at: day(-30) }, terms_file_id: 'f-t', delivery_note: 'Gate 2, 7am to 3pm',
  funding_mode: status === 'issued' ? 'reserved' : null, legal_mode: status === 'issued' ? 'cleared' : null, issued_file_id: status === 'issued' ? 'f-i' : null, cancel_reason: null,
  issued_handoff: status === 'issued' ? { id: 'hi', status: 'answered', outcome: 'committed', answered_mode: 'workspace', version: 3 } : null,
  lines: lines(true), versions: [{ version: 2, reason: 'terms changed', by: me, at: new Date().toISOString(), amount: amount('1140.00', '171.00', '1311.00') }],
  variations: [], receipts: status === 'issued' ? [{ id: 'rc1', number: 'GRN-2026-0001', status: 'final', version: 1, delivered_on: day(-1), finalised_at: new Date().toISOString(), finance: { status: 'answered', outcome: 'matching', answered_mode: 'workspace' } }] : [],
  files: [{ id: 'pf1', file_id: 'f-i', kind: 'issued', name: 'PO-2026-0001-v3.pdf', mime_type: 'application/pdf', added_by: me, added_at: new Date().toISOString() }],
  can: { edit: status === 'draft', send: status === 'draft', issue: blockers.length === 1 && blockers[0] === 'awaiting_file', revise: status === 'draft', cancel: status === 'draft', propose_variation: status === 'issued', decide_variation: true, history: true },
});
const ORDERS = [order('o1', 'PO-2026-0001', 'issued', []), order('o2', 'PO-2026-0002', 'draft', ['awaiting_finance', 'awaiting_legal']), order('o3', 'PO-2026-0003', 'draft', ['awaiting_file'])];
const DELIVERY: DeliveryOrder = { id: 'o1', number: 'PO-2026-0001', issued_version: 3, supplier: SA, project, deliver_by: day(10), delivery_note: 'Gate 2', lines: lines(false), complete: false,
  receipts: [{ id: 'rc1', number: 'GRN-2026-0001', status: 'final', version: 1, delivered_on: day(-1) }] };
const RECEIPT: Receipt = { id: 'rc1', number: 'GRN-2026-0001', order: { id: 'o1', number: 'PO-2026-0001', supplier: SA, project }, order_version: 3, status: 'final', version: 1,
  delivered_on: day(-1), delivery_ref: 'DN-77', note: null, created_by: me, created_at: new Date().toISOString(), finalised_by: me, finalised_at: new Date().toISOString(),
  finance: { handoff_id: 'hr', status: 'answered', outcome: 'matching', answered_mode: 'workspace', version: 1, receiver_on: true },
  lines: [{ order_line_id: 'ol1', line_no: 1, description: 'حديد تسليح 12 مم', unit: 'طن', issued_qty: '12', delivered: '13', accepted: '12', held: '1', rejected: '0', reason: 'over_ordered: 1 held' }],
  files: [{ id: 'pf2', file_id: 'f-d', kind: 'delivery', name: 'delivery-note.jpg', mime_type: 'image/jpeg', added_by: me, added_at: new Date().toISOString() }], versions: [],
  can: { edit: false, finalise: false, correct: role === 'manager', history: true } };
const PARTIES: Party[] = [SA, SB].map((s, i) => ({ id: s.id, kind: 'company', name_ar: s.name_ar, name_en: s.name_en, cr_number: s.cr_number, vat_number: s.vat_number, email: null, phone: '0551234567',
  city: 'الرياض', address: null, trade: i === 0 ? { status: 'approved', categories: ['Steel', 'Rebar'], lead_time_days: 14 } : { status: 'provisional' }, status: 'active', version: 1, has_verified_bank: i === 0, updated_at: new Date().toISOString() }));

const ok = async <T,>(name: string, payload: unknown, value: T): Promise<T> => { console.info('[preview]', name, payload); return value; };
const api: ProcApi = {
  today: async () => ({ scope: 'all', workspaces: { procurement: true, finance: params.get('finance') !== 'off', legal: true }, my_requests: { submitted: 1, ordered: 1 },
    to_approve: { requests: 1, awards: 1, variations: 0 }, incoming_repairs: 1, repair_updates_waiting: 0, ready_to_package: 1,
    orders_waiting: [{ id: 'o2', number: 'PO-2026-0002', version: 2, supplier: SA, blockers: ['awaiting_finance', 'awaiting_legal'] }], deliveries_open: 1, held_lines: 1, draft_receipts: 0 }),
  settings: async () => ({ legal_exemption_limit: null, single_source_reason_required: true, order_prefix: 'PO', request_prefix: 'PR', package_prefix: 'RFQ', receipt_prefix: 'GRN', default_vat_rate: '15',
    enabled: true, switch: null, standard_terms: { id: 't3', version: '3', sha256: 'a'.repeat(64), approved_at: day(-30) },
    history: [{ at: new Date().toISOString(), by: me, action: 'changed', details: { legal_exemption_limit: { from: null, to: '5000.00' } }, reason: null }] }),
  saveSettings: (s) => ok('saveSettings', s, null as never),
  projects: async () => [project, { id: 'p2', name: 'فلل تجريبية' }],
  requests: async () => ({ requests: REQUESTS, incoming: [{ id: 'h-in', type: 'pm_repair_buying', status: 'open', opened_by: colleague, can: { answer: true, record_evidence: false },
    payload: { scope: 'Replace the cracked water tank on the roof of building B4', need_by: day(5), approved_cost: '4200.00' } },
    { id: 'h-in-2', type: 'pm_repair_buying', status: 'open', opened_by: me, can: { answer: false, record_evidence: false }, receiver_on: true,
      payload: { scope: 'Fix the gate motor', need_by: day(3) } }], can: { create: true, take_repairs: true, on: true } }),
  request: async (id) => REQUESTS.find((r) => r.id === id) ?? REQUESTS[0]!,
  requestAction: (action, payload) => ok(`request ${action}`, payload, { refused: false }),
  packages: async () => ({ packages: [PACKAGE], ready_requests: [REQUESTS[2]!], can: { create: true, on: true } }),
  package: async () => PACKAGE,
  packageAction: (action, payload) => ok(`package ${action}`, payload, PACKAGE),
  approvals: async () => ({ requests: [REQUESTS[1]!], awards: [{ ...PACKAGE.award!, package: PACKAGE, comparison: PACKAGE.comparison, mine: false }],
    variations: [{ id: 'v1', order: ORDERS[0]!, base_version: 3, changes: [{ line_id: 'l1', description: 'حديد تسليح 12 مم', from_qty: '12', qty: '14', from_unit_price: '95.00', unit_price: '97.50' }],
      reason: 'Level 3 slab needs more rebar', delta_before_vat: '225.00', delta_vat: '33.75', priced: true, proposed_by: colleague, proposed_at: day(-1), mine: false }],
    can: { requests: true, awards: true, on: true } }),
  orders: async () => ({ orders: ORDERS, can: { issue: true, on: true } }),
  order: async (id) => ORDERS.find((o) => o.id === id) ?? ORDERS[0]!,
  orderAction: (action, payload) => ok(`order ${action}`, payload, ORDERS[0]!),
  deliveries: async () => ({ orders: [DELIVERY], can: { receive: true, correct: role === 'manager', on: true } }),
  receipt: async () => RECEIPT,
  receiptAction: (action, payload) => ok(`receipt ${action}`, payload, RECEIPT),
  fileAction: (action, payload) => ok(`file ${action}`, payload, []),
  history: async () => [{ id: 1, at: new Date().toISOString(), by: me, entity: 'order', entity_id: 'o1', action: 'issued', details: {}, reason: null }],
  saveTrade: (party, version, trade) => ok('saveTrade', { party, version, trade }, {}),
  parties: async () => ({ parties: PARTIES, can: { create: true, trade: role !== 'approver', bank: false } }),
  party: async (id) => ({ ...PARTIES.find((p) => p.id === id)!, notes: null, created_by: me, created_at: new Date().toISOString(), updated_by: me, bank: [], can: { edit: true, trade: true, bank: false } }) as PartyDetail,
  saveParty: async (_id, _v, fields) => ok('saveParty', fields, { ...PARTIES[0]!, notes: null, created_by: me, created_at: '', updated_by: me, bank: [], can: { edit: true, trade: true, bank: false }, repeated: false, similar: [] } as never),
  handoff: async (id) => ({ id, can: { record_evidence: true, answer: false } } as never),
  recordEvidence: (id, date, note) => ok('recordEvidence', { id, date, note }, null as never),
  upload: async (file) => `qa-file-${file.name}`,
  openFile: async () => { window.alert('Synthetic file'); },
};

const ROLE_KEYS: Record<string, string[]> = {
  manager: ['today.view', 'requests.view', 'requests.create', 'requests.approve', 'packages.manage', 'awards.approve', 'orders.view', 'orders.issue', 'receiving.inspect', 'receiving.correct', 'history.view', 'settings', 'suppliers.view', 'suppliers.manage'],
  buyer: ['today.view', 'requests.view', 'packages.manage', 'orders.view', 'orders.issue', 'suppliers.view', 'suppliers.manage', 'history.view'],
  approver: ['today.view', 'requests.view', 'requests.approve', 'awards.approve', 'orders.view', 'suppliers.view', 'history.view'],
  requester: ['today.view', 'requests.view', 'requests.create'],
  inspector: ['today.view', 'receiving.inspect'],
};
const access: MyAccess = { user_id: ME, is_owner: false, kinds: [], model_grants: [], workspaces: [{ id: 'pw', kind: 'procurement', name_en: 'Procurement', name_ar: 'المشتريات',
  member: true, can_configure: false, permissions: Object.fromEntries((ROLE_KEYS[role] ?? ROLE_KEYS.manager!).map((k) => [`procurement.${k}`, 'all' as GrantScope])) }] } as MyAccess;
useAccessStore.setState({ me: access, status: 'ready', error: '' });
useAppStore.setState({ initialized: true, currentUserId: ME, language: params.get('lang') === 'en' ? 'en' : 'ar',
  users: [{ id: ME, name_ar: 'مستخدم التجربة', name_en: 'QA user', profile_id: 'qa', is_active: true }],
  profiles: [{ id: 'qa', name: 'QA', is_admin: true, permissions: {} }] } as never);

function Preview() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  return <div dir={isAr ? 'rtl' : 'ltr'} className="p-3">
    <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-charcoal/60">
      <span>Disposable local QA · synthetic data · no backend · role: {role}</span>
      <button className="app-secondary" onClick={() => useAppStore.setState({ language: isAr ? 'en' : 'ar' } as never)}>{isAr ? 'English' : 'العربية'}</button>
    </div>
    <ProcApiContext.Provider value={api}>
      <MemoryRouter initialEntries={[`/procurement/${params.get('section') ?? 'today'}`]}>
        <Routes>
          <Route path="/procurement/:section" element={<ProcurementWorkspace />} />
          <Route path="/procurement" element={<ProcurementWorkspace />} />
        </Routes>
      </MemoryRouter>
    </ProcApiContext.Provider>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
