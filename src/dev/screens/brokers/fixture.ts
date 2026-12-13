/**
 * Labelled sample data for the brokers, commissions and deal-panel preview (design-standard-brokers-preview.html).
 * In-memory stand-ins for the broker, review, deal, reservation and collections calls follow the database's rules
 * closely enough to drive every flow. Nothing reaches a server. Every name says «نموذج» or "sample".
 */
import type { GrantScope, MyAccess } from '@/lib/access/types';
import type { Broker, BrokerRules, BrokersApi, Commission, CommissionList, CommissionStatus, Registration } from '@/lib/commerce/brokers';
import type { BrokerFileRow, Mandate, PortalBrokerDetail, PortalEvent, PortalLink, RegistrationRequest, ReviewApi } from '@/lib/commerce/brokerPortal';
import type { CollectionsApi, DealSchedule } from '@/lib/commerce/collections';
import { decideSample, moneyApiOf, sampleMoney } from './moneyFixture';
import { riyadhDay, type DealAction, type DealEvent, type DealRow, type DealsApi, type DealState, type DealStep } from '@/lib/deals/deals';
import type { ReservationRequestsApi, ReservationRequestRow } from '@/lib/reservations/requests';
import type { ReservationGateActions } from '@/pages/ProjectsInventory/ReservationGates';

export type BrokersRole = 'manager' | 'agent';
export type BrokersStatus = 'ready' | 'loading' | 'empty' | 'failed' | 'no-access';
export interface FixtureOptions { role: BrokersRole; status: BrokersStatus; fail: string; many: boolean; /** Sample reservation requests at the top of Deals (?requests=1). */ requests?: boolean }

export const ME = '00000000-0000-4000-8000-000000000001';
const DAY = 86_400_000;
const now = () => new Date().toISOString();
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const ahead = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const day = (offset: number) => riyadhDay(new Date(Date.now() + offset * DAY));
const clone = <T,>(value: T): T => structuredClone(value);

const BROKER_KEYS = ['brokers.view', 'brokers.manage', 'brokers.registrations.view', 'brokers.registrations.manage', 'brokers.registrations.review', 'brokers.portal.view',
  'brokers.settings', 'commissions.view', 'commissions.approve', 'commissions.pay', 'commissions.cancel', 'commissions.review', 'commissions.recovery',
  'reservations.confirm', 'reservations.manage', 'collections.view', 'deals.view', 'reservation_requests.view', 'reservation_requests.manage'];
const GRANTS: Record<BrokersRole, Record<string, GrantScope>> = {
  manager: Object.fromEntries(BROKER_KEYS.map((k) => [k, 'all' as GrantScope])),
  agent: { 'brokers.view': 'all', 'brokers.registrations.view': 'own', 'brokers.registrations.manage': 'all', 'commissions.view': 'own', 'deals.view': 'own' },
};

export function buildBrokersFixture({ role, status, fail, many, requests: sampleWanted = false }: FixtureOptions) {
  const empty = status === 'empty';
  const projects = [{ id: 'p1', name: 'مشروع نموذج الشمال' }, { id: 'p2', name: 'مشروع نموذج الواحة' }];
  let rules: BrokerRules = { registration_valid_days: 90, multiple_brokers: false, default_commission_percent: 2.5, commission_due: 'title_transfer' };
  const brokers: Broker[] = empty ? [] : [
    { id: 'b1', name: 'مكتب الوسيط الأول · نموذج', company: 'شركة نموذج للعقار', phone: '966500000101', fal_licence: 'FAL-1200001', status: 'active', commission_percent: 3, version: 1, updated_at: now(), live_registrations: 2 },
    { id: 'b2', name: 'سلمان الوسيط · نموذج', company: null, phone: '966500000102', fal_licence: 'FAL-1200002', status: 'active', commission_percent: null, version: 1, updated_at: now(), live_registrations: 1 },
    { id: 'b3', name: 'نوف الوسيطة · نموذج', company: 'مكتب نموذج', phone: '966500000103', fal_licence: null, status: 'suspended', commission_percent: 2, version: 1, updated_at: now(), live_registrations: 0 },
  ];
  const clients = [
    { id: 'c1', name: 'سارة القحطاني · نموذج', phone: '966550000201' }, { id: 'c2', name: 'فهد العتيبي · نموذج', phone: '966550000202' },
    { id: 'c3', name: 'نورة الشهري · نموذج', phone: '966550000203' }, { id: 'c4', name: 'خالد الدوسري · نموذج', phone: '966550000204' },
  ];
  const brief = (b: Broker) => ({ id: b.id, name: b.name, company: b.company });
  const reg = (id: string, b: Broker, c: (typeof clients)[number], p: number, state: Registration['state'], from: number, to: number, extra: Partial<Registration> = {}): Registration => ({
    id, state, registered_at: ahead(from), expires_at: ahead(to), note: null, ended_at: null, end_reason: null,
    broker: brief(b), client: c, project: projects[p]!, commission_status: null, ...extra });
  const registrations: Registration[] = empty ? [] : [
    reg('r1', brokers[0]!, clients[0]!, 0, 'active', -12, 78, { commission_status: 'pending' }),
    reg('r2', brokers[0]!, clients[1]!, 1, 'active', -40, 50),
    reg('r3', brokers[1]!, clients[2]!, 0, 'active', -5, 85, { commission_status: 'approved' }),
    reg('r4', brokers[2]!, clients[3]!, 1, 'expired', -120, -30, { end_reason: 'expired' }),
    reg('r5', brokers[1]!, clients[3]!, 0, 'ended', -100, -10, { end_reason: 'انسحب الوسيط' }),
  ];
  if (many && !empty) for (let i = 6; i <= 450; i += 1) registrations.push(reg(`r${i}`, brokers[i % 2]!, clients[i % 4]!, i % 2, 'active', -(i % 60), 30 + (i % 60)));
  const SOLD: Commission['deal'] = { status: 'sold', payment_method: 'cash', money_state: null, handover: {}, financing: null, transfer: { id: 't', status: 'completed', transfer_date: day(-2), last_step_at: ago(2) } };
  const AT_BANK: Commission['deal'] = { status: 'confirmed', payment_method: 'financing', money_state: null, handover: {}, transfer: null, financing: { id: 'f', status: 'bank_submitted', bank_name: 'بنك نموذج', last_step_at: ago(3) } };
  const CANCELLED: Commission['deal'] = { status: 'cancelled', payment_method: 'cash', money_state: null, handover: {}, financing: null, transfer: null };
  const commission = (id: string, b: Broker, c: (typeof clients)[number], p: number, st: CommissionStatus, percent: number, extra: Partial<Commission> = {}): Commission => ({
    id, status: st, created_at: ago(10), reservation_id: `tx-${id}`, deal_value: 1_250_000, percent, amount: Math.round(1_250_000 * percent) / 100, approved_at: null, paid_at: null, paid_on: null,
    payment_reference: null, cancelled_at: null, cancel_reason: null, reservation_status: 'confirmed', reservation_number: `2026-11-S${id}`, broker: brief(b), client: c, project: projects[p]!,
    unit: { id: `u-${id}`, number: `A-${id}` }, basis_reviewed_at: null, recovery_status: 'none', due_rule: 'title_transfer', is_due: true, payment_receipt_file_id: null, deal: SOLD, ...extra });
  const commissions: Commission[] = empty ? [] : [
    commission('1', brokers[0]!, clients[0]!, 0, 'pending', 3),
    commission('2', brokers[1]!, clients[2]!, 0, 'pending', 2.5, { deal: AT_BANK, is_due: false, basis_reviewed_at: ago(1), basis_reviewed_by: 'هند · نموذج', basis_review: { reason: 'طابق العقد' } }),
    commission('3', brokers[1]!, clients[2]!, 1, 'approved', 2.5, { deal: AT_BANK, is_due: false, basis_reviewed_at: ago(4), basis_reviewed_by: 'هند · نموذج', approved_by: 'ماجد · نموذج' }),
    commission('4', brokers[0]!, clients[1]!, 1, 'paid', 3, { paid_on: day(-3), payment_reference: 'TRX-7741', basis_reviewed_at: ago(9), basis_reviewed_by: 'هند · نموذج', paid_by: 'أمين · نموذج' }),
    commission('5', brokers[1]!, clients[3]!, 1, 'paid', 2.5, { paid_on: day(-20), payment_receipt_file_id: 'receipt', due_rule: 'confirmation', deal: CANCELLED, reservation_status: 'cancelled', recovery_status: 'needed', basis_reviewed_at: ago(30) }),
    commission('6', brokers[2]!, clients[3]!, 0, 'cancelled', 2, { cancel_reason: 'reservation_cancelled', deal: CANCELLED, is_due: false }),
  ];

  // ---------------------------------------------------------------- the broker portal
  const mandate = (id: string, p: number, st: Mandate['status'], live: boolean, extra: Partial<Mandate> = {}): Mandate => ({
    id, project: projects[p]!, starts_on: day(-30), ends_on: day(60), show_prices: false, prices_valid_until: null, note: null, status: st, live,
    granted_at: ago(30), granted_by: 'ماجد · نموذج', ended_at: null, end_reason: null, ...extra });
  const link = (id: string, hint: string, st: PortalLink['state'], extra: Partial<PortalLink> = {}): PortalLink => ({
    id, hint, label: null, created_at: ago(20), expires_at: ahead(70), revoked_at: null, revoke_reason: null, last_opened_at: ago(1), open_count: 7, state: st, created_by: 'ماجد · نموذج', ...extra });
  const portal: Record<string, PortalBrokerDetail> = {
    b1: { can: { links: true, mandates: true, files: true },
      mandates: [mandate('m1', 0, 'active', true, { show_prices: true, prices_valid_until: day(20), note: 'حملة الشتاء' }), mandate('m0', 0, 'replaced', false, { end_reason: 'terms_changed' })],
      links: [link('l1', 'Q7XK', 'live', { label: 'جوال المكتب' }), link('l0', 'M2PD', 'revoked', { revoke_reason: 'غيّر الوسيط جواله', open_count: 2 })],
      events: [] },
    b2: { can: { links: true, mandates: true, files: true }, mandates: [], links: [], events: [] },
    b3: { can: { links: true, mandates: true, files: true }, mandates: [mandate('m3', 1, 'active', false, { starts_on: day(5) })], links: [], events: [] },
  };
  const kinds: PortalEvent['event'][] = ['opened', 'project_viewed', 'file_downloaded', 'unit_link_made', 'registration_requested'];
  portal.b1!.events = Array.from({ length: many ? 200 : 6 }, (_, i) => ({ at: ago(i * 0.3), event: kinds[i % kinds.length]!, project: projects[0]!.name, unit: i % 2 ? `A-${i}` : null, file: i % 5 === 2 ? 'كتيب المشروع.pdf' : null, link_hint: 'Q7XK' }));
  const files: BrokerFileRow[] = [
    { id: 'f1', name: 'كتيب المشروع · نموذج.pdf', kind: 'document', mime_type: 'application/pdf', size_bytes: 2_400_000, primary_category: 'brochure', document_type: null, confidentiality: 'public', usage_rights: null, shareable: true, linked_to: 'project',
      approval: { id: 'a1', section: 'documents', approved_at: ago(3), approved_by: 'ماجد · نموذج' } },
    { id: 'f2', name: 'مخطط الدور الأرضي · نموذج.pdf', kind: 'document', mime_type: 'application/pdf', size_bytes: 900_000, primary_category: 'unit_plan', document_type: 'floor_plan', confidentiality: 'public', usage_rights: null, shareable: true, linked_to: 'unit', approval: null },
    { id: 'f3', name: 'صورة الواجهة · نموذج.jpg', kind: 'image', mime_type: 'image/jpeg', size_bytes: 400_000, primary_category: null, document_type: null, confidentiality: 'public', usage_rights: null, shareable: true, linked_to: 'project', approval: null },
    { id: 'f4', name: 'عقد المقاول · نموذج.pdf', kind: 'document', mime_type: 'application/pdf', size_bytes: 300_000, primary_category: null, document_type: null, confidentiality: 'restricted', usage_rights: null, shareable: false, linked_to: 'project', approval: null },
  ];
  const requests: RegistrationRequest[] = empty ? [] : [
    { id: 'q1', status: 'pending', origin: 'portal', created_at: ago(0.5), client_name: 'ريم الحربي · نموذج', client_phone: '966550000301', note: 'زارت المعرض أمس',
      broker: { id: 'b1', name: brokers[0]!.name, company: brokers[0]!.company, status: 'active' }, project: projects[0]!, created_by: null, reviewed_at: null, reviewed_by: null, decision_reason: null, review: null,
      matches: [{ client: { id: 'c9', name: 'ريم الحربي · نموذج', created_at: ago(40), owner: 'يوسف · نموذج' }, client_known_before: true, phone_matches: true, already_registered: false, multiple_brokers: false,
        other_brokers: [{ registration_id: 'r3', broker: brief(brokers[1]!), project: projects[0]!, registered_at: ago(5), expires_at: ahead(85) }] }] },
    { id: 'q2', status: 'pending', origin: 'staff', created_at: ago(2), client_name: 'بدر الغامدي · نموذج', client_phone: '966550000302', note: null,
      broker: { id: 'b2', name: brokers[1]!.name, company: null, status: 'active' }, project: projects[1]!, created_by: 'هند · نموذج', reviewed_at: null, reviewed_by: null, decision_reason: null, review: null,
      matches: [{ client: { id: 'c10', name: 'بدر الغامدي · نموذج', created_at: ago(1), owner: null }, client_known_before: false, phone_matches: true, already_registered: false, multiple_brokers: false, other_brokers: [] }] },
    { id: 'q3', status: 'pending', origin: 'portal', created_at: ago(3), client_name: 'عميل جديد · نموذج', client_phone: '966550000303', note: null,
      broker: { id: 'b1', name: brokers[0]!.name, company: brokers[0]!.company, status: 'active' }, project: projects[1]!, created_by: null, reviewed_at: null, reviewed_by: null, decision_reason: null, review: null, matches: [] },
    { id: 'q4', status: 'approved', origin: 'portal', created_at: ago(9), client_name: 'لمى القرني · نموذج', client_phone: '966550000304', note: null,
      broker: { id: 'b1', name: brokers[0]!.name, company: brokers[0]!.company, status: 'active' }, project: projects[0]!, created_by: null, reviewed_at: ago(8), reviewed_by: 'ماجد · نموذج', decision_reason: 'لا تعارض', review: { resolution: null }, matches: [] },
  ];

  // ---------------------------------------------------------------- how the sample server answers
  const hold = () => new Promise<never>(() => undefined);
  const read = async <T,>(value: () => T): Promise<T> => {
    if (status === 'loading') return hold();
    if (status === 'failed') throw new TypeError('Failed to fetch');
    if (status === 'no-access') throw new Error('permission_required: The design preview refuses this read.');
    return clone(value());
  };
  const write = async (change: () => unknown) => {
    if (fail === 'act') throw new Error('stale: someone else changed this');
    if (fail === 'code') throw new Error('brand_new_rule: a refusal with no words yet');
    if (fail === 'net') throw new TypeError('Failed to fetch');
    return change();
  };

  const unpaid = () => { const open = commissions.filter((c) => c.status === 'pending' || c.status === 'approved');
    return { confirmation: open.filter((c) => c.due_rule === 'confirmation').length, title_transfer: open.filter((c) => c.due_rule === 'title_transfer').length }; };
  const brokersApi: BrokersApi = {
    directory: () => read(() => ({ rules, brokers })),
    saveBroker: (input) => write(() => {
      if (input.name.trim().length < 2) throw new Error('broker_name: x');
      const percent = input.commission_percent === '' ? null : Number(input.commission_percent);
      if (input.id) Object.assign(brokers.find((b) => b.id === input.id)!, { ...input, commission_percent: percent, company: input.company || null, fal_licence: input.fal_licence || null, version: (input.expected_version ?? 1) + 1 });
      else brokers.push({ id: `b${brokers.length + 1}`, name: input.name, company: input.company || null, phone: input.phone.replace(/\D/g, ''), fal_licence: input.fal_licence || null, status: input.status, commission_percent: percent, version: 1, updated_at: now(), live_registrations: 0 });
    }) as Promise<void>,
    registrations: (f, offset = 0) => read(() => {
      const rows = registrations.filter((r) => (!f.broker || r.broker.id === f.broker) && (!f.project || r.project.id === f.project) && (!f.state || r.state === f.state));
      return { total: rows.length, registrations: rows.slice(offset, offset + 200), rules, brokers: brokers.filter((b) => b.status === 'active').map(brief), projects, can_manage: true };
    }),
    searchClients: (query) => read(() => clients.filter((c) => c.name.includes(query) || c.phone.includes(query.replace(/^0/, '')))),
    register: (i) => write(() => {
      const b = brokers.find((x) => x.id === i.broker_id)!; const c = clients.find((x) => x.id === i.client_id)!;
      if (!rules.multiple_brokers && registrations.some((r) => r.client.id === c.id && r.broker.id !== b.id && r.state === 'active')) throw new Error('client_has_broker: x');
      registrations.unshift(reg(`r${registrations.length + 1}`, b, c, projects.findIndex((p) => p.id === i.project_id), 'active', 0, rules.registration_valid_days));
    }) as Promise<void>,
    endRegistration: (id, reason) => write(() => { Object.assign(registrations.find((r) => r.id === id)!, { state: 'ended', end_reason: reason, ended_at: now() }); }) as Promise<void>,
    rules: () => read(() => ({ ...rules, unpaid: unpaid() })),
    saveRules: async ({ apply_to_unpaid: yes, ...next }) => {
      let applied = 0;
      await write(() => {
        if (yes && next.commission_due !== rules.commission_due) for (const c of commissions) if ((c.status === 'pending' || c.status === 'approved') && c.due_rule !== next.commission_due) {
          c.due_rule = next.commission_due; applied += 1;
          c.is_due = next.commission_due === 'confirmation' || c.deal?.status === 'sold';
        }
        rules = clone(next);
      });
      return { ...clone(rules), applied, unpaid: unpaid() };
    },
    commissions: (f) => read(() => {
      const scoped = commissions.filter((c) => (!f.project || c.project.id === f.project) && (!f.broker || c.broker.id === f.broker));
      const totals = Object.fromEntries((['pending', 'approved', 'paid', 'cancelled'] as const).map((s) => {
        const rows = scoped.filter((c) => c.status === s);
        return [s, { count: rows.length, amount: rows.reduce((n, c) => n + Number(c.amount), 0) }];
      })) as CommissionList['totals'];
      const shown = scoped.filter((c) => !f.status || (f.status === 'recovery' ? c.recovery_status === 'needed' : c.status === f.status));
      return { totals, projects, brokers: brokers.map((b) => ({ id: b.id, name: b.name })), commissions: shown, recovery_needed: scoped.filter((c) => c.recovery_status === 'needed').length };
    }),
    commissionAction: (action, id, p = {}) => write(() => {
      const c = commissions.find((x) => x.id === id)!;
      if (action === 'approve') Object.assign(c, { status: 'approved', approved_at: now(), approved_by: 'يوسف · نموذج' });
      else if (action === 'pay' && c.is_due === false) throw new Error('commission_not_due: x');
      else if (action === 'pay' && !String(p.reference ?? '').trim() && !p.receipt_file_id) throw new Error('payment_proof: x');
      else if (action === 'pay') Object.assign(c, { status: 'paid', paid_at: now(), paid_on: p.paid_on, payment_reference: p.reference || null, payment_receipt_file_id: p.receipt_file_id ?? null, paid_by: 'يوسف · نموذج' });
      else Object.assign(c, { status: 'cancelled', cancel_reason: p.reason, cancelled_at: now() });
    }) as Promise<void>,
    uploadReceipt: async () => (await write(() => 'receipt-new')) as string,
    openReceipt: async () => undefined,
  };

  const reviewApi: ReviewApi = {
    portalOverview: () => read(() => ({
      can: { links: true, mandates: true, files: true }, projects,
      brokers: brokers.map((b) => ({ id: b.id, name: b.name, company: b.company, status: b.status, live_links: portal[b.id]?.links.filter((l) => l.state === 'live').length ?? 0,
        live_mandates: portal[b.id]?.mandates.filter((m) => m.live).length ?? 0, last_opened_at: b.id === 'b1' ? ago(1) : null, pending_requests: requests.filter((r) => r.status === 'pending' && r.broker.id === b.id).length })),
    })),
    portalBroker: (id) => read(() => portal[id] ?? { can: { links: true, mandates: true, files: true }, mandates: [], links: [], events: [] }),
    portalAction: async (action, p) => (await write(() => {
      const owner = portal[String(p.broker_id ?? '')] ?? Object.values(portal).find((d) => d.mandates.some((m) => m.id === p.id) || d.links.some((l) => l.id === p.id));
      if (action === 'mandate_save') {
        for (const m of owner!.mandates) if (m.project.id === p.project_id && m.status === 'active') Object.assign(m, { status: 'replaced', live: false, end_reason: 'terms_changed' });
        owner!.mandates.unshift(mandate(`m${Date.now()}`, projects.findIndex((x) => x.id === p.project_id), 'active', String(p.starts_on) <= day(0), {
          starts_on: String(p.starts_on), ends_on: String(p.ends_on), show_prices: Boolean(p.show_prices), prices_valid_until: (p.prices_valid_until as string) ?? null, note: String(p.note || '') || null, granted_at: now(), granted_by: 'يوسف · نموذج' }));
        return {};
      }
      if (action === 'mandate_revoke') { Object.assign(owner!.mandates.find((m) => m.id === p.id)!, { status: 'revoked', live: false, end_reason: p.reason }); return {}; }
      if (action === 'link_issue') {
        const days = Number(p.valid_days);
        if (!(days >= 1 && days <= 365)) throw new Error('link_days: x');
        owner!.links.unshift(link(`l${Date.now()}`, 'N3W9', 'live', { label: String(p.label || '') || null, expires_at: ahead(days), open_count: 0, last_opened_at: null, created_at: now() }));
        return { token: 'sample-token-N3W9', expires_at: ahead(days) };
      }
      if (action === 'link_revoke') { Object.assign(owner!.links.find((l) => l.id === p.id)!, { state: 'revoked', revoke_reason: p.reason, revoked_at: now() }); return {}; }
      if (action === 'file_approve') { Object.assign(files.find((f) => f.id === p.file_id)!, { approval: { id: `a${Date.now()}`, section: p.section, approved_at: now(), approved_by: 'يوسف · نموذج' } }); return {}; }
      if (action === 'file_remove') { Object.assign(files.find((f) => f.approval?.id === p.id)!, { approval: null }); return {}; }
      return {};
    })) as Record<string, unknown>,
    brokerFiles: () => read(() => files),
    requests: (st) => read(() => ({ requests: requests.filter((r) => r.status === st), rules })),
    requestAction: async (action, p) => (await write(() => {
      if (action === 'request_file') return {};
      const r = requests.find((x) => x.id === p.id)!;
      if (action === 'request_reject') Object.assign(r, { status: 'rejected', reviewed_at: now(), reviewed_by: 'يوسف · نموذج', decision_reason: p.reason });
      else Object.assign(r, { status: 'approved', reviewed_at: now(), reviewed_by: 'يوسف · نموذج', decision_reason: p.reason || null, review: { resolution: p.resolution } });
      return {};
    })) as Record<string, unknown>,
    commissionBasis: (id) => read(() => {
      const c = commissions.find((x) => x.id === id)!;
      return {
        registration: { id: 'r1', registered_at: ago(40), expires_at: ahead(50), status: 'active', request_id: id === '1' ? 'q0' : null, review_reason: null },
        reservation: { id: c.reservation_id, number: c.reservation_number, created_at: ago(12), status: 'confirmed', agreed_price: 1_250_000, signed_at: ago(11) },
        registered_after_reservation_request: id === '1', deal_value: c.deal_value, percent: c.percent, amount: c.amount,
        percent_source: c.broker.id === 'b2' ? 'rules' : 'broker', broker_percent_now: c.percent, rules_percent_now: rules.default_commission_percent,
        other_brokers_now: id === '1' ? [{ broker: 'سلمان الوسيط · نموذج', registered_at: ago(3), project_id: 'p1' }] : [], status: c.status, reviewed_at: c.basis_reviewed_at ?? null, broker: c.broker,
      };
    }),
    commissionReview: (action, id, p) => write(() => {
      const c = commissions.find((x) => x.id === id)!;
      if (action === 'basis_confirm') {
        if (p.deal_value !== undefined) Object.assign(c, { original_deal_value: c.deal_value, original_percent: c.percent, deal_value: Number(p.deal_value), percent: Number(p.percent), amount: Math.round(Number(p.deal_value) * Number(p.percent)) / 100 });
        Object.assign(c, { basis_reviewed_at: now(), basis_reviewed_by: 'يوسف · نموذج', basis_review: { reason: p.reason || null } });
      } else Object.assign(c, { recovery_status: 'resolved', recovery_outcome: p.outcome, recovery_note: p.reason, recovery_reviewed_at: now(), recovery_reviewed_by: 'يوسف · نموذج' });
    }) as Promise<void>,
  };

  // ---------------------------------------------------------------- deals
  const reps = [{ id: ME, name_ar: 'يوسف · نموذج', name_en: 'Yousef · sample' }];
  type Deal = { row: DealRow; data: Record<string, unknown>; financing: (Record<string, unknown> & { id: string; steps: DealStep[] }) | null; transfer: (Record<string, unknown> & { id: string; steps: DealStep[] }) | null; events: DealEvent[] };
  let seq = 0;
  const deal = (name: string, unit: string, st: DealRow['status'], o: Partial<DealRow> = {}): Deal => {
    seq += 1;
    const row: DealRow = {
      id: `d${seq}`, created_at: ago(20), updated_at: ago(1), number: `2026-11-S00${seq}`, status: st, reservation_date: ago(20), expires_at: ahead(10),
      sent_at: ago(19), client_signed_at: ago(18), receipt_at: ago(18), confirmed_at: st === 'draft' ? null : ago(17), sold_at: null, cancelled_at: null,
      payment_method: null, agreed_price: 1_250_000 + seq * 35_000, reservation_amount: 20_000, refund_status: null, refund_amount: null, hold_extended_at: null,
      handover: {}, client: { id: `c${seq}`, name, phone: `96655000040${seq}` }, unit: { id: `u${seq}`, number: unit, status: st === 'draft' ? 'requested_reservation' : 'reserved' },
      project: projects[0]!, sales_rep: reps[0]!, financing: null, transfer: null, ...o,
    };
    const data: Record<string, unknown> = { reservation_status: st, expires_at: row.expires_at, payment_method: row.payment_method, sales_rep: ME, sent_at: row.sent_at, client_signed_at: row.client_signed_at,
      payment_evidence_file_id: 'receipt', payment_evidence_at: row.receipt_at, confirmed_at: row.confirmed_at, reservation_amount: row.reservation_amount, agreed_price: row.agreed_price, ...(row.cancelled_at ? { cancelled_at: row.cancelled_at, cancel_reason: 'العميل غيّر رأيه' } : {}) };
    return { row, data, financing: null, transfer: null, events: [{ at: row.created_at, action: 'draft_reservation', details: null, by_ar: reps[0]!.name_ar, by_en: reps[0]!.name_en }] };
  };
  const step = (st: string, d: number, note?: string): DealStep => ({ status: st, date: day(-d), at: ago(d), by: ME, note });
  const deals: Deal[] = empty ? [] : [
    (() => { const d = deal('خالد الدوسري · نموذج', '3', 'confirmed', { payment_method: 'financing', expires_at: ahead(25) });
      d.financing = { id: 'f4', financing_status: 'valuation', bank_name: 'بنك نموذج', requested_amount: 900_000, last_step_at: ago(9), steps: [step('documents_required', 15), step('bank_submitted', 12, 'الملف كامل'), step('valuation', 9)] };
      d.row.financing = { id: 'f4', status: 'valuation', bank_name: 'بنك نموذج', last_step_at: ago(9) }; d.data.payment_method = 'financing';
      d.events.push({ at: ago(2), action: 'deal_note', details: { note: 'العميل يطلب موعداً للتقييم' }, by_ar: reps[0]!.name_ar, by_en: reps[0]!.name_en }); return d; })(),
    (() => { const d = deal('ريم الحربي · نموذج', '15', 'confirmed', { payment_method: 'cash', expires_at: ahead(12) });
      d.transfer = { id: 't5', transfer_status: 'scheduled', transfer_date: day(-2), last_step_at: ago(6), steps: [step('form_issued', 8), step('scheduled', 6)] };
      d.row.transfer = { id: 't5', status: 'scheduled', transfer_date: day(-2), last_step_at: ago(6) }; d.data.payment_method = 'cash'; return d; })(),
    (() => { const d = deal('عبدالله المطيري · نموذج', '9', 'sold', { payment_method: 'cash', sold_at: ago(3) });
      d.transfer = { id: 't6', transfer_status: 'completed', transfer_date: day(-3), deed_number: '310112004455', last_step_at: ago(3), steps: [step('form_issued', 6), step('completed', 3)] };
      d.row.transfer = { id: 't6', status: 'completed', transfer_date: day(-3), last_step_at: ago(3) }; Object.assign(d.data, { payment_method: 'cash', reservation_status: 'sold' }); d.row.unit.status = 'sold'; return d; })(),
    deal('نورة الشهري · نموذج', '21', 'confirmed', { expires_at: ahead(2) }),
    // One card for each kind of wait: the client, the company, and a refund.
    deal('سارة القحطاني · نموذج', '24', 'draft', { sent_at: ago(2), client_signed_at: null, receipt_at: null }),
    deal('فهد العتيبي · نموذج', '30', 'draft', { sent_at: ago(4), client_signed_at: ago(3), receipt_at: ago(1) }),
    deal('هند الزهراني · نموذج', '33', 'cancelled', { cancelled_at: ago(2), unit: { id: 'u7', number: '33', status: 'available' } }),
    deal('ماجد السبيعي · نموذج', '36', 'cancelled', { cancelled_at: ago(1), confirmed_at: null, unit: { id: 'u8', number: '36', status: 'available' } }),
    deal('لمى العنزي · نموذج', '39', 'cancelled', { cancelled_at: ago(30), unit: { id: 'u9', number: '39', status: 'available' } }),
    deal('رنا الغامدي · نموذج', '42', 'cancelled', { cancelled_at: ago(12), unit: { id: 'u10', number: '42', status: 'available' } }),
    // Requests that ran out with a cheque nobody confirmed: one undecided, one with an amount a colleague typed.
    deal('هدى السبيعي · نموذج', '45', 'expired', { receipt_at: null, unit: { id: 'u11', number: '45', status: 'available' }, unconfirmed: 'cheque' }),
    deal('ماجد الشمري · نموذج', '48', 'expired', { receipt_at: null, unit: { id: 'u12', number: '48', status: 'available' } }),
  ];
  const funds = sampleMoney(deals.map((d) => ({ id: d.row.id, unit: d.row.unit.number ?? '', status: d.row.status })));
  const moneyApi = moneyApiOf(funds, role === 'manager' ? { request: true, approve: true, pay: true } : { request: false, approve: false, pay: false }, (work) => write(work));
  const find = (id: string) => { const d = deals.find((x) => x.row.id === id); if (!d) throw new Error('deal_not_found: x'); return d; };
  const event = (d: Deal, action: string, details: Record<string, unknown>) => d.events.push({ at: now(), action, details, by_ar: reps[0]!.name_ar, by_en: reps[0]!.name_en });
  const sync = (d: Deal) => {
    Object.assign(d.row, { status: d.data.reservation_status, expires_at: d.data.expires_at, payment_method: d.data.payment_method ?? null, updated_at: now(),
      handover: { planned_date: d.data.handover_planned_date as string | undefined, completed_at: d.data.handover_completed_at as string | undefined, report_file_id: d.data.handover_report_file_id as string | undefined } });
    d.row.financing = d.financing ? { id: d.financing.id, status: d.financing.financing_status as never, bank_name: (d.financing.bank_name as string) ?? null, last_step_at: d.financing.last_step_at as string } : null;
    d.row.transfer = d.transfer ? { id: d.transfer.id, status: d.transfer.transfer_status as never, transfer_date: (d.transfer.transfer_date as string) ?? null, last_step_at: d.transfer.last_step_at as string } : null;
  };
  const dealsApi: DealsApi = {
    list: async () => { const states = await Promise.all(deals.map((d) => moneyApi.load(d.row.id))); return read(() => ({ can_manage: role === 'manager', can_extend: role === 'manager', deals: deals.map((d, i) => ({ ...d.row, money_state: states[i]!.state })) })); },
    state: (id) => read(() => { const d = find(id); return { reservation: { ...d.data, id }, financing: d.financing, transfer: d.transfer, unit_status: d.row.unit.status, can_write: true, can_extend: role === 'manager', events: d.events } as DealState; }),
    action: (action: DealAction, id, p = {}) => write(() => {
      const d = find(id);
      const date = String(p.date || day(0)); const note = String(p.note ?? '').trim() || undefined;
      if (action === 'set_method') { d.data.payment_method = p.payment_method; event(d, 'deal_set_method', { payment_method: p.payment_method }); }
      else if (action === 'financing_step') {
        if (p.status === 'completed' && !p.reference && !p.file_id) throw new Error("evidence_required: Write the bank's approval or contract reference, or attach the bank's letter");
        d.financing = { ...(d.financing ?? { id: `f-${id}`, steps: [] }), financing_status: p.status, last_step_at: now(), ...(p.bank_name ? { bank_name: p.bank_name } : {}), ...(p.requested_amount ? { requested_amount: Number(p.requested_amount) } : {}) } as Deal['financing'];
        d.financing!.steps = [...d.financing!.steps, { status: String(p.status), date, at: now(), by: ME, note }];
        event(d, 'deal_financing_step', { status: p.status, bank_name: p.bank_name || undefined, note });
      } else if (action === 'transfer_step') {
        if (p.status === 'completed' && !p.deed_number && !p.file_id) throw new Error('evidence_required: Write the deed or sale contract number, or attach the transfer document');
        d.transfer = { ...(d.transfer ?? { id: `t-${id}`, steps: [] }), transfer_status: p.status, last_step_at: now(), ...(p.deed_number ? { deed_number: p.deed_number } : {}) } as Deal['transfer'];
        d.transfer!.steps = [...d.transfer!.steps, { status: String(p.status), date, at: now(), by: ME, note }];
        if (p.status === 'completed') { d.data.reservation_status = 'sold'; d.row.unit.status = 'sold'; }
        event(d, 'deal_transfer_step', { status: p.status, deed_number: p.deed_number || undefined, note });
      } else if (action === 'handover') {
        if (p.planned_date) d.data.handover_planned_date = p.planned_date;
        if ('inspection_notes' in p) d.data.handover_inspection_notes = p.inspection_notes;
        if (p.report_file_id) d.data.handover_report_file_id = p.report_file_id;
        if (p.keys_handed) Object.assign(d.data, { handover_date: date, handover_received_by: p.received_by, handover_completed_at: now() });
        event(d, 'deal_handover', { planned_date: p.planned_date || undefined, keys_handed: p.keys_handed || undefined, received_by: p.received_by || undefined });
      } else if (action === 'extend_hold') {
        d.data.expires_at = new Date(`${date}T23:59:59+03:00`).toISOString(); d.data.hold_extension_reason = note; event(d, 'deal_extend_hold', { until: d.data.expires_at, note });
      } else { if (!note) throw new Error('Write the note'); event(d, 'deal_note', { note }); }
      sync(d);
    }) as Promise<void>,
  };
  const gates: ReservationGateActions = {
    listFiles: async () => [{ id: 'receipt', name: 'إيصال العربون · نموذج.jpg', mime: 'image/jpeg' }],
    viewFile: async () => ({ mime_type: 'image/svg+xml', url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#fff"/><text x="20" y="100" font-size="20">Sample receipt</text></svg>') }),
    staff: async <T,>(action: string, id: string) => {
      if (action !== 'state') return { token: 'sample', phone: '966550000401' } as T;
      const d = find(id);
      return { data: d.data, signatures: [], events: [], document_hash: null, link: null, signed_copy: null, company_signature_ready: true, held: false, document: null } as T;
    },
    run: async (action, id, payload = {}) => {
      await write(() => undefined);
      const d = find(id);
      if (action === 'cancel_reservation') {
        if (!String(payload.reason ?? '').trim()) throw new Error('reason_required: Write why the reservation is cancelled');
        decideSample(funds[id]!, payload.money as Record<string, unknown> | undefined);
        Object.assign(d.data, { reservation_status: 'cancelled', cancelled_at: now(), cancel_reason: payload.reason });
      }
      event(d, action, payload);
      sync(d);
    },
  };
  const requestsApi: ReservationRequestsApi = {
    list: async () => ({ can_manage: true, requests: sampleWanted ? sampleRequests() : [] }),
    decline: async () => undefined,
  };
  const collectionsApi: CollectionsApi = {
    list: async () => { throw new Error('The design preview has no collections list.'); },
    schedule: async (id) => ({
      reservation: { id, status: funds[id]?.closed ? 'cancelled' : 'confirmed', handover_planned_date: null }, deal_value: 1_250_000, fee_deducted: 20_000, target: 1_230_000, schedule: { id: `s-${id}`, source: 'manual', version: 1, updated_at: now() },
      totals: { instalments: 1, scheduled: 1_230_000, paid: 0, waived: 0, outstanding: 1_230_000, due_count: 1, due_amount: 1_230_000, overdue_count: 0, overdue_amount: 0, next_due_date: day(30) },
      lines: [{ id: `l-${id}`, kind: 'custom', label_ar: 'دفعة واحدة', label_en: 'One instalment', due_date: day(30), amount: 1_230_000, paid: 0, outstanding: 1_230_000, status: 'due', days_late: 0, waive_reason: null, payments: [] }],
      plans: [], rules: { grace_days: 0, deduct_reservation_fee: true, schedule_must_match_deal: true, default_interval_months: 3, reminders_enabled: false, reminder_days_before: [], reminder_days_after: [], payment_methods: [{ value: 'bank_transfer', label_ar: 'تحويل بنكي', label_en: 'Bank transfer', needs_reference: true }] },
    } as DealSchedule),
    preview: async () => { throw new Error('The design preview has no schedule preview.'); },
    // Only a payment whose reversal was refused, recorded again from the money card.
    action: async (action, tx, p) => {
      const back = action === 'payment_record' ? funds[tx]?.reversed.find((r) => r.status === 'refused' && r.instalment_id === p?.instalment_id && r.amount === p?.amount) : undefined;
      if (!back) throw new Error('The design preview does not change schedules.');
      await write(() => { back.status = 'replaced'; funds[tx]!.payments += back.amount; });
    },
    rules: async () => { throw new Error('none'); },
    saveRules: async () => { throw new Error('none'); },
    reminderStatus: async () => { throw new Error('none'); },
    uploadReceipt: async (file) => `sample-${file.name}`,
    openReceipt: async () => undefined,
  };
  const access: MyAccess = { user_id: ME, is_owner: false, kinds: [], model_grants: [], workspaces: [
    { id: 's', kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false, permissions: GRANTS[role] },
    { id: 'i', kind: 'inventory', name_en: 'Inventory', name_ar: 'المخزون', member: true, can_configure: false, permissions: role === 'manager' ? { 'projects.edit': 'all' } : {} },
  ] } as unknown as MyAccess;
  return { brokersApi, reviewApi, dealsApi, moneyApi, gates, requestsApi, collectionsApi, access };
}

/** Three sample reservation requests: one from the website, one from the WhatsApp assistant, one whose unit went. */
function sampleRequests(): ReservationRequestRow[] {
  const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const base = { task_id: 't1', task_error: null, started_at: null, declined_at: null, decline_reason: null, reservation: null,
    owner: { id: 'u1', name_ar: 'يوسف · نموذج', name_en: 'Yousef · sample' }, project: { id: 'p1', name: 'مشروع نموذج الشمال' } };
  return [
    { ...base, id: 'rq1', status: 'new', source: 'whatsapp_assistant', requested_at: at(2), submitted: { lang: 'ar' },
      client: { id: 'c1', name: 'سارة · نموذج', phone: '0500000201' }, unit: { id: 'un1', number: 'A-12', status: 'available' } },
    { ...base, id: 'rq2', status: 'new', source: 'website', requested_at: at(30), submitted: { name: 'خالد · نموذج', phone: '0500000202', message: 'أرغب بحجز الوحدة إذا كانت الدفعة الأولى 10%.' },
      client: { id: 'c2', name: 'خالد · نموذج', phone: '0500000202' }, unit: { id: 'un2', number: 'B-03', status: 'available' } },
    { ...base, id: 'rq3', status: 'unit_unavailable', source: 'whatsapp_assistant', requested_at: at(80), submitted: {}, task_error: 'no_owner',
      client: { id: 'c3', name: 'نورة · نموذج', phone: '0500000203' }, unit: { id: 'un3', number: 'C-07', status: 'sold' } },
  ];
}
