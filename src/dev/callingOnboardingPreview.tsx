// Local preview: Settings → Calling with automatic Hatif onboarding (Sales V1 S6), against the fake Hatif partner.
// No database, no provider, no request leaves the browser. Open /calling-onboarding-preview.html?state=<name>&lang=en.
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import { isSupabaseConfigured } from '@/lib/supabase';
import { setPreviewService } from '@/lib/services';
import RequireConfigAccess from '@/components/guards/RequireConfigAccess';
import CallingRoute from '@/pages/Settings/Calling/CallingRoute';
import { setPreviewBackend } from '@/pages/Settings/Calling/api';
import { setOnboardingPreviewBackend, type OnboardingResponse } from '@/pages/Settings/Calling/onboardingApi';
import type { OnboardingState, OnboardingView } from '@/pages/Settings/Calling/onboarding';
import type { CallingConnection } from '@/pages/Settings/Calling/types';
import { createFakeHatifPartner, FAKE_CODE, type FakeHatifPartner } from '../../api/_lib/telephony/hatifPartnerFake';
import { HatifPartnerError, quoteExpired, quotePaid, type WorkspaceKey } from '../../api/_lib/telephony/hatifPartner';
import type { Profile, User } from '@/types';
import '@/index.css';
import i18n from '@/lib/i18n';

if (!import.meta.env.DEV || isSupabaseConfigured()) throw new Error('Synthetic preview requires development mode and no database.');

const id = (value: number | string) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const iso = (offset = 0) => new Date(Date.now() + offset).toISOString();
const params = new URLSearchParams(window.location.search);

const PREVIEW_STATES = ['none', 'details', 'mobile_code', 'email_refused', 'email_code', 'no_agreement', 'plan', 'number', 'payment_new', 'payment',
  'payment_expired', 'payment_earlier', 'registration_expired', 'contract_new', 'contract', 'review', 'active', 'needs_help', 'waiting', 'other_connection'] as const;
type PreviewState = typeof PREVIEW_STATES[number];
type PreviewRole = 'owner' | 'register_only';

function blank(): OnboardingView {
  return {
    id: id('f1'), step: 'details', company_name_ar: '', company_name_en: '', cr_number: null, business_size: null, owner_name: '', email: '', mobile: null,
    terms_accepted: false, registration_started: false, mobile_code_sent_at: null, mobile_verified: false, email_required: null, email_code_sent_at: null,
    email_verified: false, key_saved: false, connection_id: null, plan_id: null, plan_name_ar: '', plan_name_en: '', plan_price: null, plan_setup_fee: null,
    billing_cycle: '', number_type: null, number_region: null, phone_number_id: null, phone_number: null, quote_status: null, quote_amount: null, quote_vat: null,
    quote_total: null, payment_url: null, quote_expires_at: null, paid: false, activation_url: null, number_status: null, contract_signed: false,
    number_active: false, last_error: null, last_error_at: null, consecutive_failures: 0, needs_help: false, updated_at: iso(),
  };
}

/** The endpoint and SQL transitions in memory, on the fake partner (api/_lib/telephony/onboarding.ts behind /api/telephony/connection?flow=onboarding; migrations 20261116200000 and 20261116200100). */
function createServer() {
  let partner: FakeHatifPartner = createFakeHatifPartner();
  let row: OnboardingView | null = null;
  let registration: string | null = null;
  let key: WorkspaceKey | null = null;
  let quoteId: string | null = null;
  let other = false;
  let partnerKeyMissing = false;
  let abandonedConnection: string | null = null;
  const PREFILL = { company_name_ar: 'شركة الأفق للتطوير', company_name_en: 'Sample Horizon Development', cr_number: '1010000000', owner_name: 'مدير تجريبي', email: 'manager@example.invalid' };
  // Mirrors app_telephony_onboarding_status: cancelled, manual and finished rows are not open.
  const state = (): OnboardingState => ({ onboarding: row ? structuredClone(row) : null, other_connection: other, prefill: PREFILL, partner_ready: !partnerKeyMissing });
  let earlier: Array<{ quoteId: string; snapshot: Partial<OnboardingView> }> = [];
  const snapshotQuote = () => {
    if (quoteId && row && !row.paid && row.payment_url) {
      earlier = [{ quoteId, snapshot: { plan_id: row.plan_id, plan_name_ar: row.plan_name_ar, plan_name_en: row.plan_name_en, phone_number_id: row.phone_number_id, phone_number: row.phone_number,
        quote_amount: row.quote_amount, quote_vat: row.quote_vat, quote_total: row.quote_total, payment_url: row.payment_url, quote_expires_at: row.quote_expires_at } }, ...earlier].slice(0, 10);
      quoteId = null;
    }
    return { earlier_quotes: earlier.map(e => ({ plan_name_ar: e.snapshot.plan_name_ar ?? '', plan_name_en: e.snapshot.plan_name_en ?? '', phone_number: e.snapshot.phone_number ?? null,
      quote_total: e.snapshot.quote_total ?? null, payment_url: e.snapshot.payment_url ?? null, quote_expires_at: e.snapshot.quote_expires_at ?? null })) };
  };
  const touch = (patch: Partial<OnboardingView>) => { row = { ...(row ?? blank()), ...patch, last_error: null, last_error_at: null, consecutive_failures: 0, needs_help: false, updated_at: iso() }; };
  const detailsOf = (p: Record<string, unknown>) => ({
    companyNameAr: String(p.company_name_ar ?? ''), companyNameEn: String(p.company_name_en ?? ''), crNumber: p.cr_number ? String(p.cr_number) : null,
    businessSize: Number(p.business_size) as 1, name: String(p.owner_name ?? ''), email: String(p.email ?? ''),
  });
  const complete = async () => {
    const result = await partner.completeRegistration(registration!, 'Wassel');
    key = result.key;
    touch({ key_saved: true, connection_id: id('a0'), step: 'plan' });
  };

  async function act(action: string, p: Record<string, unknown>): Promise<OnboardingResponse> {
    if (action === 'status') return { state: state() };
    if (action === 'cancel') { row = null; registration = null; return { state: state() }; }
    if (action === 'abandon') { abandonedConnection = row?.connection_id ?? null; row = null; other = true; return { state: state() }; }
    if (partnerKeyMissing) throw new HatifPartnerError('not_configured');
    switch (action) {
      case 'register': {
        const started = await partner.createRegistration({ ...detailsOf(p), mobileNumber: String(p.mobile), agreedToTermsOfService: true });
        registration = started.registrationId;
        touch({ ...blank(), company_name_ar: String(p.company_name_ar ?? ''), company_name_en: String(p.company_name_en ?? ''), cr_number: p.cr_number ? String(p.cr_number) : null,
          business_size: Number(p.business_size), owner_name: String(p.owner_name), email: String(p.email), mobile: String(p.mobile), terms_accepted: true,
          registration_started: true, mobile_code_sent_at: iso(), step: 'mobile_code' });
        break;
      }
      case 'restart': {
        const started = await partner.createRegistration({ ...detailsOf({ ...row, business_size: row!.business_size }), mobileNumber: row!.mobile!, agreedToTermsOfService: true });
        registration = started.registrationId;
        touch({ registration_expires_at: started.expiresAt, mobile_code_sent_at: iso(), mobile_verified: false, email_code_sent_at: null, email_verified: false, step: 'mobile_code' });
        break;
      }
      case 'update_details': touch({ company_name_ar: String(p.company_name_ar ?? ''), company_name_en: String(p.company_name_en ?? ''), cr_number: p.cr_number ? String(p.cr_number) : null, business_size: Number(p.business_size), owner_name: String(p.owner_name), email: String(p.email) }); break;
      case 'resend_mobile_code': await partner.resendMobileCode(registration!); touch({ mobile_code_sent_at: iso() }); break;
      case 'verify_mobile_code': {
        if (!/^[0-9]{4}$/.test(String(p.code))) throw Object.assign(new Error('invalid_input'), { field: 'code' });
        await partner.verifyMobileCode(registration!, String(p.code));
        touch({ mobile_verified: true, step: 'email_code' });
        const sent = await partner.sendEmailCode(registration!);
        touch({ email_code_sent_at: iso(), email_required: sent.requiresEmailVerification, email_verified: !sent.requiresEmailVerification });
        if (!sent.requiresEmailVerification) await complete();
        break;
      }
      case 'send_email_code': { const sent = await partner.sendEmailCode(registration!); touch({ email_code_sent_at: iso(), email_required: sent.requiresEmailVerification }); break; }
      case 'verify_email_code': await partner.verifyEmailCode(registration!, String(p.code)); touch({ email_verified: true }); await complete(); break;
      case 'complete': await complete(); break;
      case 'plans': return { plans: (await partner.catalog(key!)).plans };
      case 'choose_plan': {
        const plan = (await partner.catalog(key!)).plans.find(x => x.id === p.plan_id)!;
        touch({ ...snapshotQuote(), plan_id: plan.id, plan_name_ar: plan.nameAr, plan_name_en: plan.nameEn, plan_price: plan.price, plan_setup_fee: plan.setupFee, billing_cycle: plan.billingCycleType,
          payment_url: null, quote_total: null, quote_amount: null, quote_vat: null, quote_expires_at: null, step: row?.phone_number_id ? 'payment' : 'number' });
        break;
      }
      case 'numbers': return { numbers: await partner.availableNumbers(key!, p.number_type as 'FixedNumber', (p.region as 'Riyadh') ?? null) };
      case 'choose_number': {
        const number = (await partner.availableNumbers(key!, p.number_type as 'FixedNumber', (p.region as 'Riyadh') ?? null)).find(n => n.id === p.phone_number_id)!;
        touch({ ...snapshotQuote(), phone_number_id: number.id, phone_number: number.number, number_type: String(p.number_type), number_region: (p.region as string) ?? null, payment_url: null, quote_total: null, quote_expires_at: null, step: 'payment' });
        // As the endpoint does: the payment link is made at once with the number.
        const quote = await partner.createQuote(key!, { planId: row!.plan_id!, phoneNumberId: number.id, expirationDays: 7 });
        quoteId = quote.id;
        touch({ quote_status: quote.status, quote_amount: quote.amount, quote_vat: quote.vatAmount, quote_total: quote.totalAmount, payment_url: quote.paymentUrl, quote_expires_at: quote.expiresAt });
        break;
      }
      case 'create_payment_link': {
        const quote = await partner.createQuote(key!, { planId: row!.plan_id!, phoneNumberId: row!.phone_number_id, expirationDays: 7 });
        quoteId = quote.id;
        touch({ quote_status: quote.status, quote_amount: quote.amount, quote_vat: quote.vatAmount, quote_total: quote.totalAmount, payment_url: quote.paymentUrl, quote_expires_at: quote.expiresAt });
        break;
      }
      case 'check_payment': {
        for (const [idValue, snapshot] of [[quoteId, null] as const, ...earlier.map(e => [e.quoteId, e.snapshot] as const)]) {
          if (!idValue) continue;
          const quote = await partner.quote(key!, idValue);
          if (quotePaid(quote)) {
            touch({ ...(snapshot ?? {}), quote_status: quote.status, paid: true, step: 'contract' });
            try { touch({ activation_url: await partner.activationLink(key!) }); } catch { /* the contract button retries */ }
            return { state: state(), expired: false };
          }
          if (!snapshot) touch({ quote_status: quote.status });
        }
        const current = quoteId ? await partner.quote(key!, quoteId) : null;
        return { state: state(), expired: current ? quoteExpired(current) : false };
      }
      case 'contract_link': touch({ activation_url: await partner.activationLink(key!) }); break;
      case 'check_contract': {
        const s = await partner.numberStatus(key!);
        touch({ number_status: s.status, contract_signed: s.status === 6 || s.status === 2, number_active: s.status === 2, step: s.status === 6 || s.status === 2 ? 'webhook' : 'contract' });
        break;
      }
    }
    return { state: state() };
  }

  async function seed(name: PreviewState) {
    partner = createFakeHatifPartner(); row = null; registration = null; key = null; quoteId = null; earlier = []; abandonedConnection = null; other = name === 'other_connection'; partnerKeyMissing = name === 'waiting';
    if (name === 'none' || name === 'other_connection') return;
    const details = { company_name_ar: 'شركة الأفق للتطوير', company_name_en: 'Sample Horizon Development', cr_number: '1010000000', business_size: '3', owner_name: 'سارة أحمد', email: 'owner@example.invalid' };
    // "waiting" is a real server state: no row yet, and the status read says Hatif's side is not set up (partner_ready false).
    if (name === 'waiting') return;
    if (name === 'details') { row = { ...blank(), ...details, business_size: 3 }; return; }
    await act('register', { ...details, mobile: '+966500000001', terms_accepted: true });
    if (name === 'mobile_code') return;
    if (name === 'registration_expired') { row = { ...row!, registration_expires_at: iso(-60_000) }; return; }
    if (name === 'email_refused') { await partner.verifyMobileCode(registration!, FAKE_CODE); touch({ mobile_verified: true, step: 'email_code' }); row = { ...row!, last_error: 'detail_refused', last_error_at: iso() }; return; }
    if (name === 'needs_help') { row = { ...row!, last_error: 'unavailable', consecutive_failures: 3, needs_help: true }; return; }
    await partner.verifyMobileCode(registration!, FAKE_CODE); touch({ mobile_verified: true, step: 'email_code' });
    await partner.sendEmailCode(registration!); touch({ email_code_sent_at: iso(), email_required: true });
    if (name === 'email_code') return;
    await partner.verifyEmailCode(registration!, FAKE_CODE); touch({ email_verified: true });
    if (name === 'no_agreement') { row = { ...row!, last_error: 'no_agreement', last_error_at: iso() }; return; }
    await complete();
    if (name === 'plan') return;
    const plan = (await partner.catalog(key!)).plans[0]!;
    await act('choose_plan', { plan_id: plan.id });
    if (name === 'number') return;
    const number = (await partner.availableNumbers(key!, 'FixedNumber', 'Riyadh'))[0]!;
    await act('choose_number', { phone_number_id: number.id, number_type: 'FixedNumber', region: 'Riyadh' });
    if (name === 'payment_new') { row = { ...row!, payment_url: null, quote_total: null, quote_amount: null, quote_vat: null, quote_expires_at: null }; quoteId = null; return; }
    if (name === 'payment') return;
    if (name === 'payment_expired') { partner.expire(quoteId!); const q = await partner.quote(key!, quoteId!); row = { ...row!, quote_expires_at: q.expiresAt }; return; }
    if (name === 'payment_earlier') { await act('choose_plan', { plan_id: (await partner.catalog(key!)).plans[1]!.id }); await act('create_payment_link', {}); return; }
    if (name === 'contract_new') { partner.pay(); await act('check_payment', {}); row = { ...row!, activation_url: null }; return; }
    partner.pay(); await act('check_payment', {});
    if (name === 'contract') return;
    partner.signContract(); await act('check_contract', {});
    if (name === 'review') return;
    partner.finishReview(); await act('check_contract', {});
  }

  return {
    seed, act,
    async request(action: string, payload: Record<string, unknown>) {
      await new Promise(resolve => setTimeout(resolve, 120));
      try { return await act(action, payload); }
      catch (error) {
        const { OnboardingApiError } = await import('@/pages/Settings/Calling/onboardingApi');
        if ((error as { field?: string }).field) throw new OnboardingApiError('invalid_input', 400, null, (error as { field: string }).field);
        const code = error instanceof HatifPartnerError ? error.code : 'unavailable';
        if (row && !['wrong_code', 'too_many_codes', 'detail_refused'].includes(code)) row = { ...row, last_error: code, last_error_at: iso(), consecutive_failures: row.consecutive_failures + 1, needs_help: row.consecutive_failures + 1 >= 3 };
        else if (row) row = { ...row, last_error: code, last_error_at: iso() };
        throw new OnboardingApiError(code, 409, state());
      }
    },
    pay: () => partner.pay(), sign: () => partner.signContract(), review: () => partner.finishReview(),
    connection: (): CallingConnection | null => (row?.connection_id && row.step === 'webhook') || abandonedConnection ? {
      id: (row?.connection_id ?? abandonedConnection)!, provider: 'hatif', status: 'draft', display_name: 'Hatif', api_origin: null, account_label: row?.company_name_ar ?? '', client_id_last4: '0042',
      credentials_saved: true, webhook_saved: true, webhook_path: `/hatif-call/${row?.connection_id ?? abandonedConnection}`, last_event_at: null, last_error: null, provider_auth_failures: 0,
      last_provider_status: null, test_started_at: null, call_processing_failures: 0, created_at: iso(), updated_at: iso(), last_call: null, channels: [], agents: [], name_proposals: [],
    } : null,
  };
}

const initialState = (PREVIEW_STATES as readonly string[]).includes(params.get('state') ?? '') ? params.get('state') as PreviewState : 'none';
const server = createServer();
if (params.get('switches') !== 'off') setOnboardingPreviewBackend({ request: (action, payload) => server.request(action, payload) });
setPreviewBackend({
  async request<T>(action: string): Promise<T> {
    if (action === 'status') { const c = server.connection(); return (c ? [c] : []) as T; }
    if (action === 'agents_status') return [] as T;
    throw new Error('The preview does not run the manual connection steps.');
  },
  async readSettings() { return { contact_sync: false, own_transcription: false, silent_hours_alert: 8, recording_retention_days: null, version: 0 }; },
  async saveSettings(settings) { return settings; },
  async readUsers() { return []; },
  async readHealth() { return []; },
  webhookUrl(connectionId) { return `${window.location.origin}/functions/v1/hatif-call/${connectionId}`; },
});
setPreviewService('/api/telephony/connection', true);

function configure(role: PreviewRole, language: 'ar' | 'en') {
  const permissions: Record<string, GrantScope> = role === 'owner'
    ? { 'calls.connection_manage': 'all', 'calls.connection_manage.hatif_register': 'all', 'calls.connection_manage.hatif_plan': 'all', 'calls.connection_manage.hatif_number': 'all', 'calls.connection_manage.hatif_contract': 'all' }
    : { 'calls.connection_manage': 'all', 'calls.connection_manage.hatif_register': 'all' };
  const me: MyAccess = { user_id: id(1), is_owner: false, kinds: [], model_grants: [], workspaces: [{ id: id(20), kind: 'technical', name_en: 'Technical', name_ar: 'التقنية', member: true, can_configure: false, permissions }] };
  const profiles = [{ id: id(100), label_ar: 'معاينة', label_en: 'Preview', is_admin: false, is_system: false, model_permissions: [], page_access: { settings_calling: true }, created_at: iso(), updated_at: iso() } as Profile];
  const users = [{ id: id(1), name_ar: 'مدير تجريبي', name_en: 'Sample Manager', email: 'manager@example.invalid', is_active: true, profile_id: id(100), role_assignments: [], created_at: iso(), updated_at: iso() } as unknown as User];
  useAccessStore.setState({ me, status: 'ready', error: '' });
  useAppStore.setState({ initialized: true, configFromDevice: false, currentUserId: me.user_id, language, users, profiles });
  void i18n.changeLanguage(language);
}

function PreviewShell() {
  const [language, setLanguage] = useState<'ar' | 'en'>(params.get('lang') === 'en' ? 'en' : 'ar');
  const [role, setRole] = useState<PreviewRole>(params.get('role') === 'register_only' ? 'register_only' : 'owner');
  const [revision, setRevision] = useState(0);
  const [ready, setReady] = useState(false);
  const ar = language === 'ar';
  useEffect(() => { configure(role, language); document.documentElement.dir = ar ? 'rtl' : 'ltr'; document.documentElement.lang = language; }, [role, language, ar]);
  useEffect(() => { void server.seed(initialState).then(() => setReady(true)); }, []);
  const remount = () => setRevision(value => value + 1);
  const chip = 'min-h-[44px] rounded-xl border border-sand/40 bg-white px-3 text-sm font-bold text-chocolate';
  return (
    <div className="min-h-screen bg-cream p-4 md:p-8" dir={ar ? 'rtl' : 'ltr'}>
      <div data-testid="preview-bar" className="mb-4 flex flex-wrap gap-2 rounded-2xl border border-sand/30 bg-white p-3">
        <span className="self-center text-sm font-bold text-chocolate">{ar ? 'معاينة محلية · هاتف تجريبي · الرمز ' : 'Local preview · fake Hatif · code '}<bdi dir="ltr">{FAKE_CODE}</bdi></span>
        <button type="button" className={chip} onClick={() => setLanguage('en')}>English</button>
        <button type="button" className={chip} onClick={() => setLanguage('ar')}>العربية</button>
        <button type="button" className={chip} aria-pressed={role === 'register_only'} onClick={() => { setRole(role === 'owner' ? 'register_only' : 'owner'); remount(); }}>{role === 'owner' ? (ar ? 'صلاحية التسجيل فقط' : 'Register permission only') : (ar ? 'كل الصلاحيات' : 'All permissions')}</button>
        <button type="button" className={chip} onClick={() => { server.pay(); }}>{ar ? 'محاكاة الدفع' : 'Simulate payment'}</button>
        <button type="button" className={chip} onClick={() => { server.sign(); }}>{ar ? 'محاكاة توقيع العقد' : 'Simulate signing'}</button>
        <button type="button" className={chip} onClick={() => { server.review(); }}>{ar ? 'محاكاة انتهاء مراجعة هاتف' : 'Simulate Hatif review done'}</button>
        <button type="button" className={chip} onClick={remount}>{ar ? 'إعادة التحميل' : 'Reload'}</button>
      </div>
      {ready && <Routes key={`${revision}-${role}`}>
        <Route path="/settings/calling" element={<RequireConfigAccess pageId="settings_calling"><CallingRoute pollIntervalMs={1500} /></RequireConfigAccess>} />
        <Route path="*" element={<p>{ar ? 'الصفحة غير متاحة' : 'Page not available'}</p>} />
      </Routes>}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><MemoryRouter initialEntries={['/settings/calling']}><PreviewShell /></MemoryRouter></React.StrictMode>);
