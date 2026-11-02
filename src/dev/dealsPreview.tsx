// Disposable local QA for the Deals tab (docs/sales/deals.md): the list, the
// filters and the deal panel, driven by an in-memory stand-in for app_deals /
// app_deal_action that follows the same rules, and the reservation requests from
// the website (docs/sales/lead-to-keys.md). DEV only, no backend, synthetic
// clients; nothing is saved or sent. Starting a request opens the real
// reservation tool, which needs a backend: here it only shows that it opens.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import { supabase } from '@/lib/supabase';
import { ReservationGateActionsContext, type ReservationGateActions } from '@/pages/ProjectsInventory/ReservationGates';
import DealsPage from '@/pages/Sales/Deals/DealsPage';
import { DealsApiContext, riyadhDay, type DealAction, type DealEvent, type DealRow, type DealsApi, type DealState, type DealStep } from '@/lib/deals/deals';
import { ReservationRequestsApiContext, type ReservationRequestRow, type ReservationRequestsApi } from '@/lib/reservations/requests';
import '@/index.css';
import '@/pages/Sales/sales.css';
if (!import.meta.env.DEV || supabase) throw Error('Synthetic deals QA requires DEV with no database configured');

const ME = '00000000-0000-4000-8000-000000000001';
const now = () => new Date().toISOString();
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const ahead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const day = (offset: number) => riyadhDay(new Date(Date.now() + offset * 86_400_000));
const reps = [{ id: ME, name_ar: 'يوسف (تجربة)', name_en: 'Yousef (QA)' }, { id: 'a2', name_ar: 'أحمد (تجربة)', name_en: 'Ahmed (QA)' }];
const projects = [{ id: 'p1', name: 'سما الخيول العربية' }, { id: 'p2', name: 'الخيول 58' }];

type Deal = { row: DealRow; data: Record<string, unknown>; financing: (Record<string, unknown> & { id: string; steps: DealStep[] }) | null; transfer: (Record<string, unknown> & { id: string; steps: DealStep[] }) | null; events: DealEvent[] };
let seq = 0;
const deal = (name: string, phone: string, unit: string, status: DealRow['status'], o: Partial<Omit<DealRow, 'project'>> & { rep?: number; project?: number } = {}): Deal => {
  seq += 1;
  const { rep = 0, project = 0, ...rest } = o;
  const row: DealRow = {
    id: `qa-${seq}`, created_at: ago(20), updated_at: ago(1), number: `2026-10-QA00${seq}`, status, reservation_date: ago(20), expires_at: ahead(10),
    sent_at: ago(19), client_signed_at: ago(18), receipt_at: ago(18), confirmed_at: status === 'draft' ? null : ago(17), sold_at: null, cancelled_at: null,
    payment_method: null, agreed_price: 1_250_000 + seq * 35_000, reservation_amount: 20_000, refund_status: null, refund_amount: null, hold_extended_at: null,
    handover: {}, client: { id: `c${seq}`, name, phone }, unit: { id: `u${seq}`, number: unit, status: status === 'draft' ? 'requested_reservation' : 'reserved' },
    project: projects[project]!, sales_rep: reps[rep]!, financing: null, transfer: null, ...rest,
  };
  const data: Record<string, unknown> = { reservation_status: status, expires_at: row.expires_at, payment_method: row.payment_method, sales_rep: row.sales_rep.id,
    sent_at: row.sent_at, client_signed_at: row.client_signed_at, payment_evidence_file_id: row.receipt_at ? 'receipt' : null, payment_evidence_at: row.receipt_at,
    confirmed_at: row.confirmed_at, reservation_amount: row.reservation_amount, agreed_price: row.agreed_price, reservation_date: row.reservation_date,
    refund_status: row.refund_status, refund_amount: row.refund_amount };
  return { row, data, financing: null, transfer: null, events: [{ at: row.created_at, action: 'draft_reservation', details: null, by_ar: row.sales_rep.name_ar, by_en: row.sales_rep.name_en }] };
};
const step = (status: string, d: number, note?: string): DealStep => ({ status, date: day(-d), at: ago(d), by: ME, note });

const deals: Deal[] = [
  deal('سارة القحطاني', '966550000101', '12', 'draft', { sent_at: null, client_signed_at: null, receipt_at: null, expires_at: ahead(1) }),
  deal('فهد العتيبي', '966550000102', '7', 'draft', { expires_at: ago(1), project: 1, rep: 1 }),
  deal('نورة الشهري', '966550000103', '21', 'confirmed', { expires_at: ahead(2) }),
  // A second request for unit 21, which the confirmation above won: one clear conflict.
  deal('بدر الغامدي', '966550000110', '21', 'draft', { unit: { id: 'u3', number: '21', status: 'reserved' }, rep: 1 }),
  (() => { const d = deal('خالد الدوسري', '966550000104', '3', 'confirmed', { payment_method: 'financing', expires_at: ahead(25) });
    d.financing = { id: 'f4', financing_status: 'valuation', bank_name: 'مصرف الراجحي', requested_amount: 900_000, last_step_at: ago(9), steps: [step('documents_required', 15), step('bank_submitted', 12, 'الملف كامل'), step('valuation', 9)] };
    d.row.financing = { id: 'f4', status: 'valuation', bank_name: 'مصرف الراجحي', last_step_at: ago(9) }; d.data.payment_method = 'financing'; return d; })(),
  (() => { const d = deal('ريم الحربي', '966550000105', '15', 'confirmed', { payment_method: 'cash', expires_at: ahead(12), project: 1 });
    d.transfer = { id: 't5', transfer_status: 'scheduled', transfer_date: day(-2), last_step_at: ago(6), steps: [step('form_issued', 8), step('scheduled', 6)] };
    d.row.transfer = { id: 't5', status: 'scheduled', transfer_date: day(-2), last_step_at: ago(6) }; d.data.payment_method = 'cash'; return d; })(),
  (() => { const d = deal('عبدالله المطيري', '966550000106', '9', 'sold', { payment_method: 'cash', sold_at: ago(3) });
    d.transfer = { id: 't6', transfer_status: 'completed', transfer_date: day(-3), deed_number: '310112004455', last_step_at: ago(3), steps: [step('form_issued', 6), step('completed', 3)] };
    d.row.transfer = { id: 't6', status: 'completed', transfer_date: day(-3), last_step_at: ago(3) }; Object.assign(d.data, { payment_method: 'cash', reservation_status: 'sold' }); d.row.unit.status = 'sold'; return d; })(),
  (() => { const d = deal('هيا السبيعي', '966550000107', '2', 'sold', { payment_method: 'financing', sold_at: ago(20), rep: 1 });
    d.financing = { id: 'f7', financing_status: 'completed', bank_name: 'البنك الأهلي', last_step_at: ago(25), steps: [step('bank_submitted', 40), step('approval', 30), step('completed', 25)] };
    d.transfer = { id: 't7', transfer_status: 'completed', transfer_date: day(-20), last_step_at: ago(20), steps: [step('completed', 20)] };
    d.row.financing = { id: 'f7', status: 'completed', bank_name: 'البنك الأهلي', last_step_at: ago(25) };
    d.row.transfer = { id: 't7', status: 'completed', transfer_date: day(-20), last_step_at: ago(20) };
    d.row.handover = { planned_date: day(-5), completed_at: ago(5) };
    Object.assign(d.data, { payment_method: 'financing', reservation_status: 'sold', handover_planned_date: day(-5), handover_completed_at: ago(5), handover_date: day(-5), handover_received_by: 'هيا السبيعي' }); d.row.unit.status = 'sold'; return d; })(),
  deal('ماجد الزهراني', '966550000108', '30', 'cancelled', { cancelled_at: ago(4), refund_status: 'requested', refund_amount: 20_000 }),
  deal('لمى القرني', '966550000109', '18', 'expired', { receipt_at: null, cancelled_at: null, updated_at: ago(8) }),
];
const find = (id: string) => { const d = deals.find((x) => x.row.id === id); if (!d) throw Error('Deal not found'); return d; };
let manager = true;
const event = (d: Deal, action: string, details: Record<string, unknown>) => d.events.push({ at: now(), action, details, by_ar: reps[0]!.name_ar, by_en: reps[0]!.name_en });
const sync = (d: Deal) => {
  Object.assign(d.row, { status: d.data.reservation_status, expires_at: d.data.expires_at, payment_method: d.data.payment_method ?? null, updated_at: now(),
    sold_at: d.data.sold_at ?? d.row.sold_at, sent_at: d.data.sent_at ?? null, receipt_at: d.data.payment_evidence_at ?? null, confirmed_at: d.data.confirmed_at ?? null,
    handover: { planned_date: d.data.handover_planned_date as string | undefined, completed_at: d.data.handover_completed_at as string | undefined, report_file_id: d.data.handover_report_file_id as string | undefined } });
  d.row.financing = d.financing ? { id: d.financing.id, status: d.financing.financing_status as never, bank_name: (d.financing.bank_name as string) ?? null, last_step_at: d.financing.last_step_at as string } : null;
  d.row.transfer = d.transfer ? { id: d.transfer.id, status: d.transfer.transfer_status as never, transfer_date: (d.transfer.transfer_date as string) ?? null, last_step_at: d.transfer.last_step_at as string } : null;
};

const api: DealsApi = {
  list: async () => ({ can_manage: manager, can_extend: manager, deals: deals.filter((d) => manager || d.row.sales_rep.id === ME).map((d) => structuredClone(d.row)) }),
  state: async (id) => {
    const d = find(id);
    return structuredClone({ reservation: { ...d.data, id }, financing: d.financing, transfer: d.transfer, unit_status: d.row.unit.status,
      can_write: manager || d.row.sales_rep.id === ME, can_extend: manager, events: d.events }) as DealState;
  },
  action: async (action: DealAction, id, p = {}) => {
    const d = find(id);
    const st = d.data.reservation_status as string, method = d.data.payment_method as string | null;
    const date = String(p.date || day(0)), note = String(p.note ?? '').trim() || undefined;
    if (action !== 'note' && !['confirmed', 'sold'].includes(st)) throw Error('Confirm the reservation first');
    if (st === 'confirmed' && new Date(String(d.data.expires_at)) <= new Date() && !['note', 'extend_hold'].includes(action)) throw Error('The reservation hold has ended; a sales manager extends it first');
    if (action === 'set_method') {
      if (d.transfer?.transfer_status === 'completed') throw Error('The ownership transfer is done; the payment method no longer changes');
      d.data.payment_method = p.payment_method; event(d, 'deal_set_method', { payment_method: p.payment_method });
    } else if (action === 'financing_step') {
      if (method !== 'financing') throw Error('Choose bank financing as the payment method first');
      if (p.status === 'completed' && !p.reference && !p.file_id) throw Error("evidence_required: Write the bank's approval or contract reference, or attach the bank's letter");
      const s = { status: String(p.status), date, at: now(), by: ME, note };
      d.financing = { ...(d.financing ?? { id: `f-${id}`, steps: [] }), financing_status: p.status, last_step_at: now(), ...(p.bank_name ? { bank_name: p.bank_name } : {}),
        ...(p.requested_amount ? { requested_amount: Number(p.requested_amount) } : {}) } as Deal['financing'];
      d.financing!.steps = [...d.financing!.steps, s];
      event(d, 'deal_financing_step', { status: p.status, bank_name: p.bank_name || undefined, note });
    } else if (action === 'transfer_step') {
      if (!method) throw Error('Choose the payment method first');
      if (method === 'financing' && d.financing?.financing_status !== 'completed') throw Error('Finish the bank financing first (financing completed)');
      if (p.status === 'completed' && !p.deed_number && !p.file_id) throw Error('evidence_required: Write the deed or sale contract number, or attach the transfer document');
      d.transfer = { ...(d.transfer ?? { id: `t-${id}`, steps: [] }), transfer_status: p.status, last_step_at: now(), ...(p.status !== 'form_issued' ? { transfer_date: date } : {}),
        ...(p.deed_number ? { deed_number: p.deed_number } : {}) } as Deal['transfer'];
      d.transfer!.steps = [...d.transfer!.steps, { status: String(p.status), date, at: now(), by: ME, note, ...(p.status === 'completed' ? { deed_number: (p.deed_number as string) || undefined, file_id: (p.file_id as string) || undefined } : {}) } as DealStep];
      if (p.status === 'completed' && st === 'confirmed') { d.data.reservation_status = 'sold'; d.data.sold_at = now(); d.row.unit.status = 'sold'; }
      event(d, 'deal_transfer_step', { status: p.status, deed_number: p.deed_number || undefined, note });
    } else if (action === 'handover') {
      if (d.transfer?.transfer_status !== 'completed') throw Error('Record the ownership transfer (الإفراغ) first');
      if (p.planned_date) d.data.handover_planned_date = p.planned_date;
      if ('inspection_notes' in p) d.data.handover_inspection_notes = p.inspection_notes;
      if (p.report_file_id) d.data.handover_report_file_id = p.report_file_id;
      if (p.keys_handed) {
        if (!String(p.received_by ?? '').trim()) throw Error('Write who received the keys');
        Object.assign(d.data, { handover_date: date, handover_received_by: p.received_by, handover_completed_at: now() });
      }
      event(d, 'deal_handover', { planned_date: p.planned_date || undefined, keys_handed: p.keys_handed || undefined, received_by: p.received_by || undefined });
    } else if (action === 'extend_hold') {
      if (!manager) throw Error('A sales manager extends the reservation');
      if (!note) throw Error('Write why the reservation is extended');
      d.data.expires_at = new Date(`${date}T23:59:59+03:00`).toISOString(); d.data.hold_extension_reason = note;
      event(d, 'deal_extend_hold', { until: d.data.expires_at, note });
    } else {
      if (!note) throw Error('Write the note');
      event(d, 'deal_note', { note });
    }
    sync(d);
  },
};

// The reservation progress card inside the panel, on the same in-memory deals.
const gates: ReservationGateActions = {
  listFiles: async () => [{ id: 'receipt', name: 'إيصال دفع العربون.jpg', mime: 'image/jpeg' }],
  viewFile: async () => ({ mime_type: 'image/svg+xml', url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="#fff"/><rect x="40" y="40" width="520" height="90" fill="#4c3c70"/>'
    + '<text x="300" y="98" fill="#fff" font-size="34" text-anchor="middle" font-family="Arial">Synthetic transfer receipt</text>'
    + '<text x="60" y="220" font-size="26" font-family="Arial">Amount: 20,000 SAR</text><text x="60" y="280" font-size="26" font-family="Arial">IBAN: SA00 0000 0000 0000</text></svg>') }),
  staff: async <T,>(action: string, id: string) => {
    if (action !== 'state') return { token: 'qa'.repeat(32), phone: '966550000101' } as T;
    const d = find(id);
    return { data: d.data, signatures: [], events: [], document_hash: null, link: null, signed_copy: null, company_signature_ready: true, held: false, document: null } as T;
  },
  run: async (action, id, payload = {}) => {
    const d = find(id);
    if (action === 'mark_reservation_sent') { d.data.sent_at = now(); d.data.sent_channel = payload.channel; }
    else if (action === 'confirm_reservation') {
      if (!d.data.sent_at || !d.data.payment_evidence_file_id) throw Error('The reservation cannot be confirmed yet');
      Object.assign(d.data, { reservation_status: 'confirmed', confirmed_at: now() });
    } else if (action === 'cancel_reservation') {
      if (!String(payload.reason ?? payload.notes ?? '').trim()) throw Error('reason_required: Write why the reservation is cancelled');
      Object.assign(d.data, { reservation_status: 'cancelled', cancelled_at: now(), cancel_reason: payload.reason ?? payload.notes });
    }
    event(d, action, payload);
    sync(d);
  },
};
// Two requests from the website: one for an open unit, one whose unit was sold meanwhile.
const siteRequest = (id: string, name: string, phone: string, unit: string, status: ReservationRequestRow['status'], unitStatus: string, message?: string): ReservationRequestRow => ({
  id, status, source: 'website', requested_at: ago(0.2), submitted: { name, phone, message, lang: 'ar' }, task_id: `task-${id}`, task_error: null,
  started_at: null, declined_at: null, decline_reason: null, client: { id: `c-${id}`, name, phone }, unit: { id: `u-${id}`, number: unit, status: unitStatus },
  project: projects[0]!, owner: { id: ME, name_ar: reps[0]!.name_ar, name_en: reps[0]!.name_en }, reservation: null });
const requests: ReservationRequestRow[] = [
  siteRequest('r1', 'منيرة السالم', '966550000201', '44', 'new', 'available', 'أرغب بحجز الوحدة ٤٤ ودفع العربون اليوم'),
  siteRequest('r2', 'تركي العنزي', '966550000202', '9', 'unit_unavailable', 'sold'),
];
const requestsApi: ReservationRequestsApi = {
  list: async (status = 'open') => ({ can_manage: manager, requests: structuredClone(requests.filter((r) => status === 'all' || r.status === 'new' || r.status === 'unit_unavailable')) }),
  decline: async (id, reason) => {
    const r = requests.find((x) => x.id === id);
    if (!r) throw Error('request_not_found: This request is not available');
    if (!reason.trim()) throw Error('reason_required: Write why the request is declined');
    Object.assign(r, { status: 'declined', declined_at: now(), decline_reason: reason });
  },
};
// The QA user is a synthetic administrator, so the manager-only controls (cancel, extend) show.
useAppStore.setState({ initialized: true, currentUserId: ME, language: 'ar', users: [{ id: ME, name_ar: 'يوسف (تجربة)', name_en: 'Yousef (QA)', profile_id: 'qa-admin', is_active: true }],
  profiles: [{ id: 'qa-admin', name: 'QA admin', is_admin: true, permissions: {} }] } as never);

function Preview() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const [key, setKey] = useState(0);
  const [asManager, setAsManager] = useState(true);
  useEffect(() => {
    manager = asManager;
    // The manager is a system owner; the agent holds the Sales keys an agent role is seeded with.
    useAccessStore.setState({ status: 'ready', load: async () => {}, me: { user_id: ME, is_owner: asManager, workspaces: asManager ? [] : [{ id: 'w', kind: 'sales', name_en: 'Sales',
      name_ar: 'المبيعات', member: true, can_configure: false, permissions: { 'deals.view': 'own', 'reservation_requests.view': 'own', 'reservation_requests.manage': 'all' } }] } as unknown as MyAccess });
    setKey((k) => k + 1);
  }, [asManager]);
  return <div className="app-sales" dir={isAr ? 'rtl' : 'ltr'}>
    <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-charcoal/60">
      <span>Disposable local QA · synthetic deals · no backend</span>
      <button className="app-secondary" onClick={() => useAppStore.setState({ language: isAr ? 'en' : 'ar' } as never)}>{isAr ? 'English' : 'العربية'}</button>
      <button className="app-secondary" onClick={() => setAsManager((m) => !m)}>{asManager ? (isAr ? 'عرض كموظف مبيعات' : 'View as an agent') : (isAr ? 'عرض كمدير مبيعات' : 'View as a sales manager')}</button>
    </div>
    <MemoryRouter initialEntries={['/sales-workspace/deals']}>
      <DealsApiContext.Provider value={api}>
        <ReservationRequestsApiContext.Provider value={requestsApi}>
          <ReservationGateActionsContext.Provider value={gates}>
            <DealsPage key={key} files={{ upload: async (file) => `qa-file-${file.name}`, open: async () => { window.alert('Synthetic file'); } }} />
          </ReservationGateActionsContext.Provider>
        </ReservationRequestsApiContext.Provider>
      </DealsApiContext.Provider>
    </MemoryRouter>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
