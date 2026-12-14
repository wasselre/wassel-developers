import React from 'react';
import { createRoot } from 'react-dom/client';
import { UnitPartsApiContext } from '@/lib/units/unitParts';
import { unitPartsStandIn } from '../unitparts/standIn';
import { BrowserRouter } from 'react-router-dom';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import { BrokersApiContext } from '@/lib/commerce/brokers';
import { ReviewApiContext } from '@/lib/commerce/brokerPortal';
import { CollectionsApiContext } from '@/lib/commerce/collections';
import { DealsApiContext } from '@/lib/deals/deals';
import { DealMoneyApiContext } from '@/lib/deals/money';
import { ReservationRequestsApiContext } from '@/lib/reservations/requests';
import { ReservationGateActionsContext } from '@/pages/ProjectsInventory/ReservationGates';
import BrokersPage from '@/pages/Sales/Brokers/BrokersPage';
import CommissionsPage from '@/pages/Sales/Brokers/CommissionsPage';
import DealsPage from '@/pages/Sales/Deals/DealsPage';
import { PreviewMenuFrame } from '@/dev/PreviewMenuFrame';
import { useAppStore } from '@/stores/appStore';
import { ME, buildBrokersFixture, type BrokersRole, type BrokersStatus } from './fixture';
import '@/index.css';
import '@/lib/i18n';
import '@/pages/Sales/sales.css';
import '@/components/ui/standard/tokens.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('The brokers design preview is development-only.');

/*
 * The real Sales brokers page, commissions page and deal record on sample data, for review without signing in.
 *   ?screen=brokers|commissions|deals          which screen opens (brokers by default)
 *   ?brokers-section=directory|registrations|requests|portal|rules   the brokers tab
 *   ?as=manager|agent                          who is looking
 *   ?status=loading|empty|failed|no-access     the states (S1–S4)
 *   ?lang=en                                   English
 *   ?menu=open|closed                          beside the app's real side menu
 *   ?fail=act|code|net                         every change is refused: a worded refusal, an unknown code, or no connection
 *   ?many=1                                    450 registrations (200 a read) and 200 portal events
 *   ?records=1                                 this person also records instalment payments
 *   ?deal=<id>                                 open a deal (deals screen): d1 financing, d2 transfer, d3 handover, d4 confirmed (cancel it: money paid),
 *                                              d6 cancel with a deposit nobody confirmed, d7 d8 d9 cancelled deals with money, d10 settled, d11 a cheque nobody confirmed, d12 its typed amount waits for a colleague
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused.
 */
const BASE = '/design-standard-brokers-preview.html';
const params = new URLSearchParams(window.location.search);
const screen = (['commissions', 'deals'] as const).find((s) => s === params.get('screen')) ?? 'brokers';
const role: BrokersRole = params.get('as') === 'agent' ? 'agent' : 'manager';
const statuses: BrokersStatus[] = ['loading', 'empty', 'failed', 'no-access'];
const status: BrokersStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const language = params.get('lang') === 'en' ? 'en' : 'ar';

const blocked = () => Promise.reject(new Error('The design preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The design preview opens no sockets.');
  }
} as unknown as typeof WebSocket;
// The issued link's copy button: a page opened by a script may not reach the clipboard, so keep it in memory.
if (!navigator.clipboard) Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => undefined } });
else navigator.clipboard.writeText = async () => undefined;

const fixture = buildBrokersFixture({ role, status, fail: params.get('fail') ?? '', many: params.get('many') === '1', requests: params.get('requests') === '1' });
// ?records=1: this person also records instalment payments.
if (params.get('records') === '1') Object.assign(fixture.access.workspaces[0]!.permissions, { 'collections.record': 'all' });
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return fixture.access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The design preview has no ${name}.`);
});
useAccessStore.setState({ me: fixture.access, status: 'ready', error: '', load: async () => undefined } as never);
useAppStore.setState({
  initialized: true,
  currentUserId: ME,
  authUid: ME,
  users: [{ id: ME, name_ar: 'يوسف · نموذج', name_en: 'Yousef · sample', profile_id: 'sample', is_active: true }],
  profiles: [{ id: 'sample', name: 'Sample', is_admin: false, permissions: {} }],
  previewProfileId: null,
  language,
} as never);

const files = { upload: async (file: File) => `sample-${file.name}`, open: async () => undefined };

function Preview() {
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  const who = role === 'manager' ? (lang === 'ar' ? 'مدير المبيعات' : 'sales manager') : (lang === 'ar' ? 'موظف مبيعات' : 'sales agent');
  return (
    <BrokersApiContext.Provider value={fixture.brokersApi}>
      <ReviewApiContext.Provider value={fixture.reviewApi}>
        <DealsApiContext.Provider value={fixture.dealsApi}>
          <DealMoneyApiContext.Provider value={fixture.moneyApi}>
          <ReservationRequestsApiContext.Provider value={fixture.requestsApi}>
            <ReservationGateActionsContext.Provider value={fixture.gates}>
              <CollectionsApiContext.Provider value={fixture.collectionsApi}>
                <BrowserRouter basename={BASE}>
                  <div className={`design-brokers design-brokers--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(lang)} lang={lang} data-role={role} data-status={status}>
                    <p className="design-brokers__note">
                      {lang === 'ar' ? `معاينة محلية · بيانات نموذجية · ${who} · لا اتصال بالشبكة` : `Local preview · sample data · ${who} · no network`}
                    </p>
                    <PreviewMenuFrame className="design-brokers__main" workspace>
                      {screen === 'brokers' && <BrokersPage />}
                      {screen === 'commissions' && <CommissionsPage />}
                      {screen === 'deals' && <DealsPage files={files} />}
                    </PreviewMenuFrame>
                  </div>
                </BrowserRouter>
              </CollectionsApiContext.Provider>
            </ReservationGateActionsContext.Provider>
          </ReservationRequestsApiContext.Provider>
          </DealMoneyApiContext.Provider>
        </DealsApiContext.Provider>
      </ReviewApiContext.Provider>
    </BrokersApiContext.Provider>
  );
}

// The deal record's unit strip reads a stand-in (no network): a reserved unit, as the sample deals are.
const unitParts = unitPartsStandIn(language, 'reserved');
(window as unknown as { unitPartsViews: string[] }).unitPartsViews = unitParts.views;
createRoot(document.getElementById('root')!).render(<React.StrictMode><UnitPartsApiContext.Provider value={unitParts}><Preview /></UnitPartsApiContext.Provider></React.StrictMode>);
