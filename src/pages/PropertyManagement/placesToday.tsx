/**
 * Today's two agreement cards (places, owner decision 2026-12-06, docs/property-management.md «Places»). The Agreements
 * section left the bar; the contracts officer's lists come here:
 * - «اتفاقيات بانتظار الاعتماد»: drafts and agreements with terms waiting for approval (the old list's "terms waiting"
 *   filter and Draft view), with «اتفاقية جديدة» in its header. Opened by `pm.agreements.view` (page grant pm_agreements).
 * - «طلبات التعاقد»: contract requests still with Legal or the owner, with «طلب تعاقد جديد» in its header. Opened by
 *   `pm.requests.view`, the key its database read checks (coordinator, 2026-12-06). Interim until «مبنى جديد» takes requests.
 * Same reads as the old section (app_pm_agreements, app_pm_contract_requests). Rows open the record over Today; a card
 * draws nothing for someone who may neither act on nor see one, except where it is all Today holds (`always`).
 */
import {Plus} from 'lucide-react';
import type {Row} from '@/lib/propertyManagement/api';
import {AGREEMENT_STATUS,word} from '@/lib/propertyManagement/labels';
import {Button} from '@/components/ui/standard/Button';
import {DataList} from '@/components/ui/standard/DataList';
import {EmptyLine} from '@/components/ui/standard/EmptyLine';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {ScreenState} from '@/components/ui/standard/States';
import {useListState} from '@/components/ui/standard/useListState';
import {useCanAccessPage} from '@/hooks/usePermission';
import {useHas} from '@/lib/access/useAccess';
import {usePmLoad} from './parts';
import {PmCard,pmDay,usePmText} from './standardPm';
import {pmPendingDraftKeys} from './designScope';
import {ContractRequestList} from './ContractRequests';
import {usePlaceChange,usePlaceOpen} from './placeLinks';

type AgreementRow=Row&{id:string};
const OPEN_REQUEST_STAGES=['under_legal_review','awaiting_owner'];

/** Drafts and agreements whose new terms wait for approval, drafts first. Exported for tests. */
export function agreementsWaiting(rows:readonly Row[]|null|undefined):AgreementRow[]{
 return (rows??[]).filter(row=>row.status==='draft'||Number(row.pending_terms)>0)
  .map(row=>({...row,id:String(row.id)}) as AgreementRow)
  .sort((a,b)=>Number(b.status==='draft')-Number(a.status==='draft')||String(a.number).localeCompare(String(b.number)));
}

/**
 * Today's cards show 5 rows; the first «عرض المزيد» reaches as far as the list did before the card showed 5 (its first
 * 50 and its next 50, BW-P13P-01), each later one adds 50; going back to the start resets to 5.
 */
export const TODAY_FIRST=5;
export function todayLimit(limit:number,next:number):number{return next>TODAY_FIRST?Math.max(next,limit<=TODAY_FIRST?100:limit+50):next;}

/** Contract requests still with Legal or the owner. Exported for tests. */
export function requestsOpen(rows:readonly Row[]|null|undefined):Row[]{
 return (rows??[]).filter(row=>OPEN_REQUEST_STAGES.includes(String(row.stage)));
}

export function TodayAgreementsWaiting({reloadKey=0,always=false}:{reloadKey?:number;always?:boolean}){
 const allowed=useCanAccessPage('pm_agreements');
 return allowed?<AgreementsWaitingCard reloadKey={reloadKey} always={always}/>:null;
}

function AgreementsWaitingCard({reloadKey,always}:{reloadKey:number;always:boolean}){
 const {t,isAr,language}=usePmText(),open=usePlaceOpen(),manage=useHas('property','pm.agreements.manage'),state=useListState('pm-today-agreements',{pageSize:TODAY_FIRST});
 const read=usePmLoad(api=>api.agreements({}),[reloadKey]);
 usePlaceChange(()=>{void read.reload();});
 const rows=agreementsWaiting(read.data?.agreements),pendingCreate=pmPendingDraftKeys('receipt:agreement-editor:create').length>0;
 const canAdd=manage||!!read.data?.can?.manage;
 if(!always&&!rows.length&&!canAdd&&!pendingCreate&&!read.error)return null;
 const add=canAdd&&<Button tone="secondary" icon={<Plus aria-hidden="true"/>} onClick={()=>open('pm-agreements-x-adding','new')}>{t('اتفاقية جديدة','New agreement')}</Button>;
 return <PmCard title={t('اتفاقيات بانتظار الاعتماد','Agreements waiting for approval')} actions={add||undefined}>
  {read.error&&read.data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}
  {pendingCreate&&<Button tone="secondary" onClick={()=>open('pm-agreements-x-adding','new')}>{t('التحقق من مسودة الاتفاقية السابقة','Check the earlier agreement draft')}</Button>}
  <ScreenState status={read.data?'ready':read.error?'failed':'loading'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}}>
   {rows.length?<DataList<AgreementRow> rows={rows} pageSize={TODAY_FIRST} autoMore={false} limit={state.limit} onLimitChange={next=>state.setLimit(todayLimit(state.limit,next))} sort={state.sort} onSortChange={state.setSort} resetKey="waiting"
    onOpen={row=>open('pm-agreements-x-record',row.id)}
    columns={[{key:'number',label:t('الاتفاقية','Agreement'),kind:'text',primary:true,phone:'title'},
     {key:'owner',label:t('المالك','Owner'),kind:'text',phone:'fact',value:row=>(row.owner as Row|null)?.name??'—'},
     {key:'waiting',label:t('ينتظر','Waiting for'),kind:'status',phone:'chip',value:row=>({label:row.status==='draft'?word(AGREEMENT_STATUS,'draft',isAr):t('شروط بانتظار الاعتماد','Terms waiting for approval'),tone:'sand'})},
     {key:'starts_on',label:t('تبدأ','Starts'),kind:'date',phone:false,render:row=>row.starts_on?pmDay(row.starts_on,language):'—'}]}/>
    :<EmptyLine message={t('لا اتفاقيات بانتظار الاعتماد','No agreements are waiting for approval')}/>}
  </ScreenState>
 </PmCard>;
}

export function TodayContractRequests({reloadKey=0,always=false}:{reloadKey?:number;always?:boolean}){
 const requests=useHas('property','pm.requests.view');
 return requests?<ContractRequestsCard reloadKey={reloadKey} always={always}/>:null;
}

function ContractRequestsCard({reloadKey,always}:{reloadKey:number;always:boolean}){
 const {t}=usePmText(),open=usePlaceOpen(),manage=useHas('property','pm.requests.manage'),state=useListState('pm-today-requests',{});
 const read=usePmLoad(api=>api.contractRequests({}),[reloadKey]);
 usePlaceChange(()=>{void read.reload();});
 const rows=requestsOpen(read.data?.requests),canAdd=manage||!!read.data?.can?.manage;
 if(!always&&!rows.length&&!canAdd&&!read.error)return null;
 const add=canAdd&&<Button tone="secondary" icon={<Plus aria-hidden="true"/>} onClick={()=>open('pm-agreements-x-requesting','new')}>{t('طلب تعاقد جديد','New contract request')}</Button>;
 return <PmCard title={t('طلبات التعاقد','Contract requests')} actions={add||undefined}>
  {read.error&&read.data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}
  <ScreenState status={read.data?'ready':read.error?'failed':'loading'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}}>
   <ContractRequestList rows={rows} filtered={false} onOpen={id=>open('pm-agreements-x-request',id)} limit={state.limit} onLimitChange={state.setLimit} sort={state.sort} onSortChange={state.setSort} resetKey="open"/>
  </ScreenState>
 </PmCard>;
}
