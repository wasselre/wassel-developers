/**
 * Sample data for the Procurement requests and orders screens on the design standard: labelled, synthetic, and
 * served by a stand-in ProcApi with no network at all. Each action is kept in `calls` for the rendered check, and
 * the few that change what the screen shows (submit, approve, take a repair, issue, save a delivery) change it.
 */
import type { GrantScope, MyAccess } from '@/lib/access/types';
import type { Amount, DeliveryOrder, OrderLine, ProcApi, ProcOrder, ProcRequest, Receipt, Row, Supplier } from '@/lib/procurement/api';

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
    today: () => load(() => ({ scope: 'all', workspaces: { procurement: true, finance: true, legal: true }, my_requests: {}, to_approve: { requests: 1, awards: 0, variations: 0 },
      incoming_repairs: 1, repair_updates_waiting: 0, ready_to_package: 0, orders_waiting: [], deliveries_open: 1, held_lines: 1, draft_receipts: 1 })),
    settings: () => load(() => { throw new Error('not in this preview'); }),
    saveSettings: () => act('saveSettings', null, () => null as never),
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
    packages: () => load(() => { throw new Error('not in this preview'); }),
    package: () => load(() => { throw new Error('not in this preview'); }),
    packageAction: () => act('packageAction', null, () => null as never),
    approvals: () => load(() => { throw new Error('not in this preview'); }),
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
    saveTrade: () => act('saveTrade', null, () => ({})),
    parties: () => load(() => { throw new Error('not in this preview'); }),
    party: () => load(() => { throw new Error('not in this preview'); }),
    saveParty: () => act('saveParty', null, () => null as never),
    handoff: (id) => load(() => ({ id, can: { record_evidence: role === 'manager', answer: false } } as never)),
    recordEvidence: (id, date, note, fileId) => act('recordEvidence', { id, date, note, fileId }, () => null as never),
    upload: async (file) => { calls.push({ name: 'upload', payload: file.name }); return `qa-file-${file.name}`; },
    openFile: async (fileId) => { calls.push({ name: 'openFile', payload: fileId }); },
  };
  return { api, calls, access: procAccess(role), me };
}
