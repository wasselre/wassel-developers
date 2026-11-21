/**
 * Sample data for the Finance Bills and Payments screens on the design standard (dev only, no network). Every name,
 * number and account here is made up. Built from src/dev/financePreview.tsx's synthetic company, with a role switch
 * that changes what the database says each person may do, as the real calls do.
 */
import {lineAmount,toHalalas,fromHalalas,vatPreview} from '@/lib/finance/money';
import type { Amount, BillDetail, BillRow, FinApi, FinanceSettings, PayableBill, PaymentRequest } from '@/lib/finance/api';
import type { Handoff } from '@/lib/handoffs/api';
import type { Party } from '@/lib/parties/api';

export type FinanceRole = 'manager' | 'ap' | 'treasury';
export type FinanceStatus = 'ready' | 'loading' | 'empty' | 'failed' | 'no-access';

export interface FinanceFixtureOptions {
  role?: FinanceRole;
  paymentCase?:string;
  correctionCase?:string;
  status?: FinanceStatus;
  procurementLive?: boolean;
  /** The bills call returns its full 200 rows (the server's cap), for the «200+» line. */
  manyBills?: boolean;
  /** Only the inbox call fails (the list loads). */
  failInbox?: boolean;
  /** Every write is refused with the database's words. */
  refuseWrites?: boolean;
  /** Each call by name, for the rendered check and the tests. */
  calls?: Array<{ name: string; args: unknown[] }>;
  now?: Date;
}

export const ME = 'preview-user';
const OTHER = 'preview-colleague';

export function buildFinanceFixture(options: FinanceFixtureOptions = {}) {
  const role = options.role ?? 'manager';
  const status = options.status ?? 'ready';
  const procurementLive = options.procurementLive ?? true;
  const calls = options.calls ?? [];
  const nowDate = options.now ?? new Date();
  const now = nowDate.toISOString();
  const day = (n: number) => new Date(nowDate.getTime() + n * 86400000).toISOString().slice(0, 10);
  const me = { id: ME, name: 'مستخدم المعاينة', name_en: 'Preview user' };
  const other = { id: OTHER, name: 'زميل المعاينة', name_en: 'Preview colleague' };
  const amt = (b: string, r: string, v: string, t: string): Amount => ({ before_vat: b, vat_rate: r, vat: v, total: t });
  const code = (c: string, ar: string, en: string) => ({ id: `cc-${c}`, code: c, name_ar: ar, name_en: en, status: 'active' as const, version: 1 });
  const CODES = [code('CIV-01', 'أعمال مدنية', 'Civil works'), code('MEP-02', 'أعمال كهروميكانيكية', 'Mechanical and electrical'), code('MNT-03', 'صيانة', 'Maintenance')];
  const party = (id: string, ar: string, en: string, verified: boolean): Party => ({ id, kind: 'company', name_ar: ar, name_en: en, cr_number: '1010000001', vat_number: '300000000000013',
    email: null, phone: null, city: 'Riyadh', address: null, trade: {}, status: 'active', version: 1, has_verified_bank: verified, updated_at: now });
  const S1 = party('s1', 'شركة الألواح التجريبية', 'Sample Panels Co.', true);
  const S2 = party('s2', 'مؤسسة التبريد التجريبية', 'Sample Cooling Est.', false);
  const label = (p: Party) => ({ id: p.id, name_ar: p.name_ar, name_en: p.name_en, cr_number: p.cr_number, vat_number: p.vat_number, status: p.status });
  const project = { id: 'p1', name: 'مشروع تجريبي' };
  const handoff = (id: string, type: string, payload: Record<string, unknown>, extra: Partial<Handoff> = {}): Handoff => ({
    id, type, label_ar: type, label_en: type, from_kind: 'procurement', to_kind: 'finance', source_table: 'app_proc_orders', source_id: `src-${id}`, source_version: 1,
    payload, status: 'open', outcome: null, answer: {}, target_table: null, target_id: null, answered_mode: null, evidence: null, refusal_code: null, reason: null,
    opened_by: other, opened_at: now, closed_by: null, closed_at: null, version: 1, receiver_on: true, can: { record_evidence: false, answer: true }, ...extra });
  const billRow = (id: string, ref: string, st: BillRow['status'], a: Amount, extra: Partial<BillRow> = {}): BillRow => ({
    id, ref, supplier: label(S1), bill_number: `INV-${ref.slice(-3)}`, bill_date: day(-9), due_date: day(21), project, cost_code: CODES[0]!, source: 'order', manual: false,
    order_id: 'o1', order_number: 'PO-0001', status: st, amount: a, version_no: 1, open_holds: st === 'on_hold' ? 1 : 0, hold_kinds: st === 'on_hold' ? ['quantity'] : [],
    paid: '0.00', registered_by: other, registered_at: now, version: 1, ...extra });
  const BILLS: BillRow[] = status === 'empty' ? [] : [
    billRow('b2', 'FB-000002', 'ready', amt('4000.00', '15.00', '600.00', '4600.00'), { supplier: label(S2), source: 'repair', order_id: null, order_number: null, cost_code: CODES[2]! }),
    billRow('b1', 'FB-000001', 'on_hold', amt('10000.00', '15.00', '1500.00', '11500.00')),
    billRow('b3', 'FB-000003', 'approved', amt('500.00', '15.00', '75.00', '575.00'), { source: 'repair', order_id: null, order_number: null, due_date: day(-3), repair_cost_now: '690.00', repair_cost_below: false }),
    billRow('b4', 'FB-000004', 'part_paid', amt('4000.00', '0.00', '0.00', '4000.00'), { paid: '2000.00', manual: true, source: 'manual', order_id: null, order_number: null }),
    billRow('b5', 'FB-000005', 'paid', amt('1000.00', '15.00', '150.00', '1150.00'), { paid: '1150.00' }),
    ...(options.manyBills ? Array.from({ length: 195 }, (_, i) => billRow(`m${i}`, `FB-1${String(i).padStart(5, '0')}`, 'paid', amt('100.00', '15.00', '15.00', '115.00'), { paid: '115.00' })) : []),
  ];
  const can = {
    register: role !== 'treasury', approve: role !== 'ap', resolve: role !== 'treasury', take: role !== 'treasury', legal: role !== 'treasury',
    request: role !== 'treasury', approvePay: role !== 'ap', record: role !== 'ap',
  };
  const LIMIT = { limit: role === 'manager' ? null : '50000.00', roles: ['finance_controller'] };
  const detailSnapshots=new Map<string,BillDetail>();let correctionWrote=false,correctionLost=false,correctionReadFailed=false,correctionStale=false;
  const detail = (id: string): BillDetail => {
    if(detailSnapshots.has(id))return structuredClone(detailSnapshots.get(id)!);
    const b = BILLS.find((x) => x.id === id) ?? BILLS[0]!;
    const working = ['registered', 'on_hold', 'ready'].includes(b.status);
    return { ...b, versions: [{ id: `${b.id}v1`, version_no: 1, status: 'current', file_id: 'f1', note: null, created_by: other, created_at: now, amount: b.amount,
        lines: [{ line_no: 1, order_line_id: 'L1', description: 'ألواح الواجهة', qty: 100, unit: 'panel', unit_price: '100.00', amount: '10000.00' }] }],
      order_lines: b.source === 'order' ? [{ order_line_id: 'L1', line_no: 1, description: 'ألواح الواجهة', unit: 'panel', ordered_qty: '100', order_unit_price: '100.00', accepted_qty: 40, billed_qty: 100,
        billed_unit_price: '100.00', billed_elsewhere: 0 }] : [],
      repair: b.source === 'repair' ? { handoff_id: 'h-r1', payload: { amount: amt('4000.00', '15.00', '600.00', '4600.00') }, status: 'accepted', outcome: null,
        files: [{ file_id: 'f9', name: 'repair-photos.pdf', can_open: true }] } : null,
      holds: b.status === 'on_hold' ? [{ id: 'hold1', version_id: `${b.id}v1`, kind: 'quantity', line_key: 'L1', details: { billed: 100, accepted: 40, billed_elsewhere: 0, difference: 60 },
        owner_kind: 'procurement', owner: null, status: 'open', opened_at: now, resolved_by: null, resolved_at: null, resolution: null, auto_resolved: false, resolvable: false },
        { id: 'hold2', version_id: `${b.id}v1`, kind: 'duplicate', line_key: 'bill', details: { like: [{ ref: 'FB-000009', bill_number: 'INV-009' }] },
          owner_kind: 'finance', owner: me, status: 'open', opened_at: now, resolved_by: null, resolved_at: null, resolution: null, auto_resolved: false, resolvable: true }] : [],
      approvals: b.status === 'approved' ? [{ version_id: `${b.id}v1`, by: other, at: now, total: b.amount.total, limit: '50000.00', roles: ['finance_controller'] }] : [],
      files: [{ file_id: 'f1', kind: 'bill', name: `${b.bill_number}.pdf`, added_at: now }], cancel_reason: null,
      can: { correct: working && can.register, cancel: working && can.register, resolve: can.resolve, approve: working && can.approve,
        approve_blocked_by: b.status === 'on_hold' ? 'holds_open' : null, limit: LIMIT } };
  };
  const settings: FinanceSettings = { budget_basis: 'total', default_vat_rate: '15.00', approval_limits: { finance_controller: '50000.00' }, closed_until: day(-40), currency: 'SAR',
    price_tolerance: '0.00', enabled: true,
    export_layout: { version: 1, file_type: 'csv', delimiter: ',', date_format: 'YYYY-MM-DD', columns: [{ key: 'reference', header: 'Reference' }] },
    roles: [{ key: 'finance_controller', name_ar: 'المراقب المالي', name_en: 'Finance controller', approves: true }],
    can: { settings: true, limits: true, cost_codes: true } };
  const bank = (id: string, iban: string, also: Array<{ id: string; name_ar: string | null; name_en: string | null }> = []) =>
    ({ id, bank_name: 'بنك تجريبي', account_name: 'شركة الألواح التجريبية', iban, iban_masked: true, status: 'verified', also_on_parties: also });
  const posted = BILLS.find((b) => b.id === 'b4');
  const REQUESTS: PaymentRequest[] = status === 'empty' || !posted ? [] : [
    { id: 'pr1', ref: 'PR-00001', bill: posted, amount: '1000.00', status: 'requested', note: 'النصف الأول', requested_by: other, requested_at: now, decided_by: null,
      decided_at: null, decision_reason: null, payment: null, legal_hold: false, version: 1, bank_still_verified: true, bank: bank('k1', 'SA03 •••• 4321') },
    { id: 'pr2', ref: 'PR-00002', bill: posted, amount: '500.00', status: 'requested', note: null, requested_by: me, requested_at: now, decided_by: null,
      decided_at: null, decision_reason: null, payment: null, legal_hold: false, version: 1, bank_still_verified: true,
      bank: bank('k2', 'SA07 •••• 9911', [{ id: 'p9', name_ar: 'مؤسسة مشابهة', name_en: 'A similar firm' }]) },
    { id: 'pr3', ref: 'PR-00003', bill: { ...posted, repair_cost_now: '3500.00', repair_cost_below: true }, amount: '300.00', status: 'approved', note: null, requested_by: other, requested_at: now,
      decided_by: other, decided_at: now, decision_reason: null, payment: null, legal_hold: true, version: 2, bank_still_verified: true, bank: bank('k1', 'SA03 •••• 4321') },
    { id: 'pr4', ref: 'PR-00004', bill: posted, amount: '200.00', status: 'approved', note: null, requested_by: other, requested_at: now, decided_by: other, decided_at: now,
      decision_reason: null, payment: null, legal_hold: false, version: 2, bank_still_verified: true, bank: bank('k1', 'SA03 •••• 4321') },
    { id: 'pr5', ref: 'PR-00005', bill: posted, amount: '700.00', status: 'paid', note: null, requested_by: other, requested_at: now, decided_by: me, decided_at: now, decision_reason: null,
      payment: { id: 'pay5', amount: '700.00', paid_on: day(-2), reference: 'BANK-7781', evidence_file_id: 'f5', recorded_by: me, recorded_at: now },
      legal_hold: false, version: 3, bank_still_verified: true, bank: bank('k1', 'SA03 •••• 4321') },
    { id: 'pr6', ref: 'PR-00006', bill: posted, amount: '150.00', status: 'rejected', note: null, requested_by: other, requested_at: now, decided_by: me, decided_at: now,
      decision_reason: 'المبلغ مكرر مع طلب آخر', payment: null, legal_hold: false, version: 2, bank_still_verified: true, bank: bank('k1', 'SA03 •••• 4321') },
  ];
  if(options.paymentCase==='many-history'&&REQUESTS[4])REQUESTS.push(...Array.from({length:60},(_,i)=>({...structuredClone(REQUESTS[4]!),id:`history-${i}`,ref:`PR-H${String(i).padStart(4,'0')}`})));
  const PAYABLE: PayableBill[] = status === 'empty' || !posted ? [] : [
    { ...posted, outstanding: '2000.00', askable: '1000.00', has_verified_bank: true, legal_hold: false, repair_cost_now: '3500.00', repair_cost_below: true },
    { ...posted, id: 'b6', ref: 'FB-000006', supplier: label(S2), outstanding: '900.00', askable: '900.00', has_verified_bank: false, legal_hold: false },
  ];

  const pending = <T,>(): Promise<T> => new Promise<T>(() => undefined);
  const read = <T,>(name: string, value: () => T, args: unknown[] = []): Promise<T> => {
    calls.push({ name, args });
    if (status === 'loading') return pending<T>();
    if (status === 'failed') return Promise.reject(new Error('Failed to fetch'));
    if (status === 'no-access') return Promise.reject(new Error('permission_required: finance'));
    return Promise.resolve(value());
  };
  const write = async <T,>(name: string, args: unknown[], value: T): Promise<T> => {
    calls.push({ name, args });
    await new Promise((resolve) => setTimeout(resolve, 120));
    if (options.refuseWrites) throw new Error('stale_version: changed');
    return value;
  };

  const paymentKeys=new Map<string,PaymentRequest>();let lostRequest=false,lostRecord=false,paymentAck=false,failedPaymentRead=false;
  const api: FinApi = {
    today: () => read('today', () => ({ as_of: now, enabled: true, scope: 'all' })),
    settings: () => read('settings', () => settings),
    saveSettings: (p) => write('saveSettings', [p], settings),
    switchFinance: (...a) => write('switchFinance', a, {}),
    projectBasis: (...a) => write('projectBasis', a, {}),
    costCodes: () => read('costCodes', () => ({ codes: CODES, can: { manage: true } })),
    saveCostCode: (...a) => write('saveCostCode', a, CODES[0]!),
    projects: () => read('projects', () => [{ id: 'p1', name: 'مشروع تجريبي', basis: 'total', has_budget: true, draft: false }, { id: 'p2', name: 'مشروع تجريبي ثان', basis: 'before_vat', has_budget: false, draft: false }]),
    costs: () => read('costs', () => ({}) as never),
    budget: () => read('budget', () => ({}) as never),
    saveBudgetDraft: (...a) => write('saveBudgetDraft', a, {} as never),
    approveBudget: (...a) => write('approveBudget', a, {} as never),
    discardBudget: (...a) => write('discardBudget', a, {} as never),
    funding: () => read('funding', () => ({ can: { decide: true }, requests: [], orders: [], commitments: [{ id: 'c1', handoff_id: 'h-o1', reservation_id: 'r1', order_id: 'o1', order_number: 'PO-0001',
      order_version: 1, project, cost_code: CODES[0]!, supplier: label(S1), amount: amt('10000.00', '15.00', '1500.00', '11500.00'), released_remainder: { before_vat: '0.00', total: '0.00' },
      lines: [{ line_id: 'L1', line_no: 1, description: 'ألواح الواجهة', qty: '100', unit: 'panel', unit_price: '100.00', amount: '10000.00' }], funding_by_evidence: false, status: 'open', created_by: me, created_at: now }] })),
    decideFunding: (...a) => write('decideFunding', a, {} as never),
    commit: (...a) => write('commit', a, {} as never),
    bills: (filters) => read('bills', () => {
      const f = (filters ?? {}) as { status?: string[] | null; search?: string | null };
      const needle = (f.search ?? '').toLowerCase();
      return { bills: BILLS.filter((b) => (!f.status || f.status.includes(b.status)) && (!needle || `${b.ref} ${b.bill_number} ${b.order_number ?? ''} ${b.supplier?.name_ar} ${b.supplier?.name_en}`.toLowerCase().includes(needle))),
        can: { register: can.register, resolve: can.resolve, approve: can.approve, procurement_live: procurementLive, limit: LIMIT } };
    }, [filters]),
    bill: (id) => {if(options.correctionCase==='ack-read'&&correctionWrote&&!correctionReadFailed){correctionReadFailed=true;calls.push({name:'bill',args:[id]});return Promise.reject(new Error('SIMULATED private correction refresh failed'));}return read('bill', () => detail(id), [id]);},
    registerBill: (fields, key) => write('registerBill', [fields, key], detail('b1')),
    correctBill: async (id,expected,fields) => {
      await write('correctBill',[id,expected,fields],null);const old=detail(id);
      if(options.correctionCase==='stale'&&!correctionStale){correctionStale=true;old.version++;detailSnapshots.set(id,old);throw new Error('stale_version');}
      if(expected!==old.version)throw new Error('stale_version');
      const previous=old.versions.find(value=>value.status==='current')!,rate=fields.vat_rate??previous.amount.vat_rate;
      const lines=fields.lines?.map((line,index)=>({line_no:index+1,order_line_id:line.order_line_id??null,description:line.description??null,qty:Number(line.qty),unit:previous.lines[index]?.unit??null,unit_price:line.unit_price,amount:lineAmount(line.qty,line.unit_price)!}))??[];
      const before=lines.length?fromHalalas(lines.reduce((sum,line)=>sum+(toHalalas(line.amount)??0),0)):fields.before_vat??previous.amount.before_vat;
      const amount={...vatPreview(before,rate)!,vat_rate:rate};const value:BillDetail={...old,amount,version:old.version+1,version_no:old.version_no+1,versions:[{...previous,id:`${id}v${old.version_no+1}`,version_no:old.version_no+1,created_by:me,created_at:now,file_id:fields.file_id??previous.file_id,note:fields.note??null,amount,lines},...old.versions.map(value=>({...value,status:'replaced' as const}))]};
      detailSnapshots.set(id,value);const index=BILLS.findIndex(value=>value.id===id);if(index>=0)BILLS[index]={...BILLS[index]!,amount,version:value.version,version_no:value.version_no};correctionWrote=true;
      if(options.correctionCase==='lost'&&!correctionLost){correctionLost=true;throw new Error('SIMULATED private correction reply missing');}return structuredClone(value);
    },
    rematchBill: (id) => write('rematchBill', [id], detail(id)),
    cancelBill: (id, ...a) => write('cancelBill', [id, ...a], detail(id)),
    resolveHold: (...a) => write('resolveHold', a, detail('b1')),
    approveBill: (id, ...a) => write('approveBill', [id, ...a], detail(id)),
    billInbox: () => (options.failInbox ? (calls.push({ name: 'billInbox', args: [] }), Promise.reject(new Error('Failed to fetch'))) : read('billInbox', () => (status === 'empty' ? { can: { take: can.take, legal: can.legal }, receipts: [], repairs: [], legal_holds: [] } : { can: { take: can.take, legal: can.legal },
      receipts: [{ ...handoff('h-d1', 'proc_receipt', { order_number: 'PO-0001', lines: [{ order_line_id: 'L1', accepted_qty: '40' }] }), files: [{ file_id: 'f7', name: 'delivery-note.pdf', can_open: true }],
        lines: [{ order_line_id: 'L1', accepted_qty: '40', line_no: 1, description: 'ألواح الواجهة', unit: 'panel' }], order_known: true, bills: [] },
        { ...handoff('h-d2', 'proc_receipt', { order_number: 'PO-0002' }, { opened_by: me, can: { record_evidence: false, answer: false } }), files: [], lines: [], order_known: false, bills: [] },
        { ...handoff('h-d3', 'proc_receipt', { order_number: 'PO-0001' }, { status: 'accepted' }), files: [], lines: [{ order_line_id: 'L1', accepted_qty: '60', line_no: 1, description: 'ألواح الواجهة', unit: 'panel' }],
          order_known: true, bills: [] }],
      repairs: [{ ...handoff('h-r1', 'pm_repair_cost', { amount: amt('2000.00', '15.00', '300.00', '2300.00') }, { from_kind: 'property' }), files: [], contractor: label(S2), project, bill: null },
        { ...handoff('h-r2', 'pm_repair_cost', { amount: amt('4400.00', '15.00', '660.00', '5060.00'), quote_version: 2 }, { from_kind: 'property' }), files: [], contractor: label(S2), project,
          bill: { id: 'b2', ref: 'FB-000002', status: 'ready', this_version: false } }],
      legal_holds: [{ ...handoff('h-l1', 'legal_hold', { reason: 'خلاف على توريد', state: 'on' }, { from_kind: 'legal' }), party: label(S2), in_force: true }] }))),
    takeReceipt: (id) => write('takeReceipt', [id], {}),
    takeRepair: (id) => write('takeRepair', [id], {}),
    takeLegalHold: (id) => write('takeLegalHold', [id], {}),
    exportCandidates: () => read('exportCandidates', () => ({}) as never),
    prepareExport: (...a) => write('prepareExport', a, {} as never),
    recordExport: (...a) => write('recordExport', a, {} as never),
    recordPosting: (...a) => write('recordPosting', a, {} as never),
    importPostings: (...a) => write('importPostings', a, { rows: [] }),
    reconcile: () => read('reconcile', () => ({}) as never),
    payments: (f) => {if(options.paymentCase==='ack-read'&&paymentAck&&!failedPaymentRead){failedPaymentRead=true;calls.push({name:'payments',args:[f]});return Promise.reject(new Error('SIMULATED private refresh failed'));}return read('payments', () => ({ can: { request: can.request, approve: can.approvePay, record: can.record, on: true, me: ME }, payable: structuredClone(PAYABLE), requests: structuredClone(REQUESTS) }), [f]);},
    requestPayment: async (billId,amount,note,key) => {
      await write('requestPayment',[billId,amount,note,key],null);
      const prior=paymentKeys.get(key);if(prior)return structuredClone(prior);
      const bill=PAYABLE.find(value=>value.id===billId)!;
      const result:PaymentRequest={...REQUESTS[1]!,id:`new-${paymentKeys.size+1}`,ref:`PR-${String(7+paymentKeys.size).padStart(5,'0')}`,bill,amount,note,requested_by:me,requested_at:now,status:'requested',version:1};
      paymentKeys.set(key,result);REQUESTS.unshift(result);paymentAck=true;
      if(options.paymentCase==='lost-request'&&!lostRequest){lostRequest=true;throw new Error('SIMULATED private missing request reply');}return structuredClone(result);
    },
    decidePayment: (...a) => write('decidePayment', a, {} as never),
    recordPayment: async (id,paidOn,reference,file) => {
      await write('recordPayment',[id,paidOn,reference,file],null);
      const value=REQUESTS.find(value=>value.id===id)!;
      if(value.status==='paid')return structuredClone(value);
      value.status='paid';value.version++;value.payment={id:`pay-${id}`,amount:value.amount,paid_on:paidOn,reference:options.paymentCase==='canonical-record'?'BANK-CANONICAL':reference.trim(),evidence_file_id:options.paymentCase==='canonical-record'?'original-evidence':file,recorded_by:me,recorded_at:now};paymentAck=true;
      if(options.paymentCase==='lost-record'&&!lostRecord){lostRecord=true;throw new Error('SIMULATED private missing recording reply');}return structuredClone(value);
    },
    cancelPayment: (...a) => write('cancelPayment', a, {} as never),
    history: () => read('history', () => []),
    parties: {
      list: (search) => read('parties.list', () => ({ parties: [S1, S2].filter((p) => !search || `${p.name_ar} ${p.name_en} ${p.cr_number}`.toLowerCase().includes(String(search).toLowerCase())),
        can: { create: false, trade: false, bank: true } }), [search]),
      get: () => read('parties.get', () => ({}) as never),
      similar: async () => [],
      save: (...a) => write('parties.save', a, {} as never),
      addBank: (...a) => write('addBank', a, {} as never), verifyBank: (...a) => write('verifyBank', a, {} as never), retireBank: (...a) => write('retireBank', a, {} as never),
    },
    switches: () => read('switches', () => [{ kind: 'procurement', enabled: procurementLive, reason: null, changed_at: null }]),
    // A refused write is the database's; the file upload still works, so a refused save keeps its file.
    upload: async (file) => { calls.push({ name: 'upload', args: [file.name] }); return `file-${file.name}`; },
    openFile: async (id) => { calls.push({ name: 'openFile', args: [id] }); },
  };
  return { api, calls };
}
