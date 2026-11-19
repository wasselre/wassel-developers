/** DEV-only real People/Plan components with local synthetic receipts. No actual people, invitations or billing. */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, Link } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { setModuleState, setModuleSettled } from '@/lib/modules/state';
import AiUsagePage from '@/pages/Settings/AiUsagePage';
import AiInvoicePage from '@/pages/Settings/AiInvoicePage';
import type { AiUsage, AiUsageApi } from '@/lib/aiUsage/client';
import * as aiFixture from './aiFixtures';
import SettingsTabsShell from '@/pages/Settings/components/SettingsTabsShell';
import UsersPage from '@/pages/Settings/UsersPage';
import PlanUsagePage from '@/pages/Settings/Plan/PlanUsagePage';
import StatementPage from '@/pages/Settings/Plan/StatementPage';
import type { PlanApi, AlertSettings } from '@/pages/Settings/Plan/planApi';
import type { User, Profile } from '@/types';
import type { inviteUser, deleteAuthUser } from '@/lib/auth';
import { setPreviewService } from '@/lib/services';
import { APP_FRAME_CLASS, APP_MAIN_CLASS } from '@/components/layout/appFrame';
import * as fixture from './fixtures';
import '@/index.css';
import '@/components/ui/standard/tokens.css';
import i18n from '@/lib/i18n';
if (!import.meta.env.DEV) throw new Error('People/plan fixtures are development-only.');
const params = new URLSearchParams(location.search), language = params.get('lang') === 'ar' ? 'ar' : 'en';
const simulatedBilling = params.get('simulated-billing') === '1';
if (simulatedBilling) for (const path of ['/api/billing/pay', '/api/billing/subscriptions', '/api/ai-billing/pay']) setPreviewService(path, true);
const actor = '00000000-0000-4000-8000-000000000019';
const calls: Array<{ action: string; id?: string; value?: unknown }> = [];
const failed = new Set<string>();
const pause = () => new Promise((resolve) => setTimeout(resolve, Number(params.get('delay') ?? 280)));
async function operation(action: string, value?: unknown) {
  calls.push({ action, value }); await pause();
  if (params.get('role') === 'none') throw new Error('permission_required');
  if (params.get('fail')?.split(',').includes(action) && !failed.has(action)) { failed.add(action); throw new Error('private fixture refusal'); }
}
const people: User[] = Array.from({ length: 12 }, (_, i) => ({ id: i ? `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` : actor,
  auth_uid: `synthetic-auth-${i}`, name_ar: `شخص تجريبي ${i}`, name_en: `TEST person ${i}`, email: `person-${i}@example.invalid`, phone: '',
  profile_id: i === 0 ? 'synthetic-admin' : 'synthetic-staff', role_assignments: [], is_active: i !== 2, created_at: '2026-11-19T10:00:00Z', updated_at: '2026-11-19T10:00:00Z' }));
let savedPeople: User[] = JSON.parse(localStorage.getItem('people-plan-fixture-users') ?? 'null') ?? people;
const profiles: Profile[] = [{ id: 'synthetic-admin', is_admin: true, label_ar: 'مشرف تجريبي', label_en: 'TEST administrator' },
  ...Array.from({ length: params.get('scenario') === 'many-profiles' ? 8 : 2 }, (_, i) => ({ id: i ? `synthetic-staff-${i}` : 'synthetic-staff', is_admin: false, label_ar: `موظف تجريبي ${i}`, label_en: `TEST staff ${i}` }))] as Profile[];
let settings: AlertSettings = JSON.parse(localStorage.getItem('people-plan-fixture-settings') ?? 'null') ?? {
  ...fixture.settings, people: people.map((person) => ({ id: person.id, name_ar: person.name_ar, name_en: person.name_en })), recipients: [actor],
};
let subscriptionData = JSON.parse(localStorage.getItem('people-plan-fixture-subscriptions') ?? 'null') as typeof fixture.subscriptions | null;
subscriptionData ??= structuredClone(fixture.subscriptions);
const planApi: PlanApi = {
  summary: async () => { await operation('summary'); return { ...fixture.summary, shadow: !simulatedBilling }; },
  usage: async (month) => { await operation('usage', month); return { ...fixture.usage, month: month ?? fixture.usage.month }; },
  subscriptions: async () => { await operation('subscriptions'); return structuredClone(subscriptionData!); },
  storage: async (refresh) => { await operation('storage', refresh); return fixture.storage; },
  storageHistory: async () => { await operation('storageHistory'); return fixture.storageHistory; },
  statements: async () => { await operation('statements'); return { months: Array.from({ length: 10 }, (_, i) => ({ ...fixture.statementMonth, month: new Date(Date.UTC(2026, 10 - i, 1)).toISOString().slice(0,10) })), topups: [] }; },
  statement: async (month) => { await operation('statement', month); return { ...fixture.statement, month }; },
  alertSettings: async () => { await operation('settings'); return structuredClone(settings); },
  saveAlertSettings: async (input) => { await operation('settings-save', input); settings = { ...settings, low_balance_sar: input.p_low, daily_alarm_sar: input.p_alarm, floor_sar: input.p_floor, recipients: input.p_recipients, pause_ai_on_alarm: input.p_pause_ai }; localStorage.setItem('people-plan-fixture-settings', JSON.stringify(settings)); return structuredClone(settings); },
  startTopup: async (value) => { await operation('topup', value); return { payment_id: 'synthetic-only', url: `${location.href}&synthetic-payment=1` }; },
  confirmTopup: async () => { await operation('confirm'); return { id: 'synthetic', payment_id: 'synthetic-only', status: 'paid', net_sar: 100, vat_sar: 15, gross_sar: 115, method: 'card', paid_at: '2026-11-19T10:00:00Z' }; },
  requestSubscription: async (item, quantity) => { await operation('request', { item, quantity }); subscriptionData = { ...subscriptionData!, items: subscriptionData!.items.map((row) => row.item === item ? { ...row, quantity: row.quantity + quantity } : row) }; localStorage.setItem('people-plan-fixture-subscriptions', JSON.stringify(subscriptionData)); return { ok: true, charged_sar: 0 }; },
  cancelSubscription: async (id) => { await operation('cancel', id); subscriptionData = { ...subscriptionData!, items: subscriptionData!.items.map((row) => row.id === id ? { ...row, cancel_at_period_end: true } : row) }; localStorage.setItem('people-plan-fixture-subscriptions', JSON.stringify(subscriptionData)); return { ok: true }; },
  billingNotices: async () => [], readBillingNotice: async () => undefined,
};
let aiData: AiUsage = JSON.parse(localStorage.getItem('people-plan-fixture-ai') ?? 'null') ?? aiFixture.usage({
  can_pay: true, features: [...aiFixture.usage().features, { ...aiFixture.usage().features[0]!, key: 'whatsapp_assistant', label_en: 'WhatsApp assistant', label_ar: 'مساعد واتساب' },
    ...[
      ['file_tagging', 'File reading and tagging', 'قراءة الملفات وتصنيفها'], ['audio_transcription', 'Audio transcription', 'تفريغ الصوت'],
      ['chat_reading', 'Chat and call reading', 'قراءة المحادثات والمكالمات'], ['document_reading', 'Document and plan reading', 'قراءة المستندات والمخططات'],
      ['project_details', 'Project details from documents', 'بيانات المشاريع من المستندات'], ['market_reading', 'Market content reading', 'قراءة محتوى السوق'],
      ['image_design', 'Image design', 'تصميم الصور'], ['brochure_design', 'Brochure design', 'تصميم البروشورات'],
      ['other', 'Other AI use', 'استخدام آخر للذكاء الاصطناعي'], ['content_writer', 'Content writer', 'كاتب المحتوى'],
    ].map(([key, label_en, label_ar]) => ({ ...aiFixture.usage().features[0]!, key: key!, label_en: label_en!, label_ar: label_ar! }))],
  months: Array.from({ length: 10 }, (_, index) => ({ ...aiFixture.usage().months[0]!, month: new Date(Date.UTC(2026, 10 - index, 1)).toISOString().slice(0,10) })),
  people: [{ user_id: actor, name_ar: 'شخص تجريبي', name_en: 'TEST person', calls: 8, sar: 12.25 }], days: [{ day: '2026-11-19', calls: 8, sar: 12.25 }], used_sar: 12.25,
});
let aiMonth = aiData.current_month;
const aiApi: AiUsageApi = {
  load: async (month) => { await operation('ai-load', month); aiMonth = month ?? aiData.current_month; return { ...structuredClone(aiData), month: aiMonth, is_current: aiMonth === aiData.current_month, can_manage: params.get('role') !== 'viewer' }; },
  billingMode: async () => { await operation('ai-mode'); return 'ai_postpaid'; },
  actions: async (month, feature) => { await operation('ai-actions', { month, feature }); return [{ id: 'synthetic-action', at: '2026-11-19T10:00:00Z', feature: feature || 'translation', feature_ar: 'ترجمة تجريبية', feature_en: 'TEST translation', user_id: actor, name_ar: 'شخص تجريبي', name_en: 'TEST person', operation: null, class: 'billable', sar: 12.25 }]; },
  saveSettings: async (ceiling, shares, recipients, version) => { await operation('ai-save', { ceiling, shares, recipients, version }); aiData = { ...aiData, admin_ceiling_sar: ceiling ?? aiData.allowance_sar, ceiling_sar: ceiling ?? aiData.allowance_sar, settings: { ...aiData.settings!, ceiling_sar: ceiling, alert_pcts: shares, alert_user_ids: recipients, version: version + 1 } }; localStorage.setItem('people-plan-fixture-ai', JSON.stringify(aiData)); return { ...structuredClone(aiData), month: aiMonth }; },
  setFeature: async (key, on) => { await operation('ai-feature', { key, on }); aiData = { ...aiData, features: aiData.features.map((feature) => feature.key === key ? { ...feature, state: on ? 'on' : 'paused', paused_reason: on ? null : 'manual' } : feature) }; return { ...structuredClone(aiData), month: aiMonth }; },
  invoice: async (id) => { await operation('ai-invoice', id); return aiFixture.invoice(id); },
  statement: async () => { throw new Error('Unused read'); }, estimate: async () => { throw new Error('Unused estimate'); },
  paymentStatus: async () => { throw new Error('Unused payment read'); }, confirmPayment: async () => { throw new Error('Unused confirmation'); },
  startTopup: async (amount) => { await operation('ai-topup', amount); return { payment_id: 'synthetic', url: `${location.href}&synthetic-payment=1` }; },
  payInvoice: async (id) => { await operation('ai-pay', id); return { payment_id: 'synthetic', url: `${location.href}&synthetic-payment=1` }; },
};
const fetchLocal = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
  const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (url.hostname === 'fakeabcdefghijklmno1.supabase.co' && url.pathname === '/rest/v1/audit_log' && method === 'POST') return response(null, 201);
  if (url.hostname === 'fakeabcdefghijklmno1.supabase.co' && url.pathname === '/rest/v1/users') {
    if (!['POST', 'DELETE'].includes(method)) throw new Error('Unexpected People read.');
    try { await operation(method === 'POST' ? 'person-save' : 'person-delete'); }
    catch { return response({ code: '42501', message: 'private fixture refusal' }, 403); }
    if (method === 'POST') {
      const body = JSON.parse(String(init?.body ?? (input instanceof Request ? await input.clone().text() : '{}')));
      const person = (Array.isArray(body) ? body[0] : body) as User;
      savedPeople = [...savedPeople.filter((row) => row.id !== person.id), person];
      localStorage.setItem('people-plan-fixture-users', JSON.stringify(savedPeople)); return response([person], 201);
    }
    const id = url.searchParams.get('id')?.replace(/^eq\./, ''); const last = calls[calls.length - 1]; if (last) last.id = id;
    const matches = savedPeople.filter((row) => row.id === id);
    savedPeople = savedPeople.filter((row) => row.id !== id); localStorage.setItem('people-plan-fixture-users', JSON.stringify(savedPeople));
    return response(matches.map((row) => ({ id: row.id })));
  }
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) throw new Error('People/plan fixtures make no external requests.');
  return fetchLocal(input, init);
};
const invitationServices = {
  isAuthAvailable: () => true,
  confirmInvitationPerson: async () => { await operation('confirm-person'); return null; },
  inviteUser: (async () => { await operation('invite'); return { error: null, invitationUrl: 'https://invite.invalid/synthetic-only', authUid: 'synthetic-invited' }; }) as typeof inviteUser,
};
const deleteIdentityService: typeof deleteAuthUser = async () => { await operation('identity-delete'); return { error: null }; };
useAppStore.setState({ initialized: true, language, authUid: actor, authEmail: 'actor@example.invalid', currentUserId: actor, users: savedPeople, profiles, roles: [], models: [], records: {} });
useAccessStore.setState({ me: { user_id: actor, is_owner: params.get('role') !== 'viewer' && params.get('role') !== 'none', workspaces: [], kinds: [], model_grants: [] }, status: 'ready' });
setModuleState([]); setModuleSettled(true);
void i18n.changeLanguage(language);
Object.assign(window, { peoplePlanCalls: calls, peoplePlanSwitchIdentity: () => useAppStore.setState({ authUid: 'synthetic-next', currentUserId: 'synthetic-next', users: [] }) });
function Preview() {
  React.useEffect(() => { document.documentElement.lang = language; document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; }, []);
  const view = params.get('view');
  const people = <UsersPage invitationServices={invitationServices} deleteIdentityService={deleteIdentityService} />;
  const embeddedPeople = <SettingsTabsShell titleAr="الفريق والصلاحيات" titleEn="Team & access" descAr="حسابات الفريق ومساحات العمل والأدوار." descEn="Team accounts, workspaces and roles." tabs={[{ id: 'people', page: 'settings_team', allowed: true, ar: 'الأشخاص', en: 'People', render: () => people }]} />;
  return <div className={APP_FRAME_CLASS}><div className="main-content"><main className={APP_MAIN_CLASS}><Routes>
    <Route path="/settings/ai-usage/invoice/:id" element={<AiInvoicePage api={aiApi} />} />
    <Route path="/settings/plan/statement/:month" element={<StatementPage api={planApi} />} />
    <Route path="*" element={view === 'ai' ? <AiUsagePage api={aiApi} /> : view === 'plan' ? <PlanUsagePage api={planApi} /> : params.get('embedded') === '1' ? embeddedPeople : people} />
    <Route path="/settings" element={<Link to={`/design-standard-people-plan-preview.html?${params}`}>Return to preview</Link>} />
  </Routes></main></div></div>;
}
createRoot(document.getElementById('root')!).render(<BrowserRouter><Preview /></BrowserRouter>);
