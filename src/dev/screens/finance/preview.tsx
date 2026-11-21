import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import {FinanceFileViewContext} from '@/pages/Finance/FilePreview';
import { FinApiContext,type CostCode } from '@/lib/finance/api';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import PayeesPage from '@/pages/Finance/PayeesPage';
import {payeesAccess,payeesApi} from './payeesFixture';
import ExportsPage from '@/pages/Finance/ExportsPage';
import {exportsAccess,exportsApi} from './exportsFixture';
import CostsPage from '@/pages/Finance/CostsPage';
import {costsAccess,costsApi} from './costsFixture';
import TodayPage from '@/pages/Finance/TodayPage';
import { homeAccess, homeApi } from './homeFixture';
import ControlsPage from '@/pages/Finance/ControlsPage';
import type { FinanceSettings } from '@/lib/finance/api';
import BillsPage from '@/pages/Finance/BillsPage';
import PaymentsPage from '@/pages/Finance/PaymentsPage';
import { useAppStore } from '@/stores/appStore';
import { ME, buildFinanceFixture, type FinanceRole, type FinanceStatus } from './fixture';
import '@/brand.css';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
// The look the two sections have inside the Finance workspace (FinanceWorkspace imports the same two files).
import '@/pages/Sales/sales.css';
import '@/pages/Sales/salesNav.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('The Finance design-standard preview is development-only.');

/*
 * The real Finance «الفواتير» (BillsPage) and «المدفوعات» (PaymentsPage) sections on labelled sample data.
 *   ?screen=bills|payments                  which section (bills by default)
 *   ?status=loading|empty|failed|no-access  the other states (S1–S4)
 *   ?role=manager|ap|treasury               what the database lets the person do (manager by default)
 *   ?procurement=off                        Procurement switched off (manual bills)
 *   ?refuse=1                               every write is refused with the database's words
 *   ?fail=inbox                             only the inbox call fails
 *   ?many=1                                 the bills call returns the server's full 200 rows
 *   ?lang=en                                English
 *   ?bill=<id>, ?register=1                 the bill page and the register form, as the sections use them
 *   ?bills=off                              the person may not open Bills (its page grant is off)
 * Nothing reaches Supabase or any network: every request outside this dev server's module files is refused.
 * Each call is kept in window.__financePreviewCalls for the rendered check.
 */
const params = new URLSearchParams(window.location.search);
const screen = params.get('screen') === 'payees' ? 'payees' : params.get('screen') === 'exports' ? 'exports' : params.get('screen') === 'costs' ? 'costs' : params.get('screen') === 'today' ? 'today' : params.get('screen') === 'controls' ? 'controls' : params.get('screen') === 'payments' ? 'payments' : 'bills';
const status = (['loading', 'empty', 'failed', 'no-access'] as const).find((s) => s === params.get('status')) ?? 'ready' as FinanceStatus;
const role = (['manager', 'ap', 'treasury'] as const).find((r) => r === params.get('role')) ?? 'manager' as FinanceRole;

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

const calls: Array<{ name: string; args: unknown[] }> = [];
(window as unknown as { __financePreviewCalls: typeof calls }).__financePreviewCalls = calls;
const { api: originalApi } = buildFinanceFixture({ role, status, paymentCase:params.get('payment-case')??'', correctionCase:params.get('correction-case')??'', procurementLive: params.get('procurement') !== 'off', refuseWrites: params.get('refuse') === '1', manyBills: params.get('many') === '1', failInbox: params.get('fail') === 'inbox', calls });

const api = screen === 'payees' ? payeesApi(originalApi,{role,status,procurementOn:params.get('procurement')!=='off',fail:params.get('fail')??'',partyChanged:params.get('party-changed')==='1'}) : screen === 'exports' ? exportsApi(originalApi,{role,status,fail:params.get('fail')??''}) : screen === 'costs' ? costsApi(originalApi,{role,status,fail:params.get('fail')??'',own:params.get('own')==='1',newDraft:params.get('new')==='1'}) : screen === 'today' ? homeApi(originalApi, { role, status, limitZero: params.get('limit') === 'zero', off: params.get('finance') === 'off' }) : originalApi;

if(screen==='bills'||screen==='payments'){
 const upload=api.upload;let holdUpload=false;const gates:Array<()=>void>=[];Object.assign(window,{financeHoldUpload:()=>{holdUpload=true;},financeReleaseUpload:()=>{holdUpload=false;gates.splice(0).forEach(release=>release());}});api.upload=async file=>{if(holdUpload)await new Promise<void>(resolve=>gates.push(resolve));return upload(file);};
}

// The person's Finance grants, which open the sections' pages: Bills opens unless ?bills=off (UI-SI-14's link from
// empty Payments). What each screen lets them do still comes from the database's own answers (fixture.ts).
const financeKeys = [...(screen === 'controls' ? ['finance.settings','finance.limits.manage','finance.cost_codes.manage','finance.history.view'] : []),'finance.payments.request', 'finance.payments.approve', 'finance.payments.record', ...(params.get('bills') === 'off' ? [] : ['finance.bills.view']),...(role!=='treasury'?['finance.bills.register','finance.bills.resolve']:[]),...(role==='manager'?['finance.bills.approve','finance.payees.bank']:[])];
const originalAccess = { user_id: ME, is_owner: false, kinds: [], model_grants: [],
  workspaces: [{ id: 'sample-finance', kind: 'finance', name_en: 'Finance', name_ar: 'المالية', member: true, can_configure: false,
    permissions: Object.fromEntries(financeKeys.map((key) => [key, 'all'])) }] };
const access = screen === 'payees' ? payeesAccess(originalAccess as never,role,status) : screen === 'exports' ? exportsAccess(originalAccess as never,role,status) : screen === 'costs' ? costsAccess(originalAccess as never,role,status) : screen === 'today' ? homeAccess(originalAccess as never, role, status) : originalAccess;
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return access as never;
  if (name === 'app_modules_me') return [];
  throw new Error(`The Finance preview has no ${name}.`);
});
useAccessStore.setState({ me: access as never, status: 'ready', error: '' });
useAppStore.setState({
  initialized: true, currentUserId: ME, authUid: ME, language: params.get('lang') === 'en' ? 'en' : 'ar',
  users: [{ id: ME, name_ar: 'مستخدم تجريبي', name_en: 'Sample user', profile_id: 'sample-profile', is_active: true }],
  profiles: [{ id: 'sample-profile', name: 'Sample', is_admin: false, permissions: {},
    page_access: { finance_bills: params.get('bills') !== 'off', finance_payments: true } }],
  previewProfileId: null,
} as never);

// Local-only control edits update synthetic state; no actual finance data or export bytes are produced.
if (screen === 'controls') {
  const read = api.settings, save = api.saveSettings, switchFinance=api.switchFinance;
  const initialSettings=async()=>{const value=await read();return params.has('roles-many')?{...value,roles:[...value.roles,...Array.from({length:7},(_,i)=>({key:`sample_role_${i+2}`,name_ar:`مفوض مالي ${i+2}`,name_en:`Finance approver ${i+2}`,approves:true}))]}:value;};
  let current: FinanceSettings | null = null, wrote = false, refusedWrite = false, refusedRead = false;
  api.settings = async () => { if (wrote && ['ack-read','switch-ack-read'].includes(params.get('fail')??'') && !refusedRead) { refusedRead = true; throw new Error('SIMULATED private refresh refusal'); } const value=current??await initialSettings();return params.has('layout-many')&&!current?{...value,export_layout:{...value.export_layout,columns:value.export_layout.columns.length===1?[...value.export_layout.columns,{key:'total',header:'Total'}]:value.export_layout.columns}}:value; };
  let releaseSave:(()=>void)|null=null,holdSave=false;
  Object.assign(window,{financeControlsHoldSave:()=>{holdSave=true;},financeControlsReleaseSave:()=>{holdSave=false;releaseSave?.();releaseSave=null;}});
  api.saveSettings = async (payload) => {
    if(holdSave)await new Promise<void>(resolve=>{releaseSave=resolve;});
    if (params.get('fail') === 'first-save' && !refusedWrite) { refusedWrite = true; calls.push({ name: 'saveSettings', args: [payload] }); throw new Error('amount_invalid: SIMULATED private settings refusal'); }
    await save(payload);
    const original = current ?? await initialSettings();
    current = { ...original, ...payload, export_layout: payload.export_layout ? { ...payload.export_layout, version: original.export_layout.version + 1 } : original.export_layout };
    wrote = true; if(params.get('fail')==='lost-conflict'&&!refusedWrite){refusedWrite=true;current={...current,price_tolerance:'77.00'};throw new Error('SIMULATED private lost response followed by colleague edit');}if(params.get('fail')==='lost-save'&&!refusedWrite){refusedWrite=true;throw new Error('SIMULATED private lost response');}return current;
  };
  api.switchFinance=async(on,reason)=>{if(params.get('refuse')==='1'||params.get('fail')==='first-switch'&&!refusedWrite){refusedWrite=true;calls.push({name:'switchFinance',args:[on,reason]});throw new Error('permission_required: SIMULATED private settings refusal');}const result=await switchFinance(on,reason);current={...(current??await initialSettings()),enabled:on};wrote=true;if(params.get('fail')==='lost-switch'&&!refusedWrite){refusedWrite=true;throw new Error('SIMULATED private switch result lost');}return result;};
  const baseCodes=api.costCodes;let codeRows:CostCode[]|null=null,codeFailed=false,codeReadAck=false;const codeKeys=new Map<string,string>();const catalog=async()=>codeRows??(codeRows=structuredClone((await baseCodes(true)).codes));
  api.costCodes=async retired=>{const rows=await catalog();calls.push({name:'costCodes',args:[retired]});if(codeReadAck){codeReadAck=false;throw new Error('SIMULATED private catalog refresh');}return {codes:structuredClone(retired?rows:rows.filter(row=>row.status==='active')),can:{manage:true}};};
  api.saveCostCode=async(id,version,fields,key)=>{calls.push({name:'saveCostCode',args:[id,version,fields,key]});await new Promise(resolve=>setTimeout(resolve,110));const rows=await catalog();if(params.get('fail')==='code-first'&&!codeFailed){codeFailed=true;throw new Error('name_required: synthetic refusal');}let row:CostCode;let repeated=false;if(!id){const oldKey=key?codeKeys.get(key):null;if(oldKey){row=rows.find(row=>row.id===oldKey)!;repeated=true;}else{const code=String(fields.code??'').trim().toUpperCase(),name_ar=String(fields.name_ar??'').trim(),name_en=String(fields.name_en??'').trim();if(!/^[A-Z0-9][A-Z0-9._-]{0,29}$/.test(code))throw new Error('code_invalid: synthetic');if(!name_ar&&!name_en)throw new Error('name_required: synthetic');if(rows.some(row=>row.code===code))throw new Error('code_exists: synthetic');row={id:`sample-cost-code-${rows.length}`,code,name_ar:name_ar||null,name_en:name_en||null,status:'active',version:1};rows.push(row);if(key)codeKeys.set(key,row.id);}}else{row=rows.find(row=>row.id===id)!;if(params.get('fail')==='code-conflict'&&!codeFailed){codeFailed=true;row.version=(row.version??1)+1;row.name_en='Colleague catalog title';throw new Error('stale_version: synthetic');}if(row.version!==version)throw new Error('stale_version: synthetic');if(fields.status==='retired'&&!String(fields.retire_reason??'').trim())throw new Error('reason_required: synthetic');row.status=fields.status as CostCode['status'];row.retire_reason=row.status==='retired'?String(fields.retire_reason):null;row.version=(row.version??1)+1;}
  if(params.get('fail')==='code-ack-read'&&!codeFailed){codeFailed=true;codeReadAck=true;}if(['lost-code-create','lost-code-change'].includes(params.get('fail')??'')&&!codeFailed){codeFailed=true;throw new Error('SIMULATED private cost code result lost');}return {...row,repeated};};
  Object.assign(window,{financeControlsRevoke:()=>useAccessStore.setState({me:{...access,workspaces:access.workspaces.map(workspace=>({...workspace,permissions:{}}))} as never}), financeControlsSwitchActor:()=>useAppStore.setState({currentUserId:'TEST-other-actor',authUid:'TEST-other-actor'})});
}

function Preview() {
  const language = useAppStore((s) => s.language) === 'en' ? 'en' : 'ar';
  const isAr = language === 'ar';
  React.useEffect(()=>{document.documentElement.lang=language;document.documentElement.dir=isAr?'rtl':'ltr';},[language,isAr]);
  return <div className="finance-preview" dir={isAr ? 'rtl' : 'ltr'}>
    <p className="finance-preview__note">{isAr ? 'معاينة على بيانات تجريبية · لا اتصال بالخادم' : 'Preview on sample data · no server'}</p>
    <main className="finance-preview__main"><div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
      <FinApiContext.Provider value={api}><FinanceFileViewContext.Provider value={async id=>{calls.push({name:'viewFile',args:[id]});if(params.get('file')==='failed')throw new Error('SIMULATED private view failure');return {url:'data:image/svg+xml;base64,'+btoa('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="white"/><text x="40" y="180" fill="black" font-size="30">SYNTHETIC Finance evidence</text></svg>'),mime_type:'image/svg+xml',original_name:'SYNTHETIC Finance evidence.svg'};}}>
        <BrowserRouter>
          <Routes>
            {screen === 'today' && <Route path="/finance/bills" element={<BillsPage />} />}
            {screen === 'today' && <Route path="/finance/payments" element={<PaymentsPage />} />}
            <Route path="*" element={screen === 'payees' ? <PayeesPage /> : screen === 'exports' ? <ExportsPage /> : screen === 'costs' ? <CostsPage /> : screen === 'today' ? <TodayPage /> : screen === 'controls' ? <ControlsPage /> : screen === 'payments' ? <PaymentsPage /> : <BillsPage />} />
          </Routes>
        </BrowserRouter>
      </FinanceFileViewContext.Provider></FinApiContext.Provider>
    </div></main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
