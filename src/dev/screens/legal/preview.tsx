import TodayPage from '@/pages/Legal/TodayPage';
import AgreementsPage from '@/pages/Legal/AgreementsPage';
import {AgreementHandoffsContext} from '@/pages/Legal/AgreementTask';
import MattersPage from '@/pages/Legal/MattersPage';
import {HoldsPreview} from './HoldsPreview';
import StandardTermsPage from '@/pages/Legal/StandardTermsPage';
import ObligationsPage from '@/pages/Legal/ObligationsPage';
import {TaskPageBoundary} from '@/components/ui/standard/TaskPageHost';
import {LegalFileViewContext} from '@/pages/Legal/FilePreview';
import SettingsPage from '@/pages/Legal/SettingsPage';
import {legalDepthFixture} from './depthFixture';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { installAccessPreviewRpc } from '@/lib/access/client';
import type { GrantScope } from '@/lib/access/types';
import { useAccessStore } from '@/lib/access/useAccess';
import { LegalApiContext } from '@/lib/legal/api';
import RequestsPage from '@/pages/Legal/RequestsPage';
import ReviewQueuePage from '@/pages/Legal/ReviewQueuePage';
import { useAppStore } from '@/stores/appStore';
import { buildLegalFixture, type LegalRole, type LegalStatus } from './fixture';
import '@/brand.css';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('The Legal design preview is development-only.');

/*
 * The real Legal review queue (ReviewQueuePage) and requests (RequestsPage) on sample data, for review without signing in.
 *   ?screen=review|requests                  which screen opens (review by default)
 *   ?as=lead|reviewer|member                 who is looking (lead: triage, clearance and checks; member: a requester)
 *   ?status=loading|empty|failed|no-access   the five states (S1–S4)
 *   ?lang=en                                 English
 *   ?fail=act                                every action is refused by the sample server
 *   ?fail=stale                              the first action on a request is refused as changed by someone else
 *   ?many=1                                  more requests than one read returns (counts become «+200»)
 *   ?reach=team                              the receiving permission below «الكل» (the incoming note shows)
 *   ?open=<id>, ?new=1                       open a request, or the new-request form (requests screen)
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused, and every
 * Legal call is answered by the sample data in fixture.ts.
 */
const BASE = '/design-standard-legal-preview.html';
const params = new URLSearchParams(window.location.search);
const screen = params.get('screen')==='today'?'today':params.get('screen')==='agreements'?'agreements':params.get('screen') === 'matters'?'matters':params.get('screen') === 'holds'?'holds':params.get('screen') === 'terms'?'terms':params.get('screen') === 'obligations'?'obligations':params.get('screen') === 'settings' ? 'settings' : params.get('screen') === 'requests' ? 'requests' : 'review';
const roles: LegalRole[] = ['lead', 'reviewer', 'member'];
const role: LegalRole = roles.find((value) => value === params.get('as')) ?? 'lead';
const statuses: LegalStatus[] = ['loading', 'empty', 'failed', 'no-access'];
const status: LegalStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const reach: GrantScope = params.get('reach') === 'team' ? 'team' : 'all';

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

const fixture = buildLegalFixture({ role, status, fail: params.get('fail') ?? '', reach, many: params.get('many') === '1' });
const depth=legalDepthFixture(fixture.api,fixture.access,{screen,role,status,fail:params.get('fail')??''});Object.assign(window,{legalDepthCalls:depth.calls,legalDepthBumpHrContext:depth.controls.bumpHrContext,legalDepthHoldHr:depth.controls.holdHr,legalDepthReleaseHr:depth.controls.releaseHr,legalDepthDenyHr:depth.controls.denyHr,legalDepthFailHr:depth.controls.failHr,legalDepthBumpAgreementVersion:depth.controls.bumpAgreementVersion,legalDepthHoldUpload:depth.controls.holdUpload,legalDepthReleaseUpload:depth.controls.releaseUpload});
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return fixture.access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The design preview has no ${name}.`);
});
useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
useAppStore.setState({
  initialized: true,
  currentUserId: fixture.currentUserId, authUid:fixture.currentUserId,
  users: fixture.users,
  profiles: fixture.profiles,
  previewProfileId: null,
  language,
} as never);

/** Stands in for an agreement page; back returns to where the person came from (F5). */
function Destination() {
  const navigate = useNavigate();
  const { section = '' } = useParams();
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const Back = backIcon(standardDirection(lang));
  const open = new URLSearchParams(window.location.search).get('open') ?? '';
  return (
    <section className="design-legal__destination" aria-labelledby="destination-title" data-section={section} data-open={open}>
      <h1 id="destination-title">{isAr ? 'الاتفاقية' : 'Agreement'}</h1>
      <p>{isAr ? 'هذه الصفحة بديلة في المعاينة فقط.' : 'This page stands in for the real one in the preview.'}</p>
      <Button icon={<Back />} onClick={() => navigate(-1)}>{isAr ? 'رجوع' : 'Back'}</Button>
    </section>
  );
}

function Preview() {
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  const first = screen==='today'?<TodayPage/>:screen==='agreements'?<AgreementsPage/>:screen==='matters'?<MattersPage/>:screen==='holds'?<HoldsPreview read={depth.controls.readHoldContext} context={params.get('context')??''}/>:screen==='terms'?<StandardTermsPage/>:screen==='obligations'?<ObligationsPage/>:screen === 'settings'?<SettingsPage/>:screen === 'requests' ? <RequestsPage /> : <ReviewQueuePage />;
  const who = { lead: lang === 'ar' ? 'مسؤول الفرز' : 'triage lead', reviewer: lang === 'ar' ? 'مراجع' : 'reviewer', member: lang === 'ar' ? 'مقدّم طلب' : 'requester' }[role];
  return (
    <LegalFileViewContext.Provider value={async()=>({url:`data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="white"/><text x="40" y="80" font-size="24">SYNTHETIC LEGAL FILE</text></svg>')}`,original_name:'SYNTHETIC-legal-file.svg',mime_type:'image/svg+xml'})}><LegalApiContext.Provider value={(['settings','obligations','terms','holds','matters','agreements','today'].includes(screen)||((params.get('fail')??'').startsWith('hr-')||(params.get('fail')??'').startsWith('request-')))?depth.api:fixture.api}>
      <AgreementHandoffsContext.Provider value={depth.controls.readAgreementHandoffs}><BrowserRouter basename={BASE}>
        <div className={`design-legal design-legal--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(lang)} lang={lang} data-role={role} data-status={status}>
          <p className="design-legal__note">
            {lang === 'ar' ? `معاينة محلية · بيانات تجريبية · ${who} · لا اتصال بالشبكة` : `Local preview · sample data · ${who} · no network`}
          </p>
          <main className="design-legal__main"><TaskPageBoundary>
            <Routes>
              <Route path="/" element={first} />
              <Route path="/legal/today" element={<TodayPage/>}/>
              <Route path="/legal/requests" element={<RequestsPage />} />
              <Route path="/legal/agreements" element={['agreements','today'].includes(screen)?<AgreementsPage/>:<Destination/>}/>
              <Route path="/legal/matters" element={<MattersPage/>}/>
              <Route path="/legal/terms" element={<StandardTermsPage/>}/>
              <Route path="/legal/obligations" element={<ObligationsPage/>}/>
              <Route path="/legal/review" element={<ReviewQueuePage />} />
              <Route path="/legal/:section" element={<Destination />} />
              <Route path="*" element={first} />
            </Routes>
          </TaskPageBoundary></main>
        </div>
      </BrowserRouter></AgreementHandoffsContext.Provider>
    </LegalApiContext.Provider></LegalFileViewContext.Provider>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
