/** DEV-only actual Setup components. Synthetic receipts only; no invitations or company writes. */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import SetupPage from '@/pages/Setup/SetupPage';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { WorkspaceConfig, MyAccess } from '@/lib/access/types';
import { setupItems, type SetupStatusItem } from '@/lib/setup/items/index';
import type { CompanyProfile } from '@/lib/companyProfile/format';
import type { SetupCompanyApi } from '@/pages/Setup/CompanyDetailsCard';
import type { SetupInvitationDraft, SetupInvitationResult } from '@/lib/setup/invitations';
import { setModuleState, setModuleSettled } from '@/lib/modules/state';
import { APP_FRAME_CLASS, APP_MAIN_CLASS } from '@/components/layout/appFrame';
import i18n from '@/lib/i18n';
import { fixtureSite } from '@/dev/siteFixture';
import '@/index.css';
import '@/brand.css';
import '@/components/ui/standard/tokens.css';
if (!import.meta.env.DEV) throw new Error('Setup fixtures are development-only.');
const params = new URLSearchParams(location.search), language = params.get('lang') === 'ar' ? 'ar' : 'en';
document.documentElement.lang = language; document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
const actor = '00000000-0000-4000-8000-000000000019';
const calls: Array<{ action: string; value?: unknown }> = [], failures = new Set<string>();
const waits = new Map<string, Array<() => void>>(), released = new Set<string>();
async function operation(action: string, value?: unknown) {
  calls.push({ action, value });
  await new Promise((resolve) => setTimeout(resolve, Number(params.get('delay') ?? 180)));
  if (params.get('hold')?.split(',').includes(action) && !released.has(action)) await new Promise<void>((resolve) => { waits.set(action, [...(waits.get(action) ?? []), resolve]); });
  if (params.get('fail')?.split(',').includes(action) && !failures.has(action)) { failures.add(action); throw new Error('SIMULATED network refusal'); }
}
const fixtureBrand = fixtureSite().company.primary_color;
const base: CompanyProfile = { display_name_ar: 'شركة تجريبية', display_name_en: 'TEST company', legal_name_ar: '', legal_name_en: '', logo_path: null, stamp_path: null,
  website: '', support_phone: '', support_email: '', address_ar: 'عنوان تجريبي', address_en: 'TEST address', primary_color: fixtureBrand, commercial_registration: '', vat_number: '300000000000003', version: 1, updated_by: actor, updated_at: '2026-11-19T10:00:00Z', can_edit: params.get('role') !== 'viewer' };
let company: CompanyProfile = JSON.parse(localStorage.getItem('setup-fixture-company') ?? 'null') ?? base;
company.can_edit = params.get('role') !== 'viewer';
let status: SetupStatusItem[] = JSON.parse(localStorage.getItem('setup-fixture-status') ?? 'null') ?? setupItems().filter((item) => ['company_details', 'team_invited', 'sales_team_ready', 'sales_project_added', 'inventory_price_list', 'property_unit_managed', 'website_page_published'].includes(item.key)).map((item) => ({ key: item.key, kind: item.kind, required: item.required, state: 'open', reason: null, sort_order: item.order, module: item.module ?? null, service: item.service ?? null, can_skip: params.get('role') !== 'viewer' && !['company_details', 'team_invited'].includes(item.key), missing: item.key === 'company_details' ? ['name', 'address'] : [] }));
let hasWritten = false;
const progressRead = async () => {
  await operation('status');
  if (params.get('role') === 'none') throw new Error('permission_required');
  if (params.get('scenario') === 'empty') return [];
  if (hasWritten) await operation('refresh');
  return structuredClone(status);
};
const api = {
  get: progressRead,
  skip: async (key: string, reason: string) => { await operation('skip', { key, reason }); hasWritten = true; status = status.map((item) => item.key === key ? { ...item, state: 'skipped', reason } : item); localStorage.setItem('setup-fixture-status', JSON.stringify(status)); },
  unskip: async (key: string) => { await operation('unskip', key); hasWritten = true; status = status.map((item) => item.key === key ? { ...item, state: 'open', reason: null } : item); localStorage.setItem('setup-fixture-status', JSON.stringify(status)); },
};
const companyApi: SetupCompanyApi = {
  get: async () => { await operation('company-read'); if (params.get('scenario') === 'company-denied') throw new Error('42501 permission denied'); return structuredClone(company); },
  save: async (input, original) => { await operation('company-save', { input, original }); if (!company.can_edit) throw new Error('permission_required'); company = { ...input, version: company.version + 1, can_edit: company.can_edit }; localStorage.setItem('setup-fixture-company', JSON.stringify(company)); hasWritten = true; return structuredClone(company); },
  upload: async (kind, file) => { await operation('company-upload', { kind, name: file.name }); return 'synthetic-logo'; },
  logoUrl: (row) => row.logo_path ? 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="40"><rect width="100" height="40" fill="${fixtureBrand}"/><text x="8" y="28" fill="white">TEST</text></svg>`) : null,
};
const workspaces: MyAccess['workspaces'] = (params.get('scenario') === 'long-choices' ? ['sales', 'technical', 'inventory', 'property', 'website', 'finance', 'legal', 'procurement', 'hr', 'marketing', 'support', 'calling'] : ['sales', 'technical', 'inventory', 'property', 'website', 'finance']).map((kind, index) => ({ id: `workspace-${kind}`, kind, name_ar: `مساحة تجريبية ${index + 1}`, name_en: `TEST workspace ${index + 1}`, member: true, can_configure: true, permissions: { 'users.invite': 'all', 'workspace.members.manage': 'all' } }));
const config = (workspaceId: string): WorkspaceConfig => ({ workspace: { id: workspaceId, kind: workspaceId.replace('workspace-', ''), name_ar: 'مساحة تجريبية', name_en: 'TEST workspace', default_role_id: null },
  my_permissions: params.get('role') === 'no-members' ? {} : { 'workspace.members.manage': 'all' }, is_owner: params.get('role') !== 'no-members', catalog: [], roles: Array.from({ length: params.get('scenario') === 'no-roles' ? 0 : params.get('scenario') === 'long-choices' ? 10 : 6 }, (_, index) => ({ id: `role-${index}`, key: null, name_ar: `دور تجريبي ${index + 1}`, name_en: `TEST role ${index + 1}`, description: null, permissions: [], member_count: 0 })), members: [], teams: [], task_types: [], workflows: [], capacity: [], owners: [], directory: [], audit: [] });
const invitationCounts = new Map<string, number>();
const invitations = {
  loadConfig: async (workspaceId: string) => { await operation('roles-read', workspaceId); return config(workspaceId); },
  inviteMember: async (draft: SetupInvitationDraft): Promise<SetupInvitationResult> => {
    await operation('invite', structuredClone(draft)); const count = (invitationCounts.get(draft.id) ?? 0) + 1; invitationCounts.set(draft.id, count);
    hasWritten = true;
    if (draft.email.startsWith('fail') && count === 1) return { status: 'error', error: 'SIMULATED private refusal' };
    if (draft.email.startsWith('existing')) return { status: 'member_added' };
    if (draft.email.startsWith('emailed')) return { status: 'emailed' };
    return { status: 'link', invitationUrl: `https://invite.invalid/synthetic-${draft.id}` };
  },
};
const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, init) => { const url = new URL(input instanceof Request ? input.url : String(input), location.origin); if (url.origin !== location.origin || url.pathname.startsWith('/api/')) throw new Error('Setup fixtures block all API and external traffic.'); return nativeFetch(input, init); };
useAppStore.setState({ initialized: true, language, authUid: actor, authEmail: 'actor@example.invalid', currentUserId: actor, users: [], profiles: [], roles: [], models: [], records: {} });
useAccessStore.setState({ me: { user_id: actor, is_owner: params.get('role') !== 'viewer', kinds: workspaces.map((workspace, sort) => ({ kind: workspace.kind, name_en: workspace.name_en, name_ar: workspace.name_ar, icon: '', sort })), workspaces: params.get('role') === 'viewer' ? [] : workspaces, model_grants: [] }, status: 'ready' });
setModuleState([]); setModuleSettled(true); void i18n.changeLanguage(language);
Object.assign(window, { setupCalls: calls, setupRelease: (action: string) => { released.add(action); for (const resolve of waits.get(action) ?? []) resolve(); waits.delete(action); }, setupSwitchIdentity: () => useAppStore.setState({ authUid: 'synthetic-next', currentUserId: 'synthetic-next' }) });
function Preview() {
  const [show, setShow] = useState(true);
  return <BrowserRouter><UndoProvider><div className={APP_FRAME_CLASS}><div className="main-content"><main className={APP_MAIN_CLASS} dir={language === 'ar' ? 'rtl' : 'ltr'}><button className="sr-only focus:not-sr-only" onClick={() => setShow((value) => !value)}>SIMULATED leave and return</button>{show && <SetupPage api={api} companyApi={companyApi} invitations={invitations} />}</main></div></div></UndoProvider></BrowserRouter>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
