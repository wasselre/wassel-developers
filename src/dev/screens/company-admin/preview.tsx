/** DEV-only real company/audit components. Synthetic local state; no real company reads or writes. */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import CompanyProfilePage, { type CompanyProfileApi } from '@/pages/Settings/CompanyProfilePage';
import AuditLogPage from '@/pages/Settings/AuditLogPage';
import { EMPTY_COMPANY_PROFILE, type CompanyProfile } from '@/lib/companyProfile/format';
import { APP_MAIN_CLASS } from '@/components/layout/appFrame';
import { fixtureSite } from '@/dev/siteFixture';
import '@/index.css';
import '@/components/ui/standard/tokens.css';
import i18n from '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Company administration fixtures are development-only.');
const params = new URLSearchParams(location.search);
const language = params.get('lang') === 'ar' ? 'ar' : 'en';
const failure = params.get('fail'); const scenario = params.get('scenario');
const calls: Array<{ action: string; source?: string; from?: number }> = [];
const failed = new Set<string>();
const fixtureBrand = fixtureSite().company.primary_color;
const svg = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="64"><rect width="120" height="64" fill="${fixtureBrand}"/><text x="12" y="40" fill="white">TEST brand</text></svg>`);
let company: CompanyProfile = JSON.parse(localStorage.getItem('company-admin-fixture') ?? 'null') ?? {
  ...EMPTY_COMPANY_PROFILE, display_name_ar: 'شركة تجريبية', display_name_en: 'TEST company', primary_color: fixtureBrand,
  stamp_path: scenario === 'stamp' ? 'synthetic-stamp' : null, commercial_registration: '', vat_number: '', version: 1, updated_by: null, updated_at: '', can_edit: true,
};
company = { ...company, can_edit: params.get('role') !== 'viewer', ...(scenario === 'stamp' ? { stamp_path: 'synthetic-stamp' } : {}) };
const delay = () => new Promise((resolve) => setTimeout(resolve, Number(params.get('delay') || 350)));
const refuse = (action: string) => { if (failure === action && !failed.has(action)) { failed.add(action); throw new Error('private fixture refusal'); } };
const api: CompanyProfileApi = {
  get: async () => { calls.push({ action: 'company-get' }); await delay(); if (params.get('role') === 'none') throw new Error('permission_required'); refuse('company-get'); return { ...company }; },
  save: async (row) => {
    calls.push({ action: 'company-save' }); await delay(); refuse('company-save');
    if (!company.can_edit) throw new Error('permission_required');
    if (row.version !== company.version) throw new Error('version_mismatch');
    company = { ...row, version: row.version + 1 }; localStorage.setItem('company-admin-fixture', JSON.stringify(company)); return { ...company };
  },
  upload: async (_, file) => {
    calls.push({ action: 'company-upload' }); await delay(); refuse('company-upload');
    return new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); });
  },
  stampUrl: async () => { calls.push({ action: 'stamp-read' }); await delay(); refuse('stamp-read'); return svg; },
  logoUrl: (profile) => profile.logo_path,
};
// The second row is a change with no one signed in: the database records its actor as "system".
const accounts = Array.from({ length: scenario === 'paging' ? 103 : 3 }, (_, i) => ({
  id: i + 1, at: new Date(Date.UTC(2026, 10, 19, 12, -i * 2)).toISOString(),
  actor_auth_uid: i === 1 ? null : 'synthetic-owner', actor_email: i === 1 ? 'system' : 'audit@example.invalid',
  entity_type: 'user', entity_id: 'synthetic-person', entity_label: `TEST account change ${i + 1}`, action: 'updated', before: { name: 'TEST before' }, after: { name: 'TEST after' },
}));
const workspaces = Array.from({ length: scenario === 'paging' ? 103 : 3 }, (_, i) => ({
  id: i + 1, at: new Date(Date.UTC(2026, 10, 19, 12, -i * 2 - 1)).toISOString(), actor_user_id: 'synthetic-owner',
  action: 'settings_update', payload: { label: `TEST workspace change ${i + 1}` }, workspace: { name_en: 'TEST Sales', name_ar: 'مبيعات تجريبية' },
}));
const fetchLocal = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
  if (url.hostname === 'fakeabcdefghijklmno1.supabase.co' && /^\/rest\/v1\/(audit_log|app_access_audit)$/.test(url.pathname)) {
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    if (method !== 'GET') throw new Error('The audit fixture is read-only.');
    const source = url.pathname.endsWith('/audit_log') ? 'accounts' : 'workspaces';
    const from = Number(url.searchParams.get('offset') ?? 0); const limit = Number(url.searchParams.get('limit') ?? 100);
    const identity = useAppStore.getState().authUid;
    calls.push({ action: 'audit-read', source, from }); await delay();
    const action = from > 0 ? `audit-more-${source}` : `audit-${source}`;
    try { if (params.get('role') === 'none') throw new Error('permission_required'); refuse(action); }
    catch { const denied = params.get('role') === 'none'; return new Response(JSON.stringify({ code: denied ? '42501' : 'NETWORK', message: 'private fixture refusal' }), { status: denied ? 403 : 400, headers: { 'Content-Type': 'application/json' } }); }
    const rows = source === 'accounts' ? accounts : workspaces;
    const data = scenario === 'empty' ? [] : rows.slice(from, from + limit).map((row) => scenario !== 'identity' ? row : { ...row, entity_label: identity === 'synthetic-owner' ? 'OLD account entry' : 'NEW account entry', workspace: { name_en: identity === 'synthetic-owner' ? 'OLD workspace' : 'NEW workspace', name_ar: 'مساحة تجريبية' } });
    return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
  }
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) throw new Error('The company administration preview makes no external requests.');
  return fetchLocal(input, init);
};
useAppStore.setState({ initialized: true, authUid: params.get('identity') ?? 'synthetic-owner', language, users: [{ id: 'synthetic-owner', name_ar: 'مراجع تجريبي', name_en: 'TEST auditor' }] } as never);
void i18n.changeLanguage(language);
(window as unknown as { companyAdminCalls: typeof calls }).companyAdminCalls = calls;
(window as unknown as { companyAdminSwitchIdentity: (identity: string) => void }).companyAdminSwitchIdentity = (identity) => useAppStore.setState({ authUid: identity });
function Preview() {
  React.useEffect(() => { document.documentElement.lang = language; document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; }, []);
  return <main className={APP_MAIN_CLASS}>{params.get('view') === 'audit' ? <AuditLogPage /> : <CompanyProfilePage api={api} />}</main>;
}
createRoot(document.getElementById('root')!).render(<BrowserRouter><Preview /></BrowserRouter>);
