import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import { HrApiContext } from '@/lib/hr/api';
import SettingsPage from '@/pages/HR/SettingsPage';
import { settingsAccess, settingsApi } from './settingsFixture';
import PayPage from '@/pages/HR/PayPage';
import { payAccess, payApi } from './payFixture';
import TodayPage from '@/pages/HR/TodayPage';
import AccessPage from '@/pages/HR/AccessPage';
import { workflowAccess, workflowApi } from './workflowFixture';
import TimeLeavePage from '@/pages/HR/TimeLeavePage';
import { timeLeaveAccess, timeLeaveApi } from './timeLeaveFixture';
import JobsPage from '@/pages/HR/JobsPage';
import { jobsAccess, jobsApi } from './jobsFixture';
import AvailabilityPage from '@/pages/HR/AvailabilityPage';
import { availabilityAccess, availabilityApi } from './availabilityFixture';
import MyHrPage from '@/pages/HR/MyHrPage';
import PeoplePage from '@/pages/HR/PeoplePage';
import { useAppStore } from '@/stores/appStore';
import { buildHrAccess, buildHrApi, buildHrProfiles, ME, type HrFixtureStatus, type HrRole } from './fixture';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('HR design preview is development-only.');

/*
 * The real HR screens on the standard (My HR «شؤوني» and People «الموظفون») on labelled sample data, for review
 * without signing in.
 *   ?screen=my|people                         which screen (My HR by default)
 *   ?role=employee|manager|line               who is looking (My HR: employee by default; People: manager by default)
 *   ?status=loading|empty|failed|no-access    the five states (S1–S4)
 *   ?lang=en                                  English
 *   ?fail=save                                every change is refused, as when the connection drops
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused, and every
 * HR call the screens make is answered by the stand-in API in fixture.ts.
 */
const BASE = '/design-standard-hr-preview.html';
const params = new URLSearchParams(window.location.search);
const screen = params.get('screen') === 'settings' ? 'settings' : params.get('screen') === 'pay' ? 'pay' : params.get('screen') === 'today' ? 'today' : params.get('screen') === 'access' ? 'access' : params.get('screen') === 'time-leave' ? 'time-leave' : params.get('screen') === 'jobs' ? 'jobs' : params.get('screen') === 'availability' ? 'availability' : params.get('screen') === 'people' ? 'people' : 'my';
const roles: HrRole[] = ['employee', 'manager', 'line'];
const role: HrRole = roles.find((value) => value === params.get('role')) ?? (screen !== 'my' ? 'manager' : 'employee');
const statuses: HrFixtureStatus[] = ['loading', 'empty', 'failed', 'no-access'];
const status: HrFixtureStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const language = params.get('lang') === 'en' ? 'en' : 'ar';

const blocked = () => Promise.reject(new Error('The design preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  // Only this dev server's own module files load; the app's API and every other origin are refused.
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The design preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

const options = { screen, role, status, fail: params.get('fail') } as const;
const originalAccess = buildHrAccess(role, status);
const access = screen === 'settings' ? settingsAccess(originalAccess, options) : screen === 'pay' ? payAccess(originalAccess, options) : ['today', 'access'].includes(screen) ? workflowAccess(originalAccess, options) : screen === 'time-leave' ? timeLeaveAccess(originalAccess, options) : screen === 'jobs' ? jobsAccess(originalAccess, options) : screen === 'availability' ? availabilityAccess(originalAccess, options) : originalAccess;
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The design preview has no ${name}.`);
});
useAccessStore.setState({ me: access, status: 'ready', error: '' });
useAppStore.setState({
  initialized: true,
  currentUserId: ME,
  // A signed-in person, so the standard picker would keep recent choices if HR let it (BW-1 is checked for real).
  authUid: ME,
  language,
  users: [{ id: ME, name_ar: 'مستخدم تجريبي', name_en: 'Sample user', profile_id: 'sample-profile', is_active: true }],
  profiles: buildHrProfiles(access),
  previewProfileId: null,
} as never);
const baseApi = buildHrApi(options);
const api = screen === 'settings' ? settingsApi(baseApi, options) : screen === 'pay' ? payApi(baseApi, options) : ['today', 'access'].includes(screen) ? workflowApi(baseApi, options) : screen === 'time-leave' || params.get('scenario') === 'leave-request' ? timeLeaveApi(baseApi, options) : screen === 'jobs' ? jobsApi(baseApi, options) : screen === 'availability' ? availabilityApi(baseApi, options) : baseApi;

function Preview() {
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  const page = screen === 'settings' ? <SettingsPage /> : screen === 'pay' ? <PayPage /> : screen === 'today' ? <TodayPage onOpen={(section) => { window.location.search = new URLSearchParams({ screen: section, lang: language }).toString(); }} /> : screen === 'access' ? <AccessPage /> : screen === 'time-leave' ? <TimeLeavePage /> : screen === 'jobs' ? <JobsPage /> : screen === 'availability' ? <AvailabilityPage /> : screen === 'people' ? <PeoplePage /> : <MyHrPage />;
  const who = { employee: ['موظف', 'employee'], manager: ['مسؤول موارد بشرية', 'HR manager'], line: ['مدير مباشر', 'line manager'] }[role];
  return (
    <HrApiContext.Provider value={api}>
      <BrowserRouter basename={BASE}>
        <div className={`design-hr design-hr--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(lang)} lang={lang} data-role={role} data-status={status}>
          <p className="design-hr__note">
            {lang === 'ar'
              ? `معاينة محلية · بيانات تجريبية · ${who[0]} · لا اتصال بالشبكة`
              : `Local preview · sample data · ${who[1]} · no network`}
          </p>
          <main className="design-hr__main">
            <Routes>
              <Route path="*" element={page} />
            </Routes>
          </main>
        </div>
      </BrowserRouter>
    </HrApiContext.Provider>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
