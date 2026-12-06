/**
 * The eight places of Property management (owner decision 2026-12-06; docs/property-management.md «Places»).
 *
 * Agreements, Ejar, Papers and Import left the bar. What they held now lives on the records and places that own it:
 * - an agreement, a new agreement, a contract request and a new contract request open here, over whichever place the
 *   person is on, keyed by the URL extras the Agreements section already used (`pm-agreements-x-record`, `-request`,
 *   `-requesting`) plus `pm-agreements-x-adding=new` (it was local state);
 * - a new portfolio import opens here (`pm-import-x-new=1`, the buildings list's «استيراد»);
 * - Ejar steps live in Leasing (its «إيجار» view handles `pm-ejar-x-record` itself); the past imports and, until every
 *   record kind shows its papers, the all-papers list live in Settings (each handles its own extras).
 *
 * Each record opens by the moved section's own page grant (pm_agreements, pm_imports), never the host place's, so access
 * is what it was. Close and Back follow the return address (lease/returnTo.ts, owner rule 14); without one they remove
 * the record's own extras and leave the place as it was. Old addresses redirect through `movedAddress`.
 */
import {useLocation,useNavigate} from 'react-router-dom';
import {useCanAccessPage} from '@/hooks/usePermission';
import {useHas} from '@/lib/access/useAccess';
import {AgreementEditor,type AgreementStart} from './AgreementEditor';
import {AgreementRecord} from './AgreementsPage';
import {ContractRequestEditor,ContractRequestRecord} from './ContractRequests';
import {PmImportNew} from './PmImportWorkspace';
import {useReturnClose} from './lease/returnTo';
import {usePmText} from './standardPm';
import {pmPendingDraftKeys} from './designScope';
import {notifyPlaceChange,withExtras} from './placeLinks';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {NoAccessState} from '@/components/ui/standard/States';

const BASE='/property-management';
/** The sections that left the bar on 6 Dec 2026. Their addresses redirect; their keys still decide what they held. */
export const MOVED_SECTIONS:readonly string[]=['agreements','ejar','papers','imports'];
/** The URL extras of the records this file opens over a place. */
export const PLACE_TASK_KEYS=['pm-agreements-x-record','pm-agreements-x-adding','pm-agreements-x-request','pm-agreements-x-requesting','pm-import-x-new'] as const;
const AGREEMENT_KEYS=['pm-agreements-x-record','pm-agreements-x-request','pm-agreements-x-requesting'] as const;

const carry=(from:URLSearchParams,into:URLSearchParams,names:readonly string[])=>{for(const name of names){const value=from.get(name);if(value)into.set(name,value);}return into;};
const at=(place:string,params:URLSearchParams,hash='')=>{const query=params.toString();return `${BASE}/${place}${query?'?'+query:''}${hash}`;};

/** Where a paper's own record is, from its deep-link key `entity:entity_id:file_id`; null when no record page shows it yet. */
export function paperRecordAddress(key:string):string|null{
 const [entity,id]=key.split(':');
 if(!entity||!id)return null;
 const q=encodeURIComponent(id);
 switch(entity){
  case 'unit':return `${BASE}/properties?unit=${q}`;
  case 'building':return `${BASE}/properties?building=${q}`;
  case 'lease':return `${BASE}/leasing?pm-leasing-view=leases&pm-leasing-x-record=${q}`;
  case 'party':return `${BASE}/people?pm-people-x-record=${q}`;
  case 'agreement':return `${BASE}/properties?pm-agreements-x-record=${q}`;
  default:return null;
 }
}

/**
 * The new address of an old section's address, or null when `section` is not a moved one. Record extras travel with it;
 * list state of a list that no longer exists does not. Pure, exported for tests.
 */
export function movedAddress(section:string,search:string,canOpen:(place:string)=>boolean=()=>true):string|null{
 const from=new URLSearchParams(search),keep=carry(from,new URLSearchParams(),['returnTo']);
 switch(section){
  case 'agreements':{
   // The list retired: its jobs are on Today, the building and the owner. A record still opens, over Properties.
   const record=AGREEMENT_KEYS.some(name=>from.get(name));
   return at(record?'properties':'today',carry(from,keep,AGREEMENT_KEYS));
  }
  case 'ejar':{
   if(from.get('pm-ejar-view')==='capabilities')return at('settings',keep,'#pm-ejar-supports');
   keep.set('pm-leasing-view','ejar');
   carry(from,keep,['pm-ejar-x-record']);
   // The old list kept its search as pm-ejar-operations-q (useListState('pm-ejar-operations')); pm-ejar-q is accepted too.
   const q=from.get('pm-ejar-operations-q')||from.get('pm-ejar-q');if(q)keep.set('pm-leasing-ejar-q',q);
   return at('leasing',keep);
  }
  case 'imports':return at('settings',carry(from,keep,['pm-import-x-record']),'#pm-imports');
  case 'papers':{
   const paper=from.get('pm-papers-x-paper');
   // The paper's record page when the person may open its place (the return address travels with it); otherwise, and
   // for kinds no record page shows yet, the all-papers list in Settings.
   const record=paper?paperRecordAddress(paper):null,place=record?.slice(BASE.length+1).split('?')[0];
   if(record&&place&&canOpen(place)){const back=keep.toString();return back?`${record}&${back}`:record;}
   // Until every record kind shows its papers, the all-papers list stays in Settings (coordinator, 2026-12-06).
   return at('settings',carry(from,keep,['pm-papers-x-paper','pm-papers-x-entity','pm-papers-q']),'#pm-papers');
  }
  default:return null;
 }
}

/** Only the extras a place task needs, for a redirect to the first place the person may open. */
export function placeTaskSearch(search:string):string{
 const params=carry(new URLSearchParams(search),new URLSearchParams(),[...PLACE_TASK_KEYS,'returnTo']),query=params.toString();
 return query?'?'+query:'';
}

/**
 * Today opens for the key of any of its cards (coordinator, 2026-12-06, the Q4 rule): its feed and money (pm.today.view),
 * «اتفاقيات بانتظار الاعتماد» (pm.agreements.view) or «طلبات التعاقد» (pm.requests.view). Each card checks its own key.
 * Property management itself still opens only for its route guard's keys (`property_management`, src/lib/access/pages.ts),
 * which do not include pm.requests.view: such a role reaches Today with another Property management key.
 */
export function useTodayPlace():boolean{
 const today=useCanAccessPage('pm_today'),agreements=useCanAccessPage('pm_agreements'),requests=useHas('property','pm.requests.view');
 return today||agreements||requests;
}

/**
 * Settings shows to anyone holding one of its cards' keys; each card shows by its own key (coordinator, 2026-12-06, Q4).
 * That grants nothing: these people had a section for this work before. As with Today, the workspace's route guard does
 * not include pm.ejar.office or pm.ejar.send, so those reach Settings with another Property management key.
 */
export function useSettingsPlace():boolean{
 const settings=useCanAccessPage('pm_settings'),imports=useCanAccessPage('pm_imports'),papers=useCanAccessPage('pm_papers');
 const office=useHas('property','pm.ejar.office'),send=useHas('property','pm.ejar.send');
 return settings||imports||papers||office||send;
}

/** A close that honours the return address; without one it removes `names` from the address and leaves the place. */
function useCloseExtras(names:readonly string[]):()=>void{
 const navigate=useNavigate(),location=useLocation();
 return useReturnClose(()=>navigate(withExtras(names,{}),{replace:true,state:location.state}));
}


/** A moved record the person may not open: the standard no-access state on its own task page, closing back (S4, rule 14). */
function Refused({title,onClose,children}:{title:string;onClose:()=>void;children:string}){return <TaskPage title={title} onClose={onClose}><NoAccessState message={children}/></TaskPage>;}

/**
 * The moved records over the current place. It draws nothing until access is known, and a link the person may not
 * open says which permission it needs instead of opening.
 */
export function PlaceTasks({waiting}:{waiting:boolean}){
 const location=useLocation(),params=new URLSearchParams(location.search);
 if(waiting)return null;
 const record=params.get('pm-agreements-x-record'),request=params.get('pm-agreements-x-request');
 if(params.get('pm-agreements-x-adding')==='new')return <NewAgreement/>;
 if(params.get('pm-agreements-x-requesting')==='new')return <NewContractRequest/>;
 if(record)return <AgreementTask key={record} id={record}/>;
 if(request)return <ContractRequestTask key={request} id={request}/>;
 if(params.get('pm-import-x-new'))return <ImportTask/>;
 return null;
}

function AgreementTask({id}:{id:string}){
 const {t}=usePmText(),allowed=useCanAccessPage('pm_agreements'),close=useCloseExtras(['pm-agreements-x-record']);
 if(!allowed)return <Refused title={t('اتفاقية الإدارة','Management agreement')} onClose={close}>{t('فتح الاتفاقية يحتاج صلاحية «عرض اتفاقيات الإدارة».','Opening the agreement needs the “See management agreements” permission.')}</Refused>;
 return <AgreementRecord id={id} onClose={close} onChanged={notifyPlaceChange} onUnavailable={notifyPlaceChange}/>;
}

function NewAgreement(){
 const {t}=usePmText(),navigate=useNavigate(),location=useLocation(),allowed=useCanAccessPage('pm_agreements'),manage=useHas('property','pm.agreements.manage'),close=useCloseExtras(['pm-agreements-x-adding']);
 if(!allowed)return <Refused title={t('اتفاقية إدارة جديدة','New management agreement')} onClose={close}>{t('إنشاء اتفاقية يحتاج صلاحية «عرض اتفاقيات الإدارة».','Creating an agreement needs the “See management agreements” permission.')}</Refused>;
 // The database decides each save; `manage` mirrors app_pm_agreements' can.manage (pm.agreements.manage).
 // Started from a building's owner row, a unit or an owner's page, the editor begins with that owner and those units.
 return <AgreementEditor start={(location.state as {agreementStart?:AgreementStart}|null)?.agreementStart} allowed={()=>manage||pmPendingDraftKeys('receipt:agreement-editor:create').length>0} onClose={close} onUnavailable={close}
  onSaved={id=>{notifyPlaceChange();navigate(withExtras(['pm-agreements-x-adding'],{'pm-agreements-x-record':id},true),{replace:true,state:location.state});}}/>;
}

function ContractRequestTask({id}:{id:string}){
 // A request opens for pm.requests.view (Today's «طلبات التعاقد», coordinator 2026-12-06) or for whoever could open it
 // inside the old Agreements section (pm_agreements, e.g. the responsible person from «جاهزية بدء الإدارة»); the
 // database's own read (pm_contract_request_visible) decides what is shown.
 const {t}=usePmText(),navigate=useNavigate(),location=useLocation(),requests=useHas('property','pm.requests.view'),agreements=useCanAccessPage('pm_agreements'),close=useCloseExtras(['pm-agreements-x-request']);
 if(!requests&&!agreements)return <Refused title={t('طلب التعاقد','Contract request')} onClose={close}>{t('فتح طلب التعاقد يحتاج صلاحية «عرض طلبات التعاقد» أو «عرض اتفاقيات الإدارة».','Opening the contract request needs the “See contract requests” or the “See management agreements” permission.')}</Refused>;
 return <ContractRequestRecord id={id} onClose={close} onChanged={notifyPlaceChange}
  onOpenAgreement={agreement=>navigate(withExtras(['pm-agreements-x-request'],{'pm-agreements-x-record':agreement},true),{replace:true,state:location.state})}/>;
}

function NewContractRequest(){
 const {t}=usePmText(),navigate=useNavigate(),location=useLocation(),requests=useHas('property','pm.requests.view'),manage=useHas('property','pm.requests.manage'),close=useCloseExtras(['pm-agreements-x-requesting']);
 if(!requests)return <Refused title={t('طلب تعاقد جديد','New contract request')} onClose={close}>{t('طلب تعاقد جديد يحتاج صلاحية «عرض طلبات التعاقد».','A new contract request needs the “See contract requests” permission.')}</Refused>;
 // `manage` mirrors app_pm_contract_requests' can.manage (pm.requests.manage); the database decides the save.
 return <ContractRequestEditor allowed={()=>manage} onClose={close}
  onSaved={id=>{notifyPlaceChange();navigate(withExtras(['pm-agreements-x-requesting'],{'pm-agreements-x-request':id},true),{replace:true,state:location.state});}}/>;
}

function ImportTask(){
 // Closing the new import, or the import page it opens after its preview is saved, returns to where «استيراد» was.
 const {t}=usePmText(),allowed=useCanAccessPage('pm_imports'),close=useCloseExtras(['pm-import-x-new','pm-import-x-record']);
 if(!allowed)return <Refused title={t('استيراد محفظة','Import a portfolio')} onClose={close}>{t('استيراد محفظة يحتاج صلاحية «استيراد محفظة».','Importing a portfolio needs the “Import a portfolio” permission.')}</Refused>;
 return <PmImportNew onDone={close}/>;
}
