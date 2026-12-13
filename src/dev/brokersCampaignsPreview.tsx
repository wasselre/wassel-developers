// Disposable local QA for campaigns and brokers (docs/sales/broker-portal.md, docs/campaign-results.md):
// the Sales → Brokers «Requests» and «Portal» parts, the commission review steps, the Marketing
// «Cost per reservation» tab and the public broker page, driven by in-memory stand-ins that follow the
// database's rules loosely. Every rule that matters is proven in scripts/test-broker-campaigns-database.mjs;
// this page only shows the screens. DEV only, no backend, synthetic people; nothing is saved or sent.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { supabase } from '@/lib/supabase';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import { useCompanyStore } from '@/lib/companyProfile/client';
import { EMPTY_COMPANY_PROFILE } from '@/lib/companyProfile/format';
import { BrokersApiContext, type BrokersApi, type Commission } from '@/lib/commerce/brokers';
import {
  ReviewApiContext, type BrokerFileRow, type Mandate, type PortalLink, type RegistrationRequest, type ReviewApi,
} from '@/lib/commerce/brokerPortal';
import { CostReportApiContext, type CostReport, type CostReportApi } from '@/lib/campaignResults/client';
import BrokersPage from '@/pages/Sales/Brokers/BrokersPage';
import CommissionsPage from '@/pages/Sales/Brokers/CommissionsPage';
import { CostPerReservation } from '@/pages/Marketing/paidAds/CostPerReservation';
import BrokerPortalPage from '@/pages/BrokerPortal/BrokerPortalPage';
import '@/index.css';
import '@/pages/Sales/sales.css';
import '@/pages/Marketing/studio.css';
import '@/pages/Marketing/sectionPages.css';
if (!import.meta.env.DEV || supabase) throw Error('Synthetic campaigns and brokers QA requires DEV with no database configured');

const ME = '00000000-0000-4000-8000-000000000001';
const now = () => new Date().toISOString();
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const projects = [{ id: 'p1', name: 'مشروع تجريبي ١' }, { id: 'p2', name: 'مشروع تجريبي ٢' }];
const fail = (code: string) => Promise.reject(new Error(`${code}: refused`));

// ---------------------------------------------------------------- brokers (the parts of BrokersApi these screens read)
const rules = { registration_valid_days: 90, multiple_brokers: false, default_commission_percent: 2.5 };
const brokerRows = [
  { id: 'b1', name: 'مكتب الوسيط الأول (تجربة)', company: 'شركة تجريبية للعقار', phone: '966500000101', fal_licence: 'FAL-1200001', status: 'active' as const, commission_percent: 3, version: 1, updated_at: now(), live_registrations: 1 },
  { id: 'b2', name: 'سلمان الوسيط (تجربة)', company: null, phone: '966500000102', fal_licence: null, status: 'active' as const, commission_percent: null, version: 1, updated_at: now(), live_registrations: 0 },
];
const commission = (id: string, extra: Partial<Commission>): Commission => ({
  id, status: 'pending', created_at: now(), reservation_id: `tx-${id}`, deal_value: 1_250_000, percent: 2.5, amount: 31_250, approved_at: null, paid_at: null, paid_on: null,
  payment_reference: null, cancelled_at: null, cancel_reason: null, reservation_status: 'confirmed', reservation_number: `2026-11-QA${id}`,
  broker: { id: 'b1', name: brokerRows[0]!.name, company: brokerRows[0]!.company }, client: { id: 'c1', name: 'سارة (تجربة)' }, project: projects[0]!,
  unit: { id: `u${id}`, number: `A-${id}` }, recovery_status: 'none', ...extra });
const commissions: Commission[] = [
  commission('1', {}),
  commission('2', { basis_reviewed_at: now(), basis_reviewed_by: 'مراجع (تجربة)', basis_review: { reason: 'اتفاق مكتوب', corrected: true }, original_percent: 3, percent: 2.5 }),
  commission('3', { status: 'paid', approved_by: 'معتمد (تجربة)', paid_by: 'محاسب (تجربة)', paid_on: day(-10), reservation_status: 'cancelled', recovery_status: 'needed',
    basis_reviewed_at: now(), basis_reviewed_by: 'مراجع (تجربة)' }),
];
const brokersApi: BrokersApi = {
  uploadReceipt: async () => 'receipt',
  openReceipt: async () => undefined,
  directory: async () => ({ rules, brokers: structuredClone(brokerRows) }),
  saveBroker: async () => undefined,
  registrations: async () => ({ total: 0, registrations: [], rules, brokers: brokerRows.map((b) => ({ id: b.id, name: b.name, company: b.company })), projects, can_manage: true }),
  searchClients: async () => [{ id: 'c9', name: 'عميل له وسيط (تجربة)', phone: '966550000209' }],
  register: () => fail('client_has_broker'),
  endRegistration: async () => undefined,
  rules: async () => rules,
  saveRules: async (r) => r,
  commissions: async (f) => {
    const rows = commissions.filter((c) => !f.status || (f.status === 'recovery' ? c.recovery_status === 'needed' : c.status === f.status));
    const totals = Object.fromEntries((['pending', 'approved', 'paid', 'cancelled'] as const).map((s) => [s, { count: commissions.filter((c) => c.status === s).length, amount: 0 }]));
    return structuredClone({ totals, projects, brokers: brokerRows.map((b) => ({ id: b.id, name: b.name })), commissions: rows,
      recovery_needed: commissions.filter((c) => c.recovery_status === 'needed').length }) as never;
  },
  commissionAction: async (action, id) => {
    const c = commissions.find((x) => x.id === id)!;
    if (action === 'approve') { if (!c.basis_reviewed_at) return fail('basis_review_required'); Object.assign(c, { status: 'approved', approved_by: 'أنا (تجربة)' }); }
    if (action === 'pay') Object.assign(c, { status: 'paid', paid_by: 'أنا (تجربة)', paid_on: day(0) });
    if (action === 'cancel') Object.assign(c, { status: 'cancelled' });
  },
};

// ---------------------------------------------------------------- review and portal
const mandates: Record<string, Mandate[]> = {
  b1: [{ id: 'm1', project: projects[0]!, starts_on: day(-5), ends_on: day(60), show_prices: true, prices_valid_until: day(30), note: null, status: 'active', live: true,
    granted_at: now(), granted_by: 'مدير المبيعات (تجربة)', ended_at: null, end_reason: null }],
  b2: [],
};
const links: Record<string, PortalLink[]> = {
  b1: [{ id: 'l1', hint: '9f3a', label: 'واتساب', created_at: now(), expires_at: day(30), revoked_at: null, revoke_reason: null, last_opened_at: now(), open_count: 4, state: 'live', created_by: 'مدير المبيعات (تجربة)' }],
  b2: [],
};
const files: BrokerFileRow[] = [
  { id: 'f1', name: 'الصورة الرئيسية', kind: 'image', mime_type: 'image/jpeg', size_bytes: 400000, primary_category: 'hero_image', document_type: 'photo', confidentiality: 'internal', usage_rights: null, shareable: true, linked_to: 'project',
    approval: { id: 'a1', section: 'photos', approved_at: now(), approved_by: 'مدير المبيعات (تجربة)' } },
  { id: 'f2', name: 'بروشور المشروع', kind: 'pdf', mime_type: 'application/pdf', size_bytes: 2000000, primary_category: 'brochure', document_type: 'brochure', confidentiality: 'internal', usage_rights: null, shareable: true, linked_to: 'project', approval: null },
  { id: 'f3', name: 'مخطط A', kind: 'image', mime_type: 'image/png', size_bytes: 300000, primary_category: 'unit_plan', document_type: 'floor_plan', confidentiality: 'internal', usage_rights: null, shareable: true, linked_to: 'unit', approval: null },
  { id: 'f4', name: 'تصميم منافس', kind: 'image', mime_type: 'image/jpeg', size_bytes: 300000, primary_category: 'design', document_type: 'design', confidentiality: 'internal', usage_rights: 'internal_only', shareable: false, linked_to: 'project', approval: null },
];
const requests: RegistrationRequest[] = [
  { id: 'q1', status: 'pending', origin: 'portal', created_at: now(), client_name: 'فهد (تجربة)', client_phone: '966550000202', note: 'قابلته في المعرض',
    broker: { id: 'b1', name: brokerRows[0]!.name, company: brokerRows[0]!.company, status: 'active' }, project: projects[0]!, created_by: null, reviewed_at: null, reviewed_by: null,
    decision_reason: null, review: null,
    matches: [{ client: { id: 'c2', name: 'فهد العتيبي (تجربة)', created_at: day(-40), owner: 'يوسف (تجربة)' }, client_known_before: true, phone_matches: true, already_registered: false, multiple_brokers: false,
      other_brokers: [{ registration_id: 'r9', broker: { id: 'b2', name: brokerRows[1]!.name, company: null }, project: projects[0]!, registered_at: day(-20), expires_at: day(70) }] }] },
  { id: 'q2', status: 'pending', origin: 'portal', created_at: now(), client_name: 'نورة (تجربة)', client_phone: '966550000203', note: null,
    broker: { id: 'b1', name: brokerRows[0]!.name, company: brokerRows[0]!.company, status: 'active' }, project: projects[1]!, created_by: null, reviewed_at: null, reviewed_by: null, decision_reason: null, review: null, matches: [] },
];
let seq = 0;
const reviewApi: ReviewApi = {
  portalOverview: async () => structuredClone({ can: { links: role !== 'viewer', mandates: role !== 'viewer', files: role !== 'viewer' }, projects,
    brokers: brokerRows.map((b) => ({ id: b.id, name: b.name, company: b.company, status: b.status, live_links: links[b.id]!.filter((l) => l.state === 'live').length,
      live_mandates: mandates[b.id]!.filter((m) => m.live).length, last_opened_at: links[b.id]![0]?.last_opened_at ?? null, pending_requests: requests.filter((r) => r.broker.id === b.id && r.status === 'pending').length })) }),
  portalBroker: async (id) => structuredClone({ can: { links: role !== 'viewer', mandates: role !== 'viewer', files: role !== 'viewer' }, links: links[id]!, mandates: mandates[id]!,
    events: [{ at: now(), event: 'opened' as const, project: null, unit: null, file: null, link_hint: '9f3a' }, { at: now(), event: 'file_downloaded' as const, project: projects[0]!.name, unit: null, file: 'الصورة الرئيسية', link_hint: '9f3a' },
      { at: now(), event: 'registration_requested' as const, project: projects[0]!.name, unit: null, file: null, link_hint: '9f3a' }] }),
  portalAction: async (action, p) => {
    if (action === 'link_issue') {
      if (!mandates[String(p.broker_id)]!.some((m) => m.live)) return fail('no_mandate');
      const token = Array.from({ length: 48 }, (_, i) => '0123456789abcdef'[(i * 7 + ++seq) % 16]).join('');
      links[String(p.broker_id)]!.unshift({ id: `l${++seq}`, hint: token.slice(-4), label: String(p.label || '') || null, created_at: now(), expires_at: day(Number(p.valid_days) || 90),
        revoked_at: null, revoke_reason: null, last_opened_at: null, open_count: 0, state: 'live', created_by: 'أنا (تجربة)' });
      return { ok: true, token, expires_at: day(Number(p.valid_days) || 90) };
    }
    if (action === 'link_revoke') { for (const l of Object.values(links).flat()) if (l.id === p.id) Object.assign(l, { state: 'revoked', revoked_at: now(), revoke_reason: p.reason }); return { ok: true }; }
    if (action === 'mandate_save') {
      const list = mandates[String(p.broker_id)]!;
      for (const m of list) if (m.project.id === p.project_id && m.status === 'active') Object.assign(m, { status: 'replaced', live: false, end_reason: 'terms_changed' });
      list.unshift({ id: `m${++seq}`, project: projects.find((x) => x.id === p.project_id)!, starts_on: String(p.starts_on), ends_on: String(p.ends_on), show_prices: !!p.show_prices,
        prices_valid_until: (p.prices_valid_until as string | null) ?? null, note: (p.note as string) || null, status: 'active', live: true, granted_at: now(), granted_by: 'أنا (تجربة)', ended_at: null, end_reason: null });
      return { ok: true };
    }
    if (action === 'mandate_revoke') { for (const m of Object.values(mandates).flat()) if (m.id === p.id) Object.assign(m, { status: 'revoked', live: false, end_reason: p.reason }); return { ok: true }; }
    if (action === 'file_approve') { const f = files.find((x) => x.id === p.file_id)!; f.approval = { id: `a${++seq}`, section: p.section as never, approved_at: now(), approved_by: 'أنا (تجربة)' }; return { ok: true }; }
    if (action === 'file_remove') { for (const f of files) if (f.approval?.id === p.id) f.approval = null; return { ok: true }; }
    return fail('unknown_action');
  },
  brokerFiles: async () => structuredClone(files),
  requests: async (status) => structuredClone({ requests: requests.filter((r) => r.status === status), rules }),
  requestAction: async (action, p) => {
    const r = requests.find((x) => x.id === p.id);
    if (action === 'request_file') return { ok: true };
    if (!r) return fail('request_not_found');
    if (action === 'request_reject') Object.assign(r, { status: 'rejected', reviewed_at: now(), reviewed_by: 'أنا (تجربة)', decision_reason: p.reason });
    if (action === 'request_approve') Object.assign(r, { status: 'approved', reviewed_at: now(), reviewed_by: 'أنا (تجربة)', decision_reason: p.reason, review: { resolution: p.resolution } });
    return { ok: true };
  },
  commissionBasis: async (id) => {
    const c = commissions.find((x) => x.id === id)!;
    return { registration: { id: 'r1', registered_at: day(-30), expires_at: day(60), status: 'active', request_id: 'q0', review_reason: null },
      reservation: { id: c.reservation_id, number: c.reservation_number, created_at: day(-3), status: 'confirmed', agreed_price: 1_250_000, signed_at: day(-2) },
      registered_after_reservation_request: false, deal_value: c.deal_value, percent: c.percent, amount: c.amount, percent_source: 'rules', broker_percent_now: null, rules_percent_now: 2.5,
      other_brokers_now: [], status: c.status, reviewed_at: c.basis_reviewed_at ?? null, broker: c.broker };
  },
  commissionReview: async (action, id, p) => {
    const c = commissions.find((x) => x.id === id)!;
    if (action === 'basis_confirm') Object.assign(c, { basis_reviewed_at: now(), basis_reviewed_by: 'أنا (تجربة)', basis_review: { reason: p.reason ?? null } });
    if (action === 'recovery_decide') Object.assign(c, { recovery_status: 'resolved', recovery_outcome: p.outcome, recovery_note: p.reason, recovery_reviewed_at: now(), recovery_reviewed_by: 'أنا (تجربة)' });
  },
};

// ---------------------------------------------------------------- the cost report
const report = (campaign: string | null): CostReport => ({
  from: day(-29), to: day(0), model: 'last', currency: 'SAR', stamped_now: 2,
  coverage: { state: 'covered', covered_from: day(-90), covered_to: day(0), last_success_at: now(), enabled: true },
  campaigns: [
    { campaign_id: 'cB', name: 'حملة الربيع (تجربة)', status: 'active', meta_campaign_ids: ['120200000000000002'], spend: 3000, spend_status: 'known', spend_reason: null,
      arrivals: 41, visits: 6, signed: 2, cancelled_after_signing: 1, signed_time_unknown: 0, sold: 1, cost_per_signed: 1500, cost_reason: null },
    { campaign_id: 'cA', name: 'حملة الافتتاح (تجربة)', status: 'active', meta_campaign_ids: ['120200000000000001'], spend: 2000, spend_status: 'known', spend_reason: null,
      arrivals: 18, visits: 2, signed: 0, cancelled_after_signing: 0, signed_time_unknown: 0, sold: 0, cost_per_signed: null, cost_reason: 'no_signed_reservations' },
    { campaign_id: 'cO', name: 'حملة عضوية (تجربة)', status: 'active', meta_campaign_ids: [], spend: null, spend_status: 'unknown', spend_reason: 'no_meta_campaign',
      arrivals: 0, visits: 1, signed: 1, cancelled_after_signing: 0, signed_time_unknown: 0, sold: 0, cost_per_signed: null, cost_reason: 'spend_unknown' },
  ],
  unlinked_meta: [{ meta_campaign_id: '120200000000000007', name: 'حملة ميتا قديمة (تجربة)', spend: 450, spend_known_part: 450, spend_status: 'known', signed: 0 }],
  unattributed: { signed: 1, signed_total: 4 },
  reservations: campaign ? [{ record_id: 'tx1', number: '2026-11-0007', project: projects[0]!.name, unit: 'A-12', status: 'sold', signed_at: now(), sold_at: now(),
    touch: { campaign_id: 'cB', campaign_name: 'حملة الربيع (تجربة)', meta_campaign_id: '120200000000000002', meta_ad_id: '120220000000000002', content_round: 2 },
    stamped: { campaign_id: 'cO', campaign_name: 'حملة عضوية (تجربة)' },
    corrections: [{ id: 'o1', touch: { campaign_id: 'cB' }, reason: 'ذكر العميل الحملة في المكالمة', at: now(), by: 'مدير التسويق (تجربة)' }] }] : null,
  can_correct: role !== 'viewer',
});
const costApi: CostReportApi = { report: async (_f, _t, _m, campaign = null) => report(campaign ?? null), correct: async () => undefined };

// ---------------------------------------------------------------- the public broker page (fetch answered here)
const TOKEN = 'abcdef0123456789'.repeat(3);
const realFetch = window.fetch.bind(window);
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith('/api/broker-portal')) return realFetch(input, init);
  const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
  const card = { id: 'p1', name: projects[0]!.name, status: { ar: 'متاح للبيع', en: 'Selling' }, construction_status: { ar: 'تحت الإنشاء', en: 'Under construction' },
    unit_types: [{ ar: 'فيلا', en: 'Villa' }], location: { district: { ar: 'حي التجربة', en: 'Test District' }, city: { ar: 'الرياض', en: 'Riyadh' }, lat: 24.7, lng: 46.6, map_url: null },
    unit_count: 2, available_units: 2, reserved_units: 0, sold_units: 0, available_price_range: null, available_area_range: { min: 200, max: 300 }, bedroom_range: { min: 3, max: 4 },
    avg_price_per_m2: null, handover_date: '2027-06-30', down_payment_percent: null, cover: null };
  if (url === '/api/broker-portal-send') {
    if (body.action === 'register') return String(body.clientPhone ?? '').replace(/\D/g, '').length < 9 ? json({ error: 'Write a valid phone number', code: 'client_phone' }, 422) : json({ ok: true, status: 'pending' });
    if (body.action === 'message') return json({ message: { ar: `${card.name}\n📸 الصور: https://co.example/v/AbCdEf234567/photos`, en: `${card.name}\n📸 Photos: https://co.example/v/AbCdEf234567/photos` }, tracked: true, can_send: false });
    return json({ ok: false, reason: 'sending_off' });
  }
  if (body.action === 'project') {
    return json({ project: { ...card, description: 'وصف تسويقي للمشروع (تجربة)', features: ['مسبح'], services: [], guarantees: [], landmarks: [], payment_plans: [], payment_plan_summary: null,
      links: { developer_brochure: null, brochure: null, page: null } },
    units: [{ id: 'u1', code: 'A-1', number: '1', building: null, model: null, type: { ar: 'فيلا', en: 'Villa' }, floor: null, bedrooms: 4, bathrooms: 4, area: 300, price: null, status: 'available',
      status_label: { ar: 'متاحة', en: 'Available' }, components: [], payment_plans: [], plan_file_id: null }], files: [], hosted_videos: [], expires_at: now() });
  }
  if (body.action === 'library') return json({ projects: [{ id: 'p1', name: card.name }], files: [], hosted_videos: [] });
  return json({ portal: { title_ar: 'شركة تجريبية', title_en: 'Test Developer' }, developer: { name: 'شركة تجريبية', phone: null, website: null }, projects: [card], can_send: false, expires_at: now() });
}) as typeof fetch;

// ---------------------------------------------------------------- access and the page
type Role = 'manager' | 'viewer' | 'outsider';
let role: Role = 'manager';
const SALES_KEYS = ['brokers.view', 'brokers.manage', 'brokers.registrations.view', 'brokers.registrations.manage', 'brokers.registrations.review', 'brokers.portal.view',
  'brokers.portal.manage', 'brokers.mandates.manage', 'brokers.files.manage', 'commissions.view', 'commissions.review', 'commissions.approve', 'commissions.pay', 'commissions.cancel', 'commissions.recovery'];
const grants: Record<Role, { sales: string[]; marketing: string[] }> = {
  manager: { sales: SALES_KEYS, marketing: ['campaigns.cost_report', 'attribution.override'] },
  viewer: { sales: ['brokers.view', 'brokers.portal.view', 'commissions.view'], marketing: ['campaigns.cost_report'] },
  outsider: { sales: ['brokers.view'], marketing: [] },
};
const access = (r: Role): MyAccess => ({ user_id: ME, is_owner: false, kinds: [], model_grants: [], workspaces: [
  { id: 's', kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false, permissions: Object.fromEntries(grants[r].sales.map((k) => [k, 'all'])) },
  { id: 'm', kind: 'marketing', name_en: 'Marketing', name_ar: 'التسويق', member: true, can_configure: false, permissions: Object.fromEntries(grants[r].marketing.map((k) => [k, 'all'])) },
] } as MyAccess);
useAccessStore.setState({ me: access('manager'), status: 'ready', error: '' });
useAppStore.setState({ initialized: true, currentUserId: ME, language: 'ar' } as never);
useCompanyStore.getState().apply({ ...EMPTY_COMPANY_PROFILE, display_name_ar: 'شركة تجريبية', display_name_en: 'Test Developer' });

function Preview() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const [view, setView] = useState<'brokers' | 'commissions' | 'cost' | 'portal'>('brokers');
  const [who, setWho] = useState<Role>('manager');
  const [key, setKey] = useState(0);
  const pick = (r: Role) => { role = r; useAccessStore.setState({ me: access(r) }); setWho(r); setKey((k) => k + 1); };
  if (view === 'portal') {
    return <div>
      <button className="fixed bottom-3 start-3 z-[100] rounded bg-black px-3 py-1 text-xs text-white" onClick={() => setView('brokers')}>QA: back</button>
      <MemoryRouter initialEntries={[`/brokers/${TOKEN}`]}><Routes><Route path="/brokers/:token" element={<BrokerPortalPage />} /></Routes></MemoryRouter>
    </div>;
  }
  return <MemoryRouter>
    <BrokersApiContext.Provider value={brokersApi}><ReviewApiContext.Provider value={reviewApi}><CostReportApiContext.Provider value={costApi}>
      <div dir={isAr ? 'rtl' : 'ltr'} className="mx-auto max-w-6xl space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 p-2 text-xs">
          <strong>QA</strong>
          {(['brokers', 'commissions', 'cost', 'portal'] as const).map((v) => <button key={v} className={`app-secondary ${view === v ? 'font-bold' : ''}`} onClick={() => setView(v)}>{v}</button>)}
          <span className="ms-4">{isAr ? 'الدور' : 'Role'}:</span>
          {(['manager', 'viewer', 'outsider'] as const).map((r) => <button key={r} className={`app-secondary ${who === r ? 'font-bold' : ''}`} onClick={() => pick(r)}>{r}</button>)}
          <button className="app-secondary" onClick={() => useAppStore.setState({ language: isAr ? 'en' : 'ar' } as never)}>{isAr ? 'English' : 'العربية'}</button>
        </div>
        <div key={`${key}-${view}`}>
          {view === 'brokers' && <BrokersPage />}
          {view === 'commissions' && <CommissionsPage />}
          {view === 'cost' && <div className="app-studio"><CostPerReservation days={30} /></div>}
        </div>
      </div>
    </CostReportApiContext.Provider></ReviewApiContext.Provider></BrokersApiContext.Provider>
  </MemoryRouter>;
}

createRoot(document.getElementById('root')!).render(<Preview />);
