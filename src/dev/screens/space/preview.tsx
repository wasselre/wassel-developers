import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Header from '@/components/layout/Header';
import Sidebar from '@/components/layout/Sidebar';
import { APP_FRAME_CLASS, APP_MAIN_CLASS } from '@/components/layout/appFrame';
import { standardDirection } from '@/components/ui/standard/language';
import { installAccessPreviewRpc } from '@/lib/access/client';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import { useAccessStore } from '@/lib/access/useAccess';
import i18n from '@/lib/i18n';
import { PmApiContext, type PmApi } from '@/lib/propertyManagement/api';
import { UnitPartsApiContext } from '@/lib/units/unitParts';
import { unitPartsFixture } from '../property/unitPartsFixture';
import { EjarApiContext, type EjarApi } from '@/lib/propertyManagement/ejar';
import PropertyWorkspace from '@/pages/PropertyManagement/PropertyWorkspace';
import { PmPapersContext } from '@/pages/PropertyManagement/papersDesign';
import { BuildingsApiContext } from '@/pages/PropertyManagement/properties/buildingsApi';
import { LeasePagesApiContext, type LeasePagesApi } from '@/pages/PropertyManagement/lease/leasePagesApi';
import { useAppStore } from '@/stores/appStore';
import { ME, buildPropertyApi } from '../property/fixture';
import { buildingsFixture } from '../property/buildingsFixture';
import { papersFixture } from '../property/papersFixture';
import { maintenanceFixture } from '../property/maintenanceFixture';
import { todayFixture } from '../property/todayFixture';
import { financeFixture } from '../property/financeFixture';
import { ownerMoneyFixture } from '../property/ownerMoneyFixture';
import { rentFixture } from '../property/rentFixture';
import { leasingFixture } from '../property/leasingFixture';
import { agreementFixture } from '../property/agreementFixture';
import { settingsFixture } from '../property/settingsFixture';
import { ejarFixture } from '../property/ejarFixture';
import { importFixture } from '../property/importFixture';
import '@/index.css';
import '@/components/ui/standard/tokens.css';

if (!import.meta.env.DEV) throw new Error('The use-of-space preview is development-only.');

/*
 * P13 Use of space (docs/design-standard.md): the real Property management workspace (PropertyWorkspace, its section
 * bar and routes) inside the app's own top bar (Header) and side menu (Sidebar), on the PM preview's sample data, so
 * scripts/product/rendered/space.mjs measures each page's first screen as the app draws it, frame included.
 *   ?page=<id>   one of SPACE_PAGES below (Today by default); each page loads alone, with the same sample data and
 *                permissions the PM preview gives that screen, plus every section's own key, as a property manager
 *                who may open every section sees the section bar.
 *   ?lang=en     English
 * The note saying this is a preview sits at the end of the page, so nothing of the preview's own is above the frame.
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused.
 */
const params = new URLSearchParams(window.location.search);
const language = params.get('lang') === 'en' ? 'en' : 'ar';
void i18n.changeLanguage(language);

const blocked = () => Promise.reject(new Error('The use-of-space preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The use-of-space preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

const ready = { status: 'ready', fail: '', view: false, history: true } as const;
const { api: baseApi, units, buildings, edits } = buildPropertyApi({ status: 'ready', access: 'manage', saveFails: false, manyBuildings: false });
const buildingsDepth = buildingsFixture({ status: 'ready', units, buildings, edits, access: 'manage', money: 'all', stale: false, saveFails: false });
const papersDepth = papersFixture({ status: 'ready', fail: '' });

/** The keys that open each section (PAGE_GRANTS pm_*): a manager who may open every section. */
const SECTION_KEYS = ['pm.today.view', 'pm.properties.view', 'pm.parties.view', 'pm.agreements.view', 'pm.leasing.view', 'pm.rent.view',
  'pm.finance.view', 'pm.maintenance.view', 'pm.import', 'pm.settings', 'pm.papers.view'];
/** The PM preview's own keys per screen, at its defaults (manage, history on, requests off). */
const DEFAULT_KEYS = ['pm.rent.record', 'pm.rent.verify', 'pm.finance.manage', 'pm.finance.settle', 'pm.rent.view', 'pm.papers.view', 'pm.finance.view',
  'pm.parties.view', 'pm.parties.manage', 'pm.history.view', 'workspace.members.manage', 'pm.properties.view', 'pm.leasing.view', 'pm.maintenance.view', 'pm.agreements.view'];
const MAINTENANCE_KEYS = ['pm.today.view', 'pm.maintenance.view', 'pm.maintenance.manage', 'pm.maintenance.approve', 'pm.repairs.route', 'pm.warranty.manage',
  'pm.finance.view', 'pm.finance.manage', 'pm.properties.view', 'pm.properties.buildings_view', 'pm.history.view'];
const BUILDINGS_KEYS = ['pm.properties.buildings_view', 'pm.properties.tenancy_view', 'pm.properties.collection_view', 'pm.properties.repairs_view',
  'pm.properties.files_view', 'pm.rent.view', 'pm.properties.building_edit', 'pm.properties.unit_edit', 'pm.properties.manage'];

/** path: the app's route (the router's); state: the list state the page reads from the address (useListState). */
interface SpacePage { path: string; state?: string; keys: string[]; api: () => PmApi }
const maintenance = () => maintenanceFixture(baseApi, { status: 'ready', access: 'manage', fail: '', history: true, scenario: 'new' });
const ownerMoney = () => {
  const finance = financeFixture(baseApi, ready);
  return ownerMoneyFixture(finance.api, { status: 'ready', view: false, fail: '', approver: true, stored: finance.controls.stored }).api;
};

/** Collections' account columns, figures and ranking (app_pm_rent_accounts) for the rent sample's 62 leases. */
const RENT_KEYS = ['pm.rent.views', 'pm.rent.by_building', 'pm.rent.urgency', 'pm.rent.by_owner'];
const collections = () => ({
  ...rentFixture(baseApi, ready).api,
  rentAccounts: async (lease?: string) => ({
    today: '2026-11-20',
    accounts: Array.from({ length: 62 }, (_, i) => {
      const late = i % 5 === 2, second = i % 2 === 1;
      return { id: `rent-lease-${i + 1}`, tenant_id: `rent-tenant-${i + 1}`, unit_id: `rent-unit-${i + 1}`,
        building: second ? { id: 'b2', name: 'مبنى تجريبي', name_en: 'Sample block', number: 'B2' } : { id: 'b1', name: 'برج تجريبي', name_en: 'Sample tower', number: 'B1' },
        late_since: late ? '2026-10-01' : null, partial: false, month_due: 5000, month_paid: late ? 0 : 5000, week_left: 0, next_due_on: '2026-12-01',
        next_due_left: 5000, last_paid_on: late ? '2026-09-01' : '2026-11-01', pending_count: 0, promise: null, days_late: late ? 50 : null,
        promise_state: null, follow_up_on: null, history: { late: late ? 2 : 0, of: 3 }, owners: [{ id: 'pa', name: 'مالك تجريبي', share: 100 }] };
    }).filter((row) => !lease || row.id === lease),
    rules: { late_days: 30, repeat_late: 3, history_months: 12, follow_up_max_days: 90 },
  }),
}) as PmApi;

/**
 * The pages tested blind with P13 version 3 (owner, 7 Dec 2026), at their addresses after pm-places' eight places
 * (docs/property-management.md «Places»): an agreement opens over Properties, and the Papers list, the thirteenth
 * page tested, is no longer a page of its own (its list is a Settings card, measured with Settings), so it is not here.
 */
const SPACE_PAGES: Record<string, SpacePage> = {
  // Today also carries «اتفاقيات بانتظار الاعتماد» since pm-places (agreements); no contract requests are open.
  today: { path: '/property-management/today', keys: MAINTENANCE_KEYS, api: () => ({ ...agreementFixture(todayFixture(maintenance().api, { status: 'ready', money: 'all' }).api, ready).api, contractRequests: async () => ({ requests: [], can: {} }) }) as PmApi },
  buildings: { path: '/property-management/properties', keys: [...DEFAULT_KEYS, ...BUILDINGS_KEYS], api: () => baseApi },
  unit: { path: '/property-management/properties?unit=u1', keys: [...DEFAULT_KEYS, ...BUILDINGS_KEYS], api: () => baseApi },
  leases: { path: '/property-management/leasing', keys: DEFAULT_KEYS, api: () => leasingFixture(baseApi, ready).api },
  collections: { path: '/property-management/rent', keys: [...DEFAULT_KEYS, ...RENT_KEYS], api: collections },
  maintenance: { path: '/property-management/maintenance', keys: MAINTENANCE_KEYS, api: () => maintenance().api },
  // An agreement opens over the place showing (places.tsx reads the router's address, so the record is in the path).
  agreement: { path: '/property-management/properties?pm-agreements-x-record=agreement-1', keys: [...DEFAULT_KEYS, ...BUILDINGS_KEYS], api: () => agreementFixture(baseApi, ready).api },
  finance: { path: '/property-management/finance', keys: DEFAULT_KEYS, api: ownerMoney },
  owner: { path: '/property-management/finance', state: 'pm-finance-view=owners&pm-finance-x-record=pa', keys: DEFAULT_KEYS, api: ownerMoney },
  monthclose: { path: '/property-management/finance', state: 'pm-finance-view=periods&pm-finance-x-record=2026-09', keys: DEFAULT_KEYS, api: ownerMoney },
  // Settings also carries the moved Ejar and earlier-imports cards since pm-places.
  settings: { path: '/property-management/settings', keys: DEFAULT_KEYS, api: () => importFixture(ejarFixture(settingsFixture(baseApi, ready).api, { status: 'ready', access: 'manage', fail: '', scenario: 'requested' }).api, { status: 'ready', fail: '', scenario: 'applied' }).api },
  newlease: { path: '/property-management/leasing', keys: [...DEFAULT_KEYS, 'pm.leasing.manage', 'pm.leasing.create_lease'], api: () => leasingFixture(baseApi, ready).api },
};
const pageId = params.get('page') && params.get('page')! in SPACE_PAGES ? params.get('page')! : 'today';
const page = SPACE_PAGES[pageId]!;
// The page's list state goes into the address before the first render, as when the person follows a link to it.
if (page.state) {
  const next = new URLSearchParams(window.location.search);
  for (const [key, value] of new URLSearchParams(page.state)) if (!next.has(key)) next.set(key, value);
  window.history.replaceState(window.history.state, '', `${window.location.pathname}?${next}`);
}
/** Calls of the sample data that failed: space.mjs refuses to measure a page drawn in its failed state. */
const refused: string[] = [];
/** Sample-data calls the page asked for that this preview does not have. */
const missing = new Set<string>();
/** Properties read from any object by promises, React and JSON, never a sample-data call. */
const NOT_CALLS = new Set(['then', 'toJSON', '$$typeof', 'constructor', 'prototype', 'displayName']);
/** Optional calls a page tries first and does without (papersDesign.tsx works a papers page out from the list). */
const OPTIONAL_CALLS = new Set(['papers.page']);
function noted<T extends object>(name: string, target: T): T {
  return new Proxy(target, {
    get(object, key, receiver) {
      const value = Reflect.get(object, key, receiver);
      if (value === undefined && typeof key === 'string' && !NOT_CALLS.has(key) && !OPTIONAL_CALLS.has(`${name}.${key}`)) missing.add(`${name}.${key}`);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        try {
          const result = value.apply(object, args);
          return result instanceof Promise ? result.catch((error: unknown) => { refused.push(`${name}.${String(key)}: ${error instanceof Error ? error.message : String(error)}`); throw error; }) : result;
        } catch (error) {
          refused.push(`${name}.${String(key)}: ${error instanceof Error ? error.message : String(error)}`);
          throw error;
        }
      };
    },
  });
}
const api = noted('pm', page.api());
const unitParts = unitPartsFixture(api as PmApi);

/** «إنشاء عقد» opens its task on these choices (app_pm_lease_create_options); nothing here saves. */
const notHere = () => Promise.reject(new Error('Not in the use-of-space preview.'));
const leaseUnits = [
  { id: 'u2', label: 'برج تجريبي · 102', building_id: 'b1', free_from: null },
  { id: 'u4', label: 'برج تجريبي · 104', building_id: 'b1', free_from: null },
];
const leasePages: LeasePagesApi = noted('lease', {
  schedule: notHere, tenantPage: notHere, ownerPage: notHere, requestPrefill: notHere, requestFromUnit: notHere, createLease: notHere,
  rentCeilingRule: notHere, saveRentCeiling: notHere, leaseRentCeiling: notHere,
  createOptions: async ({ building }) => ({
    buildings: [{ id: 'b1', name: 'برج تجريبي', name_en: 'Sample tower', district: 'حي تجريبي', units: 4, available: 2, soon: 0 }],
    next_tenant_days: 90, unbuilt: 0, units: building === 'b1' ? leaseUnits : [], unit: null,
    can: { approve: false, ejar: false, add_person: false },
  }),
});
const papersApi = noted('papers', papersDepth.api);
/** A record's «الأوراق» card (EjarApi.papers): none attached; every other Ejar call is refused and noted. */
const ejarApi = noted('ejar', new Proxy({} as EjarApi, {
  get: (_target, name) => (name === 'papers' ? async () => ({ papers: [], can: { attach: false } }) : typeof name === 'string' && name !== 'then' ? notHere : undefined),
}));
const buildingsApi = noted('buildings', buildingsDepth.api);

const access = {
  user_id: ME.id, is_owner: false, kinds: [], model_grants: [],
  workspaces: [{ id: 'sample-pm', kind: 'property', name_en: 'Property management', name_ar: 'إدارة الأملاك', member: true, can_configure: false,
    permissions: Object.fromEntries([...new Set([...SECTION_KEYS, ...page.keys])].map((key) => [key, 'all' as GrantScope])) }],
} as MyAccess;
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return access;
  if (name === 'app_modules_me') return [];
  missing.add(`rpc.${name}`);
  throw new Error(`The use-of-space preview has no ${name}.`);
});
useAccessStore.setState({ me: access, status: 'ready', error: '' });
useAppStore.setState({
  language, initialized: true, currentUserId: ME.id, authUid: ME.id, authEmail: 'sample.manager@example.test', models: [], records: {},
  users: [{ id: ME.id, name_ar: ME.name, name_en: ME.name_en, profile_id: 'sample', is_active: true }],
  profiles: [{ id: 'sample', name: 'Sample', label_ar: 'مدير أملاك تجريبي', label_en: 'Sample property manager', is_admin: false, permissions: {}, page_access: {} }],
  signOutAndClear: async () => { document.body.dataset.signedOut = 'true'; },
} as never);
Object.assign(window, { spacePreview: { page: pageId, pages: Object.keys(SPACE_PAGES), refused, missing } });

function Shell() {
  const [menuOpen, setMenuOpen] = useState(false);
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(language);
    document.documentElement.lang = language;
  }, []);
  return (
    <div className={APP_FRAME_CLASS} data-space-page={pageId}>
      <Sidebar mobileOpen={menuOpen} onMobileClose={() => setMenuOpen(false)} />
      <div className="main-content">
        <Header onMenuClick={() => setMenuOpen(true)} authAvailable />
        <main className={APP_MAIN_CLASS}>
          <div className="app-sales app-sales-workspace" dir={standardDirection(language)}>
            <PmPapersContext.Provider value={papersApi}><BuildingsApiContext.Provider value={buildingsApi}><PmApiContext.Provider value={api}><UnitPartsApiContext.Provider value={unitParts}><LeasePagesApiContext.Provider value={leasePages}><EjarApiContext.Provider value={ejarApi}>
              <Routes><Route path="/property-management/:section" element={<PropertyWorkspace />} /></Routes>
            </EjarApiContext.Provider></LeasePagesApiContext.Provider></UnitPartsApiContext.Provider></PmApiContext.Provider></BuildingsApiContext.Provider></PmPapersContext.Provider>
          </div>
        </main>
        <p className="space-preview__note" data-space-ignore>
          {language === 'ar' ? 'معاينة محلية · بيانات تجريبية · لا اتصال بالشبكة' : 'Local preview · sample data · no network'}
        </p>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MemoryRouter initialEntries={[page.path]}>
      <Shell />
    </MemoryRouter>
  </React.StrictMode>,
);
