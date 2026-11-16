/**
 * Sample data for the Procurement screens on the design standard (every section of the workspace): labelled, synthetic, and
 * served by a stand-in ProcApi with no network at all. Each action is kept in `calls` for the rendered check, and
 * the few that change what the screen shows (submit, approve, take a repair, issue, save a delivery) change it.
 */
import type { GrantScope, MyAccess } from '@/lib/access/types';
import type { Party } from '@/lib/parties/api';
import type { Amount, Award, ComparedQuote, DeliveryOrder, OrderLine, ProcApi, ProcOrder, ProcPackage, ProcRequest, ProcSettings, Receipt, Row, Supplier } from '@/lib/procurement/api';

export type ProcStatus = 'ready' | 'loading' | 'failed' | 'empty';
export type ProcRole = 'manager' | 'buyer' | 'approver' | 'requester' | 'inspector';

export interface ProcCall { name: string; payload: unknown }

const DAY = 86_400_000;
const day = (n: number, now: number) => new Date(now + n * DAY).toISOString().slice(0, 10);
const me = { id: 'proc-qa-me', name: 'مستخدم التجربة', name_en: 'Sample user' };
const colleague = { id: 'proc-qa-2', name: 'زميل تجريبي', name_en: 'Sample colleague' };
const amount = (b: string, v: string, tot: string): Amount => ({ before_vat: b, vat_rate: '15.00', vat: v, total: tot });
const supplier = (id: string, ar: string, en: string, trade: Supplier['trade_status'] = 'approved'): Supplier =>
  ({ id, name_ar: ar, name_en: en, cr_number: '1010000001', vat_number: '300000000000003', status: 'active', trade_status: trade });

export const SAMPLE_SUPPLIER = supplier('s1', 'شركة الحديد التجريبية', 'Sample Steel Co');
const SB = supplier('s2', 'مؤسسة المعادن التجريبية للتجارة والمقاولات العامة', 'Sample Metals Trading & General Contracting Est', 'provisional');
const project = { id: 'p1', name: 'برج تجريبي' };
const PROJECTS = [project, { id: 'p2', name: 'فلل تجريبية' }, { id: 'p3', name: 'مجمع تجريبي' }];

const ROLE_KEYS: Record<ProcRole, string[]> = {
  manager: ['today.view', 'requests.view', 'requests.create', 'requests.approve', 'packages.manage', 'awards.approve', 'orders.view', 'orders.issue', 'receiving.inspect', 'receiving.correct', 'history.view', 'settings', 'suppliers.view', 'suppliers.manage'],
  buyer: ['today.view', 'requests.view', 'packages.manage', 'orders.view', 'orders.issue', 'suppliers.view', 'suppliers.manage', 'history.view'],
  approver: ['today.view', 'requests.view', 'requests.approve', 'awards.approve', 'orders.view', 'suppliers.view', 'history.view'],
  requester: ['today.view', 'requests.view', 'requests.create'],
  inspector: ['today.view', 'receiving.inspect'],
};

export function procAccess(role: ProcRole): MyAccess {
  return {
    user_id: me.id, is_owner: false, kinds: [], model_grants: [],
    workspaces: [{ id: 'pw', kind: 'procurement', name_en: 'Procurement', name_ar: 'المشتريات', member: true, can_configure: false,
      permissions: Object.fromEntries(ROLE_KEYS[role].map((k) => [`procurement.${k}`, 'all' as GrantScope])) }],
  } as unknown as MyAccess;
}

export function buildProcFixture({ status = 'ready', role = 'manager', fail = false, now = Date.now() }: { status?: ProcStatus; role?: ProcRole; fail?: boolean; now?: number } = {}) {
  const calls: ProcCall[] = [];
  const approver = role === 'manager' || role === 'approver';
  const creator = role === 'manager' || role === 'requester';
  const request = (id: string, number: string, title: string, stage: ProcRequest['stage'], extra: Partial<ProcRequest> = {}): ProcRequest => ({
    id, number, title, origin: 'site', project, building: 'B2', unit_label: null, cost_code: 'CC-100', need_by: day(20, now),
    status: stage === 'draft' || stage === 'submitted' || stage === 'rejected' || stage === 'cancelled' ? stage : 'approved', stage, version: 2,
    requested_by: colleague, created_by: colleague, created_at: new Date(now - 3 * DAY).toISOString(), submitted_at: new Date(now - 2 * DAY).toISOString(),
    approved_by: stage === 'submitted' || stage === 'draft' ? null : me, approved_at: null, approval_mode: 'procurement', decision_note: null, cancel_reason: null,
    lines: [{ id: `${id}-l1`, line_no: 1, description: 'حديد تسليح 12 مم', qty: '12', unit: 'طن', notes: null }, { id: `${id}-l2`, line_no: 2, description: 'أسلاك ربط', qty: '40', unit: 'لفة', notes: null }],
    repair: null, notes: 'ملاحظة تجريبية', files: [{ id: `${id}-f`, file_id: 'f-spec', kind: 'specification', name: 'specification.pdf', mime_type: 'application/pdf', added_by: colleague, added_at: new Date(now - DAY).toISOString() }],
    can: { edit: creator && stage === 'draft', set_cost: role === 'manager' || role === 'buyer', submit: creator && stage === 'draft', approve: approver && stage === 'submitted', cancel: creator && ['draft', 'submitted', 'approved'].includes(stage), sync_repair: role === 'manager', history: role !== 'requester' },
    ...extra,
  });
  const requests: ProcRequest[] = status === 'empty' ? [] : [
    request('r1', 'PR-2026-0001', 'حديد تسليح للدور الثالث', 'ordered', { package: { id: 'k1', number: 'RFQ-2026-0001' }, order: { id: 'o1', number: 'PO-2026-0001', status: 'issued' } }),
    request('r2', 'PR-2026-0002', 'أكياس إسمنت لسقف المنصة، بعنوان طويل يلتف على الجوال حتى يظهر كاملاً', 'submitted'),
    request('r3', 'PR-2026-0003', 'استبدال مكيف الردهة', 'approved', { origin: 'repair', cost_code: null,
      notes: 'التكلفة المعتمدة في إدارة الأملاك: 11,500.00 ر.س شامل الضريبة\nApproved cost in Property management: SAR 11,500.00 with VAT',
      repair: { repair_id: 'pm1', handoff_id: 'h-r', handoff_status: 'answered', outcome: 'request_created', wanted: 'ordered', pending_update: true } }),
    request('r4', 'PR-2026-0004', 'دهانات الواجهة', 'draft', { need_by: day(-3, now), requested_by: me, created_by: me }),
  ];
  const incoming: Row[] = status === 'empty' ? [] : [
    { id: 'h-in', type: 'pm_repair_buying', status: 'open', opened_by: colleague, can: { answer: true, record_evidence: false },
      payload: { scope: 'استبدال خزان الماء المتشقق على سطح المبنى B4', need_by: day(5, now) } },
    { id: 'h-in-2', type: 'pm_repair_buying', status: 'open', opened_by: me, can: { answer: false, record_evidence: false }, receiver_on: true,
      payload: { scope: 'إصلاح محرك البوابة', need_by: day(3, now) } },
  ];
  const lines = (prices: boolean, open = '0'): OrderLine[] => [{ id: 'ol1', line_no: 1, request_line_id: 'r1-l1', description: 'حديد تسليح 12 مم', qty: '12', issued_qty: '12', unit: 'طن',
    unit_price: prices ? '95.00' : null, amount: prices ? '1140.00' : null, delivered: '13', accepted: '12', held: '1', rejected: '0', open }];
  const order = (id: string, number: string, st: ProcOrder['status'], blockers: ProcOrder['gates']['blockers'], extra: Partial<ProcOrder> = {}): ProcOrder => ({
    id, number, status: st, version: st === 'draft' ? 2 : 3, issued_version: st === 'issued' ? 3 : null, reissue_needed: false, receiving: st === 'issued' ? 'partly_received' : null,
    package_id: 'k1', award_id: 'a1', supplier: SAMPLE_SUPPLIER, project, cost_code: 'CC-100', amount: amount('1140.00', '171.00', '1311.00'), terms_mode: 'custom', deliver_by: day(10, now),
    gates: { award: 'approved', funding: st === 'draft' ? 'waiting' : 'reserved', legal: st === 'draft' ? 'waiting' : 'cleared', exemption: { exempt: false, why: 'no_limit' }, blockers,
      ready: blockers.length === 1 && blockers[0] === 'awaiting_file',
      funding_handoff: { id: 'hf', status: st === 'draft' ? 'open' : 'answered', outcome: st === 'draft' ? null : 'reserved', answer: {}, answered_mode: st === 'draft' ? null : 'workspace', receiver_on: id !== 'o2', evidence_by: null, evidence_date: null, reason: null },
      legal_handoff: { id: 'hl', status: 'open', outcome: null, answer: {}, answered_mode: null, receiver_on: true, evidence_by: null, evidence_date: null, reason: null } },
    issued_at: st === 'issued' ? new Date(now - 5 * DAY).toISOString() : null, issued_by: st === 'issued' ? me : null, created_at: new Date(now - 9 * DAY).toISOString(), created_by: me,
    standard_terms: null, current_standard_terms: { id: 't3', version: '3', sha256: 'a'.repeat(64), approved_at: day(-30, now) }, terms_file_id: 'f-t', delivery_note: 'البوابة 2، من 7 صباحاً إلى 3 عصراً',
    funding_mode: st === 'issued' ? 'reserved' : null, legal_mode: st === 'issued' ? 'cleared' : null, issued_file_id: st === 'issued' ? 'f-i' : null, cancel_reason: null,
    issued_handoff: st === 'issued' ? { id: 'hi', status: 'answered', outcome: 'committed', answered_mode: 'workspace', version: 3 } : null,
    lines: lines(true), versions: [{ version: 2, reason: 'تغيّرت الشروط', by: me, at: new Date(now - 6 * DAY).toISOString(), amount: amount('1140.00', '171.00', '1311.00') }],
    variations: st === 'issued' ? [{ id: 'v1', base_version: 3, changes: [], reason: 'سقف الدور الثالث يحتاج حديداً أكثر', delta_before_vat: '225.00', priced: true, status: 'proposed',
      proposed_by: colleague, proposed_at: new Date(now - DAY).toISOString(), decided_by: null, decided_at: null, decision_note: null, applied_version: null }] : [],
    receipts: st === 'issued' ? [{ id: 'rc1', number: 'GRN-2026-0001', status: 'final', version: 1, delivered_on: day(-1, now), finalised_at: new Date(now - DAY).toISOString(), finance: { status: 'answered', outcome: 'matching', answered_mode: 'workspace' } }] : [],
    files: [{ id: 'pf1', file_id: 'f-i', kind: 'issued', name: `${number}-v3.pdf`, mime_type: 'application/pdf', added_by: me, added_at: new Date(now - 5 * DAY).toISOString() }],
    can: { edit: st === 'draft' && role !== 'approver', send: st === 'draft' && id === 'o2' && role !== 'approver', issue: blockers.length === 1 && blockers[0] === 'awaiting_file' && role !== 'approver',
      revise: st === 'draft' && role !== 'approver', cancel: st === 'draft' && role !== 'approver', propose_variation: st === 'issued' && role !== 'approver', decide_variation: approver, history: true },
    ...extra,
  });
  const orders: ProcOrder[] = status === 'empty' ? [] : [
    order('o1', 'PO-2026-0001', 'issued', [], { deliver_by: day(-2, now) }),
    order('o2', 'PO-2026-0002', 'draft', ['awaiting_finance', 'awaiting_legal']),
    order('o3', 'PO-2026-0003', 'draft', ['awaiting_file']),
    order('o4', 'PO-2026-0004', 'draft', ['legal_changes_required'], { supplier: SB }),
  ];
  const deliveries: DeliveryOrder[] = status === 'empty' ? [] : [
    { id: 'o1', number: 'PO-2026-0001', issued_version: 3, supplier: SAMPLE_SUPPLIER, project, deliver_by: day(-2, now), delivery_note: 'البوابة 2', lines: lines(false, '4'), complete: false,
      receipts: [{ id: 'rc1', number: 'GRN-2026-0001', status: 'final', version: 1, delivered_on: day(-1, now) }, { id: 'rc2', number: 'GRN-2026-0002', status: 'draft', version: 1, delivered_on: day(0, now) }] },
    { id: 'o5', number: 'PO-2026-0005', issued_version: 1, supplier: SB, project: PROJECTS[1]!, deliver_by: day(12, now), delivery_note: null, lines: lines(false, '12'), complete: false, receipts: [] },
  ];
  const receipt = (id: string, number: string, st: Receipt['status']): Receipt => ({
    id, number, order: { id: 'o1', number: 'PO-2026-0001', supplier: SAMPLE_SUPPLIER, project }, order_version: 3, status: st, version: 1,
    delivered_on: day(st === 'draft' ? 0 : -1, now), delivery_ref: 'DN-77', note: null, created_by: me, created_at: new Date(now - DAY).toISOString(), finalised_by: st === 'final' ? me : null, finalised_at: st === 'final' ? new Date(now - DAY).toISOString() : null,
    finance: st === 'final' ? { handoff_id: 'hr', status: 'answered', outcome: 'matching', answered_mode: 'workspace', version: 1, receiver_on: true } : null,
    lines: [{ order_line_id: 'ol1', line_no: 1, description: 'حديد تسليح 12 مم', unit: 'طن', issued_qty: '12', delivered: '13', accepted: '12', held: '1', rejected: '0', reason: 'الزيادة محجوزة' }],
    files: [{ id: `${id}-f`, file_id: 'f-d', kind: 'delivery', name: 'delivery-note.jpg', mime_type: 'image/jpeg', added_by: me, added_at: new Date(now - DAY).toISOString() }], versions: [],
    can: st === 'draft' ? { edit: role === 'manager' || role === 'inspector', finalise: role === 'manager' || role === 'inspector', correct: false, history: true } : { edit: false, finalise: false, correct: role === 'manager', history: true },
  });
  const receipts: Record<string, Receipt> = { rc1: receipt('rc1', 'GRN-2026-0001', 'final'), rc2: receipt('rc2', 'GRN-2026-0002', 'draft') };


  // ---- Today, packages, approvals, suppliers and settings (the workspace's other sections)
  const empty = status === 'empty';
  const today = () => ({
    scope: 'all' as const, workspaces: { procurement: true, finance: !empty, legal: true },
    my_requests: empty ? {} : { draft: 1, submitted: 2 },
    to_approve: { requests: empty ? 0 : 1, awards: empty ? 0 : 1, variations: 0 },
    incoming_repairs: empty ? 0 : 1, repair_updates_waiting: 0, ready_to_package: empty ? 0 : 2,
    orders_waiting: empty ? [] : [{ id: 'o2', number: 'PO-2026-0002', version: 2, supplier: SAMPLE_SUPPLIER, blockers: ['awaiting_finance', 'awaiting_legal'] as ProcOrder['gates']['blockers'] },
      { id: 'o3', number: 'PO-2026-0003', version: 2, supplier: SB, blockers: ['awaiting_file'] as ProcOrder['gates']['blockers'] }],
    deliveries_open: empty ? 0 : 1, held_lines: empty ? 0 : 1, draft_receipts: empty ? 0 : 1,
  });
  const quote = (id: string, sup: Supplier, version: number, b: string, v: string, tot: string, extra: Partial<ComparedQuote> = {}): ComparedQuote => ({
    quote_id: id, supplier: sup, version_no: version, scope_version: 2, on_current_scope: true, vat_basis: 'exclusive', lead_time_days: 7,
    valid_until: day(14, now), received_on: day(-2, now), reference: `Q-${id}`, exclusions: null, original_file_id: `f-${id}`, amount: amount(b, v, tot),
    adjustments_total: '0.00', compared_before_vat: b, missing_lines: 0, lowest: false, adjustments: [],
    lines: { 'r1-l1': { unit_price_quoted: '95', unit_price: '95.00', amount: '1140.00', note: null }, 'r1-l2': { unit_price_quoted: '2', unit_price: '2.00', amount: '80.00', note: null } },
    ...extra,
  });
  const quotes: ComparedQuote[] = [
    quote('q1', SAMPLE_SUPPLIER, 2, '1220.00', '183.00', '1403.00', { lowest: true }),
    quote('q2', SB, 1, '1180.00', '177.00', '1357.00', { missing_lines: 1, vat_basis: 'inclusive', exclusions: 'النقل إلى الموقع على المشتري',
      adjustments_total: '60.00', compared_before_vat: '1240.00',
      adjustments: [{ id: 'adj1', request_line_id: null, amount: '60.00', reason: 'النقل غير مشمول في العرض', by: me, at: new Date(now - DAY).toISOString(), withdrawn_at: null, withdraw_reason: null }],
      lines: { 'r1-l1': { unit_price_quoted: '98.33', unit_price: '98.33', amount: '1180.00', note: null }, 'r1-l2': { unit_price_quoted: null, unit_price: null, amount: null, note: null } } }),
  ];
  const award = (st: Award['status']): Award => ({
    id: 'a1', package_id: 'k1', scope_version: 2, quote_id: 'q1', quote_version: 2, supplier: SAMPLE_SUPPLIER, status: st, reason: 'أقل عرض كامل',
    single_source: false, single_source_reason: null, recommended_by: colleague, recommended_at: new Date(now - DAY).toISOString(),
    decided_by: st === 'approved' ? me : null, decided_at: null, decision_note: null, void_reason: null, current: true,
  });
  // PR-UI-2: a package's permissions follow the server's (app_private.proc_package_json, 20261111141200): recommend only
  // while no award stands, decide only a recommended award (procurement.awards.approve), draft the order only from an
  // approved one with no order yet (procurement.orders.issue and orders.view).
  const manages = role === 'manager' || role === 'buyer';
  const approvesAwards = role === 'manager' || role === 'approver';
  const issuesOrders = role === 'manager' || role === 'buyer';
  const pkg = (id: string, number: string, title: string, st: ProcPackage['status'], extra: Partial<ProcPackage> = {}): ProcPackage => {
    const base: ProcPackage = {
      id, number, title, project, cost_code: 'CC-100', scope_version: 2, status: st, version: 3, cancel_reason: null,
      requests: [{ id: 'r1', number: 'PR-2026-0001', title: 'حديد تسليح للدور الثالث', origin: 'site', requested_by: colleague }],
      quotes_count: 2, award: null, order: null, created_by: me, created_at: new Date(now - 6 * DAY).toISOString(),
      scopes: [{ version: 1, file_id: null, note: 'النطاق الأول', reason: null, request_ids: ['r1'], by: me, at: new Date(now - 6 * DAY).toISOString() },
        { version: 2, file_id: 'f-scope', note: 'أضيفت أسلاك الربط', reason: 'نقص في الطلب', request_ids: ['r1'], by: me, at: new Date(now - 4 * DAY).toISOString() }],
      comparison: { lines: [{ request_line_id: 'r1-l1', request_id: 'r1', request_number: 'PR-2026-0001', line_no: 1, description: 'حديد تسليح 12 مم', qty: '12', unit: 'طن' },
        { request_line_id: 'r1-l2', request_id: 'r1', request_number: 'PR-2026-0001', line_no: 2, description: 'أسلاك ربط', qty: '40', unit: 'لفة' }], quotes },
      quote_history: [{ id: 'q0', supplier: SAMPLE_SUPPLIER, version_no: 1, scope_version: 1, status: 'superseded', received_on: day(-5, now), amount: amount('1250.00', '187.50', '1437.50'), withdraw_reason: null, recorded_by: me, recorded_at: new Date(now - 5 * DAY).toISOString() }],
      awards: [{ ...award('void'), id: 'a0', quote_version: 1, scope_version: 1, void_reason: 'scope_changed', current: false }],
      files: [{ id: 'kf1', file_id: 'f-scope', kind: 'scope', name: 'scope-v2.pdf', mime_type: 'application/pdf', added_by: me, added_at: new Date(now - 4 * DAY).toISOString() }],
      ...extra,
    };
    const a = base.award;
    const o = base.order;
    const open = base.status === 'open';
    base.can = {
      edit: manages && open, quote: manages && open && o?.status !== 'issued', recommend: manages && open && !a,
      withdraw_award: manages && Boolean(a) && o?.status !== 'issued', decide_award: approvesAwards && a?.status === 'recommended',
      draft_order: issuesOrders && a?.status === 'approved' && !o, cancel: manages && open && !o, history: true,
    };
    return base;
  };
  const packages: ProcPackage[] = empty ? [] : [
    // Quotes in, no award yet: the officer recommends one.
    pkg('k1', 'RFQ-2026-0001', 'حديد الدور الثالث', 'open'),
    // A recommended award: «الخطوة التالية» is the approver's «اعتماد الترسية».
    pkg('k3', 'RFQ-2026-0003', 'أبواب الشقق', 'open', { award: award('recommended') }),
    // An approved award with no order: «الخطوة التالية» is «إعداد أمر الشراء».
    pkg('k4', 'RFQ-2026-0004', 'تكييف الردهة', 'open', { award: award('approved') }),
    pkg('k2', 'RFQ-2026-0002', 'أعمال الدهان الخارجي للواجهة الشمالية والجنوبية، بعنوان طويل يلتف على الجوال', 'ordered',
      { award: { ...award('approved'), supplier: SB }, order: { id: 'o1', number: 'PO-2026-0001', status: 'issued', version: 3 }, quotes_count: 1 }),
  ];
  const approvalsData = () => ({
    requests: empty ? [] : [requests.find((r) => r.id === 'r2')!],
    awards: empty ? [] : [{ ...award('recommended'), package: packages[1]!, comparison: packages[1]!.comparison, mine: false },
      { ...award('recommended'), id: 'a2', package: { ...packages[1]!, id: 'k5', number: 'RFQ-2026-0005', title: 'أبواب المداخل' }, comparison: packages[1]!.comparison, mine: true, current: false }],
    variations: empty ? [] : [{ id: 'v1', order: orders[0]!, base_version: 3, delta_before_vat: '225.00', delta_vat: '33.75', reason: 'سقف الدور الثالث يحتاج حديداً أكثر', proposed_by: colleague, mine: false,
      changes: [{ description: 'حديد تسليح 12 مم', from_qty: '12', qty: '14', from_unit_price: '95.00', unit_price: '95.00' }, { new: { description: 'كراسي حديد', qty: '100', unit_price: '0.75' } }] }],
    can: { requests: approver, awards: approver, on: true },
  });
  const settingsData: ProcSettings = {
    legal_exemption_limit: '50000.00', single_source_reason_required: true, order_prefix: 'PO', request_prefix: 'PR', package_prefix: 'RFQ', receipt_prefix: 'GRN',
    default_vat_rate: '15', enabled: true, switch: { reason: 'تشغيل أول', changed_at: new Date(now - 30 * DAY).toISOString(), changed_by: me },
    standard_terms: { id: 't3', version: '3', sha256: 'a'.repeat(64), approved_at: day(-30, now) },
    history: [{ at: new Date(now - 2 * DAY).toISOString(), by: me, action: 'changed', details: { legal_exemption_limit: { from: null, to: '50000.00' }, single_source_reason_required: { from: false, to: true } }, reason: null }],
  };
  const party = (id: string, ar: string, en: string, trade: Row, extra: Partial<Party> = {}): Party => ({
    id, kind: 'company', name_ar: ar, name_en: en, cr_number: '1010000001', vat_number: '300000000000003', email: null, phone: '0500001234', city: 'الرياض', address: null,
    trade, has_verified_bank: false, status: 'active', version: 2, ...extra,
  } as unknown as Party);
  const parties: Party[] = empty ? [] : [
    party('s1', 'شركة الحديد التجريبية', 'Sample Steel Co', { status: 'approved', categories: ['حديد', 'خرسانة'], lead_time_days: 7, payment_terms_days: 30, contact_name: 'مسؤول تجريبي', contact_phone: '0500001234' }, { has_verified_bank: true } as Partial<Party>),
    party('s2', 'مؤسسة المعادن التجريبية للتجارة والمقاولات العامة', 'Sample Metals Trading & General Contracting Est', { status: 'provisional', categories: ['معادن'] }),
    party('s3', 'مصنع الدهانات التجريبي', 'Sample Paints Factory', { status: 'suspended', status_reason: 'تأخر في التوريد مرتين' }, { cr_number: null }),
  ];

  const pending = new Promise<never>(() => undefined);
  const load = async <T,>(value: () => T): Promise<T> => {
    await new Promise((resolve) => setTimeout(resolve, 60));
    if (status === 'loading') return pending;
    if (status === 'failed') throw new Error('Failed to fetch');
    return value();
  };
  const act = async <T,>(name: string, payload: unknown, value: () => T): Promise<T> => {
    calls.push({ name, payload });
    await new Promise((resolve) => setTimeout(resolve, 120));
    if (fail) throw new Error('stale_version: changed since it was opened');
    return value();
  };
  const find = <T extends { id: string }>(list: T[], id: string) => list.find((x) => x.id === id) ?? list[0]!;

  const api: ProcApi = {
    today: () => load(today),
    settings: () => load(() => settingsData),
    saveSettings: (payload) => act('saveSettings', payload, () => { Object.assign(settingsData, payload); return settingsData; }),
    projects: () => load(() => PROJECTS),
    requests: (filters) => {
      calls.push({ name: 'requests', payload: filters });
      return load(() => {
        const q = String(filters.search ?? '').trim();
        const list = requests.filter((r) => (!filters.mine || r.requested_by?.id === me.id) && (filters.closed || !['cancelled', 'rejected'].includes(r.stage))
          && (!q || r.number.includes(q) || r.title.includes(q) || (r.cost_code ?? '').includes(q)));
        return { requests: list, incoming: [...incoming], can: { create: creator, take_repairs: role === 'manager' || role === 'buyer', on: true } };
      });
    },
    request: (id) => load(() => find(requests, id)),
    requestAction: (action, payload) => act(`request ${action}`, payload, () => {
      const r = requests.find((x) => x.id === payload.id);
      if (action === 'submit' && r) Object.assign(r, { stage: 'submitted', status: 'submitted', can: { ...r.can!, submit: false, edit: false, approve: approver } });
      if (action === 'approve' && r) Object.assign(r, { stage: 'approved', status: 'approved', approved_by: me, can: { ...r.can!, approve: false } });
      if (action === 'take_repair') {
        const at = incoming.findIndex((h) => h.id === payload.handoff_id);
        if (at >= 0) incoming.splice(at, 1);
        // As proc_repair_take: the new request comes back, waiting for its project and cost code.
        const made = request('r6', 'PR-2026-0006', 'استبدال خزان الماء المتشقق على سطح المبنى B4', 'approved', { origin: 'repair', cost_code: null, need_by: day(5, now) });
        requests.unshift(made);
        return { taken: true, repeated: false, request: made };
      }
      if (action === 'save' && !payload.id) {
        // As proc_request_json: the saved draft comes back with its id.
        const made = request('r5', 'PR-2026-0005', String(payload.title ?? ''), 'draft', { requested_by: me, created_by: me, need_by: null });
        requests.unshift(made);
        return made as unknown as Row;
      }
      if (action === 'save' && r) return r as unknown as Row;
      return { refused: false };
    }),
    packages: (filters) => {
      calls.push({ name: 'packages', payload: filters });
      return load(() => ({ packages: packages.filter((k) => filters.closed || k.status === 'open' || k.status === 'ordered'), ready_requests: empty ? [] : [requests.find((r) => r.id === 'r3')!],
        can: { create: role === 'manager' || role === 'buyer', on: true } }));
    },
    package: (id) => load(() => find(packages, id)),
    packageAction: (action, payload) => act(`package ${action}`, payload, () => find(packages, String(payload.id ?? payload.package_id ?? 'k1'))),
    approvals: () => load(approvalsData),
    orders: (filters) => {
      calls.push({ name: 'orders', payload: filters });
      return load(() => ({ orders: orders.filter((o) => filters.closed || o.status !== 'cancelled'), can: { issue: true, on: true } }));
    },
    order: (id) => load(() => find(orders, id)),
    orderAction: (action, payload) => act(`order ${action}`, payload, () => {
      const o = orders.find((x) => x.id === payload.order_id);
      if (action === 'issue' && o) Object.assign(o, { status: 'issued', issued_version: o.version, issued_by: me, issued_at: new Date(now).toISOString(), gates: { ...o.gates, blockers: [] }, can: { ...o.can!, issue: false, edit: false, revise: false, cancel: false } });
      return o ?? orders[0]!;
    }),
    deliveries: (filters) => {
      calls.push({ name: 'deliveries', payload: filters });
      return load(() => ({ orders: deliveries.filter((o) => filters.complete || !o.complete), can: { receive: true, correct: role === 'manager', on: true } }));
    },
    receipt: (id) => load(() => receipts[id] ?? receipts.rc1!),
    receiptAction: (action, payload) => act(`receipt ${action}`, payload, () => {
      if (action === 'save' && !payload.id) {
        const made = receipt('rc3', 'GRN-2026-0003', 'draft');
        receipts.rc3 = made;
        deliveries[0]!.receipts.push({ id: 'rc3', number: made.number, status: 'draft', version: 1, delivered_on: made.delivered_on });
        return made;
      }
      const r = receipts[String(payload.id)] ?? receipts.rc1!;
      if (action === 'finalise') {
        Object.assign(r, { status: 'final', can: { edit: false, finalise: false, correct: role === 'manager', history: true } });
        // The new delivery of PO-2026-0001 brings every line to what was ordered: the order leaves the open list.
        if (r.id === 'rc3') Object.assign(deliveries[0]!, { complete: true, lines: lines(false, '0') });
      }
      if (action === 'discard') Object.assign(r, { status: 'void', can: { edit: false, finalise: false, correct: false, history: true } });
      return r;
    }),
    fileAction: (action, payload) => act(`file ${action}`, payload, () => []),
    history: (entity, id) => load(() => [{ id: 1, at: new Date(now - 2 * 3_600_000).toISOString(), by: me, entity, entity_id: id, action: 'created', details: {}, reason: null }]),
    saveTrade: (partyId, version, trade) => act('saveTrade', { partyId, version, trade }, () => ({})),
    parties: (search) => {
      calls.push({ name: 'parties', payload: search });
      return load(() => ({ parties: parties.filter((p) => !search || `${p.name_ar} ${p.name_en} ${p.cr_number ?? ''}`.includes(search)),
        can: { create: role === 'manager' || role === 'buyer', trade: role === 'manager' || role === 'buyer', bank: false } }));
    },
    party: (id) => load(() => find(parties, id) as never),
    saveParty: (id, version, fields) => act('saveParty', { id, version, fields }, () => ({ ...(parties[0] as object), repeated: false, similar: [] }) as never),
    handoff: (id) => load(() => ({ id, can: { record_evidence: role === 'manager', answer: false } } as never)),
    recordEvidence: (id, date, note, fileId) => act('recordEvidence', { id, date, note, fileId }, () => null as never),
    upload: async (file) => { calls.push({ name: 'upload', payload: file.name }); return `qa-file-${file.name}`; },
    openFile: async (fileId) => { calls.push({ name: 'openFile', payload: fileId }); },
  };
  return { api, calls, access: procAccess(role), me };
}
