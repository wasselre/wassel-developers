/**
 * Development-only preview of Marketing → Clients (docs/marketing/clients.md) on sample data, answered in memory.
 *   ?lang=en            English
 *   ?path=/m/clients/<id>  open a client file (default: the list; ids c-self, c-amwaj, c-nakheel)
 *   ?access=view        sees clients but changes nothing
 *   ?closed=1           agency clients not open for this company
 *   ?single=1           the company is its only client: no picker
 *   ?state=failed|loading  the page's read fails or never ends
 *   ?save=fail          every save is refused
 * Nothing reaches Supabase or any network.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { useAppStore } from '@/stores/appStore';
import { ClientsPage } from '@/pages/Marketing/clients/ClientsPage';
import { ClientFilePage } from '@/pages/Marketing/clients/ClientFilePage';
import { ClientPicker } from '@/pages/Marketing/clients/ClientPicker';
import { marketingClientsApi, useMarketingClientsStore, type ClientFile, type MarketingClient, type MarketingClientsMe, type MarketingIdentity } from '@/lib/marketingClients';
import '@/index.css';
import '@/lib/i18n';
import '@/pages/Marketing/workspace/workspace.css';

if (!import.meta.env.DEV) throw new Error('The Marketing clients preview is development-only.');

const params = new URLSearchParams(window.location.search);
const lang = params.get('lang') === 'en' ? 'en' : 'ar';
useAppStore.setState({ language: lang } as never);
document.documentElement.lang = lang;
document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
const view = params.get('access') === 'view';
const single = params.get('single') === '1';
const state = params.get('state');

const identity = (id: string, client_id: string, name_ar: string | null, name_en: string | null, extra: Partial<MarketingIdentity> = {}): MarketingIdentity => ({
  id, client_id, kind: 'company', is_main: false, uses_company_brand: false, name_ar, name_en, logo_file_id: null, colors: {}, website: null, note: null, archived_at: null, ...extra,
});
const client = (id: string, name_ar: string | null, name_en: string | null, identities: MarketingIdentity[], extra: Partial<MarketingClient> = {}): MarketingClient => ({
  id, is_default: false, name_ar, name_en, status: 'active', sales_source: 'wassel', note: null, created_at: '2026-12-01T09:00:00Z',
  writing_profile_id: null, design_profile_id: null, brochure_profile_id: null, identities, ...extra,
});
const self = client('c-self', 'شركة المثال العقارية', 'Example Real Estate', [
  identity('i-brand', 'c-self', 'شركة المثال العقارية', 'Example Real Estate', { is_main: true, uses_company_brand: true }),
  identity('i-agency', 'c-self', 'المثال للتسويق', 'Example Marketing', { website: 'https://example.test' }),
], { is_default: true });
const amwaj = client('c-amwaj', 'أمواج للتطوير', 'Amwaj Development', [
  identity('i-amwaj', 'c-amwaj', 'أمواج للتطوير', 'Amwaj Development', { is_main: true, website: 'https://amwaj.example.test' }),
  identity('i-amwaj-p', 'c-amwaj', 'أمواج ريزيدنس', 'Amwaj Residence', { kind: 'project' }),
]);
const nakheel = client('c-nakheel', 'النخيل العقارية', 'Al Nakheel Real Estate', [identity('i-nakheel', 'c-nakheel', 'النخيل العقارية', null, { is_main: true })], { status: 'paused' });
let clients = single ? [self] : [self, amwaj, nakheel];

const me = (): MarketingClientsMe => ({
  default_client_id: 'c-self', has_agency_clients: clients.length > 1, agency_clients_open: params.get('closed') !== '1', scope: 'all',
  can: { manage: !view, staff: !view, publishing: !view, approvals: !view, client_answer: !view }, clients,
});
const files: Record<string, Omit<ClientFile, keyof MarketingClient>> = {
  'c-self': {
    archived_identities: [], styles: { writing: 2, design: 1, brochure: 1 }, work: { plans: 4, campaigns: 9, posts: 61 },
    accounts: [
      { kind: 'social_connection', id: 'a1', platform: 'meta', account_kind: 'business', name: 'Example Business', health: 'ok', identity_id: 'i-brand' },
      { kind: 'platform_account', id: 'a2', platform: 'instagram', account_kind: 'publishing', name: '@example.re', health: 'ok', identity_id: 'i-brand' },
      { kind: 'platform_account', id: 'a3', platform: 'instagram', account_kind: 'publishing', name: '@example.marketing', health: 'ok', identity_id: 'i-agency' },
    ],
    projects: [
      { project_id: 'p1', name: 'المثال هايتس', publish_as: 'developer', developer_identity_id: 'i-brand', agency_identity_id: null, chosen: false, posts: 22, campaigns: 3 },
      { project_id: 'p2', name: 'حدائق المثال', publish_as: 'developer', developer_identity_id: 'i-brand', agency_identity_id: null, chosen: false, posts: 0, campaigns: 0 },
    ],
    staff: [], approval_paths: {},
  },
  'c-amwaj': {
    archived_identities: [], styles: { writing: 1, design: 0, brochure: 0 }, work: { plans: 1, campaigns: 2, posts: 14 },
    accounts: [{ kind: 'platform_account', id: 'a4', platform: 'instagram', account_kind: 'publishing', name: '@amwaj.dev', health: 'ok', identity_id: 'i-amwaj' }],
    projects: [{ project_id: 'p3', name: 'أمواج ريزيدنس', publish_as: 'both', developer_identity_id: 'i-amwaj-p', agency_identity_id: 'i-agency', chosen: true, posts: 14, campaigns: 2 }],
    staff: [{ user_id: 'u1', name_ar: 'سارة القحطاني', name_en: 'Sara Alqahtani', duty: 'مسؤولة الحساب', assigned_at: '2026-12-02T09:00:00Z' },
      { user_id: 'u2', name_ar: 'فهد العتيبي', name_en: 'Fahad Alotaibi', duty: null, assigned_at: '2026-12-03T09:00:00Z' }],
    approval_paths: { content: [{ who: 'role', role_id: 'r-manager' }, { who: 'client', label: 'مدير التسويق لدى أمواج' }] },
  },
  'c-nakheel': { archived_identities: [], styles: { writing: 0, design: 0, brochure: 0 }, work: { plans: 0, campaigns: 0, posts: 0 }, accounts: [], projects: [], staff: [], approval_paths: {} },
};

const wait = <T,>(value: T) => new Promise<T>((resolve, reject) => {
  if (state === 'loading') return;
  setTimeout(() => (state === 'failed' ? reject(new Error('preview_failed')) : resolve(value)), 150);
});
const save = <T,>(value: T) => new Promise<T>((resolve, reject) => setTimeout(() => (params.get('save') === 'fail'
  ? reject(new Error('mkt_move_in_use: It is already used for this client\'s work')) : resolve(value)), 300));

Object.assign(marketingClientsApi, {
  me: () => wait(me()),
  file: (id: string) => { const c = clients.find((x) => x.id === id); return c ? wait({ ...c, ...files[id] } as ClientFile) : Promise.reject(new Error('mkt_client_denied: no')); },
  staffCandidates: () => wait([{ user_id: 'u1', name_ar: 'سارة القحطاني', name_en: 'Sara Alqahtani' }, { user_id: 'u2', name_ar: 'فهد العتيبي', name_en: 'Fahad Alotaibi' },
    { user_id: 'u3', name_ar: 'نورة الشهري', name_en: 'Noura Alshehri' }]),
  roles: () => wait([{ id: 'r-manager', name_ar: 'مدير التسويق', name_en: 'Marketing manager' }, { id: 'r-director', name_ar: 'مدير فني', name_en: 'Art director' }]),
  saveClient: (p: Record<string, unknown>) => save(p).then(() => {
    const added = client(`c-${clients.length}`, String(p.name_ar ?? '') || null, String(p.name_en ?? '') || null, []);
    added.identities = [identity(`i-${clients.length}`, added.id, added.name_ar, added.name_en, { is_main: true })];
    files[added.id] = files['c-nakheel']!;
    clients = [...clients, added];
    return added;
  }),
  saveIdentity: save, saveStaff: save, saveProject: save, move: save, saveApprovalPath: save,
});
useMarketingClientsStore.getState().reset();

const path = params.get('path') ?? '/m/clients';
createRoot(document.getElementById('root')!).render(
  <React.StrictMode><UndoProvider>
    <MemoryRouter initialEntries={[path]}>
      <div className="app-marketing mw" dir={lang === 'ar' ? 'rtl' : 'ltr'} style={{ padding: 16 }}>
        <div className="mw-bar-actions" data-preview="picker"><ClientPicker /></div>
        <Routes>
          <Route path="/m/clients" element={<ClientsPage />} />
          <Route path="/m/clients/:clientId" element={<ClientFilePage />} />
        </Routes>
      </div>
    </MemoryRouter>
  </UndoProvider></React.StrictMode>,
);
