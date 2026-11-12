import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { installAccessPreviewRpc } from '@/lib/access/client';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import { useAccessStore } from '@/lib/access/useAccess';
import { PmApiContext } from '@/lib/propertyManagement/api';
import PropertiesPage from '@/pages/PropertyManagement/PropertiesPage';
import { useAppStore } from '@/stores/appStore';
import { ME, buildPropertyApi, type PropertyStatus } from './fixture';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('The properties preview is development-only.');

/*
 * The real Property management → «الأملاك» screen (PropertiesPage) on sample data, for review without signing in.
 *   ?status=loading|empty|failed|no-access   the five states (S1–S4)
 *   ?access=view                             may see the units but change nothing
 *   ?save=fail                               every save is refused, to show the failure messages
 *   ?buildings=many                          ten buildings, so the building is a search picker
 *   ?unit=u1 / ?add=unit|building            the screen's own record and add views (it opens them itself)
 *   ?lang=en                                 English
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused.
 */
const BASE = '/design-standard-property-preview.html';
const params = new URLSearchParams(window.location.search);
const statuses: PropertyStatus[] = ['loading', 'empty', 'failed', 'no-access'];
const status: PropertyStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
/** ?frame=app: the room the app's side menu and workspace margins leave at this width (UI-SI-12). */
const appFrame = params.get('frame') === 'app';

const blocked = () => Promise.reject(new Error('The properties preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  // Only this dev server's own module files load; the app's API and every other origin are refused.
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The properties preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

const { api, asked } = buildPropertyApi({
  status, access: params.get('access') === 'view' ? 'view' : 'manage', saveFails: params.get('save') === 'fail', manyBuildings: params.get('buildings') === 'many',
});
// The person may open Leasing, Maintenance and Agreements, so a blocked step links to where it is cleared.
const SECTION_KEYS = ['pm.properties.view', 'pm.leasing.view', 'pm.maintenance.view', 'pm.agreements.view'];
const access = {
  user_id: ME.id, is_owner: false, kinds: [], model_grants: [],
  workspaces: [{ id: 'sample-pm', kind: 'property', name_en: 'Property management', name_ar: 'إدارة الأملاك', member: true, can_configure: false,
    permissions: Object.fromEntries(SECTION_KEYS.map((k) => [k, 'all' as GrantScope])) }],
} as MyAccess;
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The properties preview has no ${name}.`);
});
useAccessStore.setState({ me: access, status: 'ready', error: '' });
useAppStore.setState({ language, initialized: true, currentUserId: ME.id,
  users: [{ id: ME.id, name_ar: ME.name, name_en: ME.name_en, profile_id: 'sample', is_active: true }],
  profiles: [{ id: 'sample', name: 'Sample', is_admin: false, permissions: {} }] } as never);
(window as typeof window & { propertyPreview?: unknown }).propertyPreview = { asked };

function Preview() {
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <BrowserRouter basename={BASE}>
      <div className={`property-preview property-preview--${narrow ? 'phone' : 'computer'}${appFrame ? ' property-preview--app' : ''}`} dir={standardDirection(lang)} lang={lang} data-status={status}>
        <p className="property-preview__note">
          {lang === 'ar' ? 'معاينة محلية · بيانات تجريبية · لا اتصال بالشبكة' : 'Local preview · sample data · no network'}
        </p>
        <main className="property-preview__main">
          <PmApiContext.Provider value={api}>
            <Routes>
              <Route path="*" element={<PropertiesPage />} />
            </Routes>
          </PmApiContext.Provider>
        </main>
      </div>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
