import PortalPage from '@/pages/PropertyManagement/PortalPage';
import {PmPortalFilesContext} from '@/pages/PropertyManagement/pmPortalDesign';
import {portalFixture} from './portalFixture';
import ImportPage from '@/pages/PropertyManagement/ImportPage';
import {PmImportContext} from '@/pages/PropertyManagement/pmImportDesign';
import {importFixture} from './importFixture';
import EjarPage from '@/pages/PropertyManagement/EjarPage';
import {ejarFixture} from './ejarFixture';
import {EJAR_SEND_STATES, EjarSendPreview, type EjarSendState} from './ejarSendFixture';
import TodayPage from '@/pages/PropertyManagement/TodayPage';
import {todayFixture} from './todayFixture';
import MaintenancePage from '@/pages/PropertyManagement/MaintenancePage';
import {maintenanceFixture} from './maintenanceFixture';
import FinancePage from '@/pages/PropertyManagement/FinancePage';
import {financeFixture} from './financeFixture';
import {ownerMoneyFixture} from './ownerMoneyFixture';
import PapersPage from '@/pages/PropertyManagement/PapersPage';
import {PmPapersContext} from '@/pages/PropertyManagement/papersDesign';
import {papersFixture} from './papersFixture';
import RentPage from '@/pages/PropertyManagement/RentPage';
import {rentFixture} from './rentFixture';
import LeasingPage from '@/pages/PropertyManagement/LeasingPage';
import {leasingFixture} from './leasingFixture';
import {LeaseRecord} from '@/pages/PropertyManagement/LeaseRecord';
import {leaseFixture} from './leaseFixture';
import {Button} from '@/components/ui/standard/Button';
import InspectionPanel from '@/pages/PropertyManagement/InspectionPanel';
import {inspectionFixture} from './inspectionFixture';
import PeoplePage from '@/pages/PropertyManagement/PeoplePage';
import {peopleFixture} from './peopleFixture';
import AgreementsPage from '@/pages/PropertyManagement/AgreementsPage';
import {agreementFixture} from './agreementFixture';
import {contractRequestFixture} from './contractRequestFixture';
import SettingsPage from '@/pages/PropertyManagement/SettingsPage';
import {TaskPageBoundary} from '@/components/ui/standard/TaskPageHost';
import {settingsFixture} from './settingsFixture';
import {PropertyAuthority} from '@/pages/PropertyManagement/designScope';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { installAccessPreviewRpc } from '@/lib/access/client';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import { useAccessStore } from '@/lib/access/useAccess';
import { PmApiContext } from '@/lib/propertyManagement/api';
import { UnitPartsApiContext } from '@/lib/units/unitParts';
import { unitPartsFixture } from './unitPartsFixture';
import PropertiesPage from '@/pages/PropertyManagement/PropertiesPage';
import { useAppStore } from '@/stores/appStore';
import { ME, buildPropertyApi, type PropertyStatus } from './fixture';
import { buildingsFixture } from './buildingsFixture';
import { AppShellFrame } from './appShell';
import { BuildingsApiContext } from '@/pages/PropertyManagement/properties/buildingsApi';
import { EjarApiContext, ejarApi, type EjarApi, type RecordPaper } from '@/lib/propertyManagement/ejar';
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
 *   ?first=units                             without the buildings-first keys (the units list only, as before)
 *   ?building=b1|none / ?edit=building|unit   a building's page and the edit forms
 *   ?money=permission|rent_off / ?stale=1    amounts hidden with that reason; an edit that meets someone else's change
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused.
 */
const BASE = '/design-standard-property-preview.html';
const params = new URLSearchParams(window.location.search);
const statuses: PropertyStatus[] = ['loading', 'empty', 'failed', 'no-access'];
const status: PropertyStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
/** ?frame=app: the room the app's side menu and workspace margins leave at this width (UI-SI-12). */
const appFrame = params.get('frame') === 'app';
/** ?frame=shell: inside the app's real side menu, top bar and section bar (?menu=closed folds the side menu to icons). */
const shellFrame = params.get('frame') === 'shell';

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

const { api:baseApi, asked, units:liveUnits, buildings:liveBuildings, edits:liveEdits } = buildPropertyApi({
  status, access: params.get('access') === 'view' ? 'view' : 'manage', saveFails: params.get('save') === 'fail', manyBuildings: params.get('buildings') === 'many',
  twinUnits: params.get('units') === 'twins',
});
// Buildings first (prototype 2): ?first=units shows the screen as someone without the buildings keys sees it;
// ?money=permission|rent_off hides amounts with that reason; ?stale=1 makes each edit meet someone else's change once.
// Buildings first (pm-buildings) is opt-in here so the older units-list checks in property.mjs keep their screen.
const buildingsFirst = params.get('first') === 'buildings';
const buildingsDepth = buildingsFixture({ status, units: liveUnits, buildings: liveBuildings, edits: liveEdits, access: params.get('access') === 'view' ? 'view' : 'manage',
  money: params.get('money') === 'permission' ? 'permission' : params.get('money') === 'rent_off' ? 'rent_off' : 'all', stale: params.get('stale') === '1', saveFails: params.get('save') === 'fail',
  agreements: params.get('agreements') === 'missing' ? 'missing' : params.get('agreements') !== 'off', full: params.get('rows') === 'full', tenancy: params.get('tenancy') !== 'off' });
Object.assign(window, { propertyBuildingsCalls: buildingsDepth.calls });
// The papers on a building or unit (RecordPapers, app_pm_record_papers), in memory so the page makes no database call.
const recordPapers: Record<string, RecordPaper[]> = {
  'building:b1': [{ id: 'link-b1', file_id: 'file-plan', name: 'مخطط المبنى.pdf', mime_type: 'application/pdf', role: null, added_at: '2026-11-20T09:00:00+03:00', added_by: { id: 'me', name: 'مدير الأملاك' } }],
};
const recordPapersApi: EjarApi = { ...ejarApi, papers: async (entity, id) => ({ papers: [...(recordPapers[`${entity}:${id}`] ?? [])], can: { attach: params.get('access') !== 'view' } }) };
const BUILDINGS_KEYS = buildingsFirst ? ['pm.properties.buildings_view', 'pm.properties.tenancy_view', 'pm.properties.collection_view', 'pm.properties.repairs_view', 'pm.properties.files_view', 'pm.rent.view',
  ...(params.get('access') === 'view' ? [] : ['pm.properties.building_edit', 'pm.properties.unit_edit', 'pm.properties.manage', 'pm.leasing.create_lease',
    // «مبنى جديد»'s parts (BuildingSetup); ?approve=off leaves the agreement a draft.
    'pm.ownership.manage', 'pm.parties.identity', 'pm.agreements.manage', 'pm.properties.asking_rent_manage', ...(params.get('approve') === 'off' ? [] : ['pm.agreements.approve'])])] : [];
const paperDepth=papersFixture({status,fail:params.get('fail')??''});
Object.assign(window,{propertyPapersCalls:paperDepth.calls,propertyPapersControls:paperDepth.controls});
const maintenanceDepth=maintenanceFixture(baseApi,{status:params.get('status')??'ready',access:params.get('access')??'manage',fail:params.get('fail')??'',history:params.get('history')!=='denied',scenario:params.get('case')??'new'});Object.assign(window,{propertyMaintenanceCalls:maintenanceDepth.calls,propertyMaintenanceControls:maintenanceDepth.controls});
const portalRole=['owner','tenant','contractor','all'].includes(params.get('role')??'')?params.get('role')!:'owner';
const portalDepth=portalFixture(baseApi,{status:params.get('status')??'ready',role:portalRole,fail:params.get('fail')??'',money:params.get('money')!=='off'});Object.assign(window,{propertyPortalCalls:portalDepth.calls,propertyPortalControls:portalDepth.controls});
const importDepth=importFixture(baseApi,{status:params.get('status')??'ready',fail:params.get('fail')??'',scenario:params.get('case')??''});Object.assign(window,{propertyImportCalls:importDepth.calls,propertyImportControls:importDepth.controls});
const ejarDepth=ejarFixture(baseApi,{status:params.get('status')??'ready',access:params.get('access')??'manage',fail:params.get('fail')??'',scenario:params.get('case')??'requested'});Object.assign(window,{propertyEjarCalls:ejarDepth.calls,propertyEjarControls:ejarDepth.controls});
const todayMoney=['assignee','finance-assignee'].includes(params.get('access')??'')?'hidden':params.get('money')??'all';
const todayDepth=todayFixture(maintenanceDepth.api,{status:params.get('status')??'ready',money:todayMoney});Object.assign(window,{propertyTodayCalls:todayDepth.calls,propertyTodayControls:todayDepth.controls});
const financeDepth=financeFixture(baseApi,{status:params.get('status')??'ready',view:params.get('access')==='view',fail:params.get('fail')??'',history:params.get('history')!=='denied'});
Object.assign(window,{propertyFinanceCalls:financeDepth.calls,propertyFinanceControls:financeDepth.controls});
const ownerMoneyDepth=ownerMoneyFixture(financeDepth.api,{status:params.get('status')??'ready',view:params.get('access')==='view',fail:params.get('fail')??'',approver:params.get('approver')!=='no',none:params.get('statements')==='none',stored:financeDepth.controls.stored});Object.assign(window,{propertyOwnerMoneyCalls:ownerMoneyDepth.calls,propertyOwnerMoneyControls:ownerMoneyDepth.controls});
const requestsOn=params.get('requests')==='on',requestDepth=contractRequestFixture({status:params.get('status')??'ready',view:params.get('access')==='view',fail:params.get('fail')??'',approve:params.get('approve')!=='no',negotiate:params.get('negotiate')!=='no',base:baseApi});
Object.assign(window,{propertyContractRequestCalls:requestDepth.calls,propertyContractRequestControls:requestDepth.controls});
const depth=settingsFixture(baseApi,{status,view:params.get('access')==='view',fail:params.get('fail')??''}),agreementDepth=agreementFixture(baseApi,{status,view:params.get('access')==='view',fail:params.get('fail')??''}),peopleDepth=peopleFixture(baseApi,{status,view:params.get('access')==='view',fail:params.get('fail')??'',identity:params.get('identity')!=='masked',members:params.get('members')!=='denied',history:params.get('history')!=='denied'}),inspectionDepth=inspectionFixture(baseApi,{status:params.get('status')??'ready',view:params.get('access')==='view',fail:params.get('fail')??'',kind:params.get('kind')??'move_out'}),leaseDepth=leaseFixture(baseApi,{status,view:params.get('access')==='view',fail:params.get('fail')??'',history:params.get('history')!=='denied',leaseStatus:params.get('lease-status')??'draft'}),leasingDepth=leasingFixture(baseApi,{status,view:params.get('access')==='view',fail:params.get('fail')??'',history:params.get('history')!=='denied'}),rentDepth=rentFixture(baseApi,{status:params.get('status')??'ready',view:params.get('access')==='view',fail:params.get('fail')??'',history:params.get('history')!=='denied',refunds:params.get('refunds')==='1',feeRead:params.get('fee-read')??''}),api=params.get('screen')==='portal'?portalDepth.api:params.get('screen')==='imports'?importDepth.api:params.get('screen')==='ejar'?ejarDepth.api:params.get('screen')==='today'?(requestsOn?{...todayDepth.api,...requestDepth.api}:{...todayDepth.api,contractRequests:async()=>({requests:[],can:{}})}):params.get('screen')==='maintenance'?maintenanceDepth.api:params.get('screen')==='finance'?ownerMoneyDepth.api:params.get('screen')==='rent'?rentDepth.api:params.get('screen')==='leasing'?leasingDepth.api:params.get('screen')==='lease'?leaseDepth.api:params.get('screen')==='inspection'?inspectionDepth.api:params.get('screen')==='settings'?depth.api:params.get('screen')==='agreements'?(requestsOn?{...agreementDepth.api,...requestDepth.api}:agreementDepth.api):params.get('screen')==='people'?peopleDepth.api:baseApi;Object.assign(window,{propertyDepthCalls:depth.calls,propertyDepthHoldRead:depth.controls.holdRead,propertyDepthReleaseRead:depth.controls.releaseRead,propertyDepthDenyChange:depth.controls.denyChange,propertyDepthBumpMoney:depth.controls.bumpMoney,propertyDepthBumpTemplate:depth.controls.bumpTemplate});
Object.assign(window,{propertyAgreementCalls:agreementDepth.calls,propertyAgreementBump:agreementDepth.controls.bump,propertyAgreementDeny:agreementDepth.controls.deny,propertyAgreementRestoreHandoff:agreementDepth.controls.restoreHandoff,propertyAgreementHoldUpload:agreementDepth.controls.holdUpload,propertyAgreementReleaseUpload:agreementDepth.controls.releaseUpload});
Object.assign(window,{propertyLeasingCalls:leasingDepth.calls,propertyLeasingControls:leasingDepth.controls});
Object.assign(window,{propertyRentCalls:rentDepth.calls,propertyRentControls:rentDepth.controls});
Object.assign(window,{propertyLeaseCalls:leaseDepth.calls,propertyLeaseControls:leaseDepth.controls});
Object.assign(window,{propertyInspectionCalls:inspectionDepth.calls,propertyInspectionControls:inspectionDepth.controls});
Object.assign(window,{propertyPeopleCalls:peopleDepth.calls,propertyPeopleControls:peopleDepth.controls});
// The person may open Leasing, Maintenance and Agreements, so a blocked step links to where it is cleared.
const DEFAULT_SECTION_KEYS = [...(params.get('access')==='view'?[]:['pm.rent.record','pm.rent.verify','pm.finance.manage','pm.finance.settle']),'pm.rent.view','pm.papers.view','pm.finance.view','pm.parties.view','pm.parties.manage','pm.history.view','workspace.members.manage','pm.properties.view', 'pm.leasing.view', 'pm.maintenance.view', 'pm.agreements.view',...(params.get('quickadd')==='on'?['pm.properties.manage']:[]),...(params.get('requests')==='on'&&params.get('access')!=='view'?['pm.requests.view','pm.requests.manage','pm.agreements.approve']:params.get('requests')==='on'?['pm.requests.view']:[])];
const maintenanceAccess=params.get('access')??'manage';
const MAINTENANCE_KEYS=[...(maintenanceAccess==='assignee'?['pm.today.view']:maintenanceAccess==='finance-assignee'?['pm.today.view','pm.finance.manage']:maintenanceAccess==='view'?['pm.maintenance.view']:maintenanceAccess==='money-view'?['pm.maintenance.view','pm.finance.view']:maintenanceAccess==='finance-only'?['pm.maintenance.view','pm.finance.manage']:['pm.today.view','pm.maintenance.view','pm.maintenance.manage','pm.maintenance.approve','pm.repairs.route','pm.warranty.manage','pm.finance.view','pm.finance.manage','pm.properties.view','pm.properties.buildings_view']),...(params.get('history')==='denied'?[]:['pm.history.view'])];
const SECTION_KEYS=params.get('screen')==='portal'?(portalRole==='all'?['owner','tenant','contractor']:[portalRole]).map(role=>'pm.portal.'+role):params.get('screen')==='imports'?['pm.import']:params.get('screen')==='ejar'?['pm.leasing.view',...(params.get('access')==='view'||params.get('access')==='settings-only'?[]:['pm.ejar.record']),...(params.get('access')==='view'||params.get('access')==='record-only'?[]:['pm.settings'])]:params.get('screen')==='today'?[...MAINTENANCE_KEYS.filter(key=>!['pm.finance.view','pm.rent.view'].includes(key)),...(['all','finance'].includes(todayMoney)?['pm.finance.view']:[]),...(['all','rent'].includes(todayMoney)?['pm.rent.view']:[])]:params.get('screen')==='maintenance'?MAINTENANCE_KEYS:params.get('screen')==='settings'?[...DEFAULT_SECTION_KEYS,'pm.settings']:params.get('screen')?DEFAULT_SECTION_KEYS:[...new Set([...DEFAULT_SECTION_KEYS,...BUILDINGS_KEYS])];
const access = {
  user_id: ME.id, is_owner: false, kinds: [], model_grants: [],
  workspaces: [{ id: 'sample-pm', kind: 'property', name_en: 'Property management', name_ar: 'إدارة الأملاك', member: true, can_configure: false,
    permissions: Object.fromEntries(SECTION_KEYS.map((k) => [k, (params.get('screen')==='today'&&k==='pm.today.view'&&params.get('scope')==='own'?'own':'all') as GrantScope])) }],
} as MyAccess;
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The properties preview has no ${name}.`);
});
useAccessStore.setState({ me: access, status: 'ready', error: '' });
useAppStore.setState({ language, initialized: true, currentUserId: ME.id, authUid:ME.id,
  users: [{ id: ME.id, name_ar: ME.name, name_en: ME.name_en, profile_id: 'sample', is_active: true }],
  profiles: [{ id: 'sample', name: 'Sample', is_admin:params.get('screen')==='today'&&params.get('administrator')==='yes', permissions: {} }] } as never);
(window as typeof window & { propertyPreview?: unknown }).propertyPreview = { asked };

function InspectionPreview(){const [shown,setShown]=React.useState(true);return shown?<InspectionPanel id="inspection-1" onDone={()=>setShown(false)}/>:<Button tone="main" onClick={()=>setShown(true)}>{language==='ar'?'إعادة فتح الفحص':'Reopen inspection'}</Button>;}

function PreviewTaskBoundary({children}:{children:React.ReactNode}){return params.get('screen')==='portal'||shellFrame?<>{children}</>:<TaskPageBoundary>{children}</TaskPageBoundary>;}

/** The same preview in the other language: every other parameter (screen, list state, open record) is kept. */
function otherLanguageHref(lang: 'ar' | 'en') {
  const next = new URLSearchParams(window.location.search);
  if (lang === 'ar') next.set('lang', 'en'); else next.delete('lang');
  const query = next.toString();
  return window.location.pathname + (query ? '?' + query : '') + window.location.hash;
}

/** The note, the page's padding and the screen; inside the app's own frame the frame brings its own padding and no note shows. */
function PreviewPage({ narrow, lang, children }: { narrow: boolean; lang: 'ar' | 'en'; children: React.ReactNode }) {
  if (shellFrame) return <AppShellFrame screen={params.get('screen') ?? 'properties'} language={lang}>{children}</AppShellFrame>;
  return (
    <div className={`property-preview property-preview--${narrow ? 'phone' : 'computer'}${appFrame ? ' property-preview--app' : ''}`} dir={standardDirection(lang)} lang={lang} data-status={status}>
      <p className="property-preview__note">
        {lang === 'ar' ? 'معاينة محلية · بيانات تجريبية · لا اتصال بالشبكة' : 'Local preview · sample data · no network'}
        {' · '}
        {/* A real link (works without script); the list state written since the page loaded is read again at the click. */}
        <a href={otherLanguageHref(lang)} lang={lang === 'ar' ? 'en' : 'ar'} onClick={(event) => { event.currentTarget.href = otherLanguageHref(lang); }}>{lang === 'ar' ? 'English' : 'العربية'}</a>
      </p>
      <main className="property-preview__main">{children}</main>
    </div>
  );
}

const unitParts = unitPartsFixture(baseApi);

function Preview() {
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <BrowserRouter basename={BASE}>
      <PreviewPage narrow={narrow} lang={lang}>
          <PmPapersContext.Provider value={paperDepth.api}><EjarApiContext.Provider value={recordPapersApi}><BuildingsApiContext.Provider value={buildingsDepth.api}><PmApiContext.Provider value={api}><UnitPartsApiContext.Provider value={unitParts}><PropertyAuthority><PreviewTaskBoundary>
            <Routes>
              <Route path="*" element={params.get('screen')==='ejar-send'?<EjarSendPreview state={(EJAR_SEND_STATES as readonly string[]).includes(params.get('send')??'')?params.get('send') as EjarSendState:'none'} ar={lang==='ar'}/>:params.get('screen')==='portal'?<PmPortalFilesContext.Provider value={portalDepth.signer}><PortalPage/></PmPortalFilesContext.Provider>:params.get('screen')==='imports'?<PmImportContext.Provider value={importDepth.reader}><ImportPage/></PmImportContext.Provider>:params.get('screen')==='ejar'?<EjarPage/>:params.get('screen')==='today'?<TodayPage/>:params.get('screen')==='maintenance'?<MaintenancePage/>:params.get('screen')==='finance'?<FinancePage/>:params.get('screen')==='papers'?<PapersPage/>:params.get('screen')==='rent'?<RentPage/>:params.get('screen')==='leasing'?<LeasingPage/>:params.get('screen')==='lease'?<LeaseRecord id="lease-1" onClose={()=>undefined} onChanged={()=>undefined} onUnavailable={()=>undefined}/>:params.get('screen')==='inspection'?<InspectionPreview/>:params.get('screen')==='settings'?<SettingsPage/>:params.get('screen')==='agreements'?<AgreementsPage/>:params.get('screen')==='people'?<PeoplePage/>:<PropertiesPage/>} />
            </Routes>
          </PreviewTaskBoundary></PropertyAuthority></UnitPartsApiContext.Provider></PmApiContext.Provider></BuildingsApiContext.Provider></EjarApiContext.Provider></PmPapersContext.Provider>
      </PreviewPage>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
