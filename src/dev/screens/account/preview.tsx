import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import Login from '@/pages/Login';
import ResetPassword from '@/pages/auth/ResetPassword';
import MfaSetup from '@/pages/auth/MfaSetup';
import ProfilePage from '@/pages/ProfilePage';
import HealthPage from '@/pages/Health/HealthPage';
import LogsPage from '@/pages/Logs/LogsPage';
import { APP_MAIN_CLASS } from '@/components/layout/appFrame';
import { calls } from './auth';
import '@/index.css';
import '@/components/ui/standard/tokens.css';
import i18n from '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('The account preview is development-only.');
const params = new URLSearchParams(location.search);
const language = params.get('lang') === 'ar' ? 'ar' : 'en';
const view = params.get('view') ?? 'login';
const uid = '00000000-0000-4000-8000-000000000019';
const user = { id: uid, auth_uid: uid, name_en: 'TEST account', name_ar: 'حساب تجريبي', email: 'account@example.invalid',
  profile_id: 'profile-test', is_active: true, role_assignments: [], phone: '', created_at: '', updated_at: '' };
let storedUser = JSON.parse(localStorage.getItem('account-preview-user') ?? 'null') || user;
// Rows 5 and 6: a WhatsApp send attempt, and a category and status this screen doesn't know (they show as "Other").
const LOG_KINDS = [['record', 'update'], ['auth', 'sign_in'], ['record', 'update'], ['record', 'update'], ['whatsapp', 'send_attempt'], ['TEST_unknown_kind', 'test']];
let storedLogs = JSON.parse(localStorage.getItem('account-preview-logs') ?? 'null') || LOG_KINDS.map(([category, eventType], index) => ({
  id: `00000000-0000-4000-8000-${String(index + 20).padStart(12, '0')}`, category, event_type: eventType,
  summary_en: `TEST activity ${index + 1}`, summary_ar: `نشاط تجريبي ${index + 1}`, actor_user_id: uid, actor_email: user.email,
  target_model_id: 'model-test', target_label: 'TEST record', details: { changed_fields: { name: { before: 'TEST before', after: 'TEST after' } } },
  status: index === 2 ? 'error' : index === 5 ? 'TEST_unknown_status' : 'success', created_at: '2026-11-19T10:00:00Z',
}));
let refused = false;
let holdNextLogRead = false, releaseLogRead: (() => void) | null = null;
const heldRead = { pending: false };
Object.assign(window, {
  accountHoldNextLogRead: () => { holdNextLogRead = true; },
  accountReleaseLogRead: () => { releaseLogRead?.(); },
  accountHeldRead: heldRead,
});
const fetchLocal = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
  const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  if (url.hostname === 'fakeabcdefghijklmno1.supabase.co' && url.pathname === '/rest/v1/audit_log' && method === 'POST') return reply(null, 201);
  if (url.hostname === 'fakeabcdefghijklmno1.supabase.co' && url.pathname === '/rest/v1/users' && method === 'POST') {
    calls.push({ action: 'profile-save' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (params.get('fail') === 'profile' && !refused) { refused = true; return reply({ code: '42501', message: 'Synthetic refusal' }, 403); }
    const raw = init?.body ?? (input instanceof Request ? await input.clone().text() : '{}');
    const body = JSON.parse(String(raw)); storedUser = Array.isArray(body) ? body[0] : body;
    localStorage.setItem('account-preview-user', JSON.stringify(storedUser));
    return reply([storedUser], 201);
  }
  if (url.hostname === 'fakeabcdefghijklmno1.supabase.co' && url.pathname === '/rest/v1/activity_log') {
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (params.get('fail') === (method === 'DELETE' ? 'log-delete' : 'log-load') && !refused) { refused = true; return reply({ code: '42501', message: 'Synthetic refusal' }, 403); }
    if (method === 'GET') {
      const snapshot = params.get('scenario') === 'empty' ? [] : storedLogs.map((row: object) => ({ ...row }));
      if (holdNextLogRead) {
        holdNextLogRead = false; heldRead.pending = true;
        await new Promise<void>((resolve) => { releaseLogRead = resolve; });
        releaseLogRead = null; heldRead.pending = false;
      }
      return reply(snapshot);
    }
    if (method === 'DELETE') {
      const id = url.searchParams.get('id')?.replace(/^eq\./, '');
      const deleted = storedLogs.filter((row: { id: string }) => row.id === id);
      storedLogs = storedLogs.filter((row: { id: string }) => row.id !== id);
      localStorage.setItem('account-preview-logs', JSON.stringify(storedLogs));
      calls.push({ action: 'log-delete', value: id });
      return reply(deleted.map((row: { id: string }) => ({ id: row.id })));
    }
  }
  if (url.hostname === 'fakeabcdefghijklmno1.supabase.co' && /^\/rest\/v1\/(app_workspace_members|push_builtin_settings)$/.test(url.pathname)) {
    return new Response('[]', { headers: { 'Content-Type': 'application/json' } });
  }
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) throw new Error('The account preview makes no external requests.');
  return fetchLocal(input, init);
};
useAppStore.setState({ initialized: true, language, currentUserId: params.get('scenario') === 'no-user' ? null : uid,
  authUid: uid, authEmail: user.email, activityLog: [], users: [storedUser, ...Array.from({ length: 8 }, (_, index) => ({ ...user, id: `synthetic-peer-${index}`, name_en: `TEST peer ${index}`, name_ar: `زميل تجريبي ${index}` }))],
  profiles: [{ id: 'profile-test', is_admin: false, label_en: 'TEST staff', label_ar: 'موظف تجريبي' }], roles: [], models: [{ id: 'model-test', label_en: 'TEST model', label_ar: 'نموذج تجريبي' }], records: {},
} as never);
useAccessStore.setState({ me: { is_owner: false, workspaces: [] }, status: 'ready' } as never);
void i18n.changeLanguage(language);
(window as unknown as { accountCalls: typeof calls }).accountCalls = calls;

function Preview() {
  const lang = useAppStore((state) => state.language);
  React.useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; }, [lang]);
  const content = view === 'reset' ? <ResetPassword /> : view === 'mfa' ? <MfaSetup /> : view === 'profile' ? <ProfilePage /> : view === 'health' ? <HealthPage /> : view === 'logs' ? <LogsPage /> : <Login />;
  return <Routes>
    <Route path="/design-standard-account-preview.html" element={['profile', 'health', 'logs'].includes(view) ? <main className={APP_MAIN_CLASS}>{content}</main> : content} />
    <Route path="/login" element={<Login />} />
    <Route path="/auth/mfa-setup" element={<MfaSetup />} />
    <Route path="/" element={<p data-account-result="home">Synthetic signed-in home</p>} />
  </Routes>;
}
createRoot(document.getElementById('root')!).render(<BrowserRouter><Preview /></BrowserRouter>);
